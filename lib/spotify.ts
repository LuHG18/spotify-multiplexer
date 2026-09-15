import { getSpotifyAuth, saveSpotifyAuth, type SessionInput, type SessionKind } from "@/lib/db";

const API = "https://api.spotify.com/v1";
const TOKEN_URL = "https://accounts.spotify.com/api/token";

export const SPOTIFY_SCOPES = "user-read-playback-state user-modify-playback-state";

export class SpotifyError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export class NotConnectedError extends Error {
  constructor() {
    super("Spotify account not connected");
  }
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  const trimmed = text.trim();
  if (!trimmed) return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    return { ok: false };
  }
}

function snippet(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 180);
}

async function readTokenJson(res: Response): Promise<{ access_token: string; refresh_token?: string; expires_in: number }> {
  const text = await res.text();
  const parsed = parseJson(text);
  if (!res.ok) {
    const msg =
      (parsed.ok && parsed.value && typeof parsed.value === "object"
        ? (parsed.value as { error_description?: string; error?: string }).error_description ||
          (parsed.value as { error?: string }).error
        : null) ||
      snippet(text) ||
      `Token request failed (${res.status})`;
    throw new SpotifyError(res.status, msg);
  }
  if (!parsed.ok || !parsed.value || typeof parsed.value !== "object") {
    throw new SpotifyError(res.status, snippet(text) || "Token response was not JSON");
  }
  return parsed.value as { access_token: string; refresh_token?: string; expires_in: number };
}

function basicAuthHeader(): string {
  const id = process.env.SPOTIFY_CLIENT_ID!;
  const secret = process.env.SPOTIFY_CLIENT_SECRET!;
  return "Basic " + Buffer.from(`${id}:${secret}`).toString("base64");
}

export async function exchangeCodeForTokens(code: string, redirectUri: string): Promise<void> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: basicAuthHeader(),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    }),
  });
  const data = await readTokenJson(res);
  if (!data.refresh_token) {
    throw new SpotifyError(res.status, "Spotify did not return a refresh token");
  }
  const expiresAt = new Date(Date.now() + (data.expires_in - 60) * 1000);
  await saveSpotifyAuth(data.refresh_token, data.access_token, expiresAt);
}

export async function getAccessToken(): Promise<string> {
  const auth = await getSpotifyAuth();
  if (!auth) throw new NotConnectedError();

  if (
    auth.access_token &&
    auth.access_token_expires_at &&
    new Date(auth.access_token_expires_at).getTime() > Date.now()
  ) {
    return auth.access_token;
  }

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      Authorization: basicAuthHeader(),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: auth.refresh_token,
    }),
  });
  const data = await readTokenJson(res);
  const expiresAt = new Date(Date.now() + (data.expires_in - 60) * 1000);
  await saveSpotifyAuth(data.refresh_token ?? auth.refresh_token, data.access_token, expiresAt);
  return data.access_token;
}

async function spotifyFetch(path: string, init?: RequestInit): Promise<unknown> {
  const token = await getAccessToken();
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.headers ?? {}),
      Authorization: `Bearer ${token}`,
    },
    cache: "no-store",
  });
  // Play/pause/transfer often return 204 or 202 with an empty or non-JSON body.
  if (res.status === 204 || res.status === 202) {
    await res.text().catch(() => "");
    return null;
  }
  const text = await res.text();
  const parsed = parseJson(text);
  if (!res.ok) {
    const fromJson =
      parsed.ok && parsed.value && typeof parsed.value === "object"
        ? (parsed.value as { error?: { message?: string } }).error?.message
        : null;
    throw new SpotifyError(
      res.status,
      fromJson || snippet(text) || `Spotify API error ${res.status}`
    );
  }
  if (parsed.ok) return parsed.value;
  // Successful PUT/POST with a non-JSON body (e.g. "OK") is still success.
  const method = (init?.method ?? "GET").toUpperCase();
  if (method !== "GET") return null;
  throw new SpotifyError(res.status, snippet(text) || "Invalid Spotify response");
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export type PlaybackState = any;

export async function getPlayback(): Promise<PlaybackState | null> {
  return spotifyFetch("/me/player?additional_types=episode");
}

export interface SpotifyDevice {
  id: string;
  name: string;
  type: string;
  is_active: boolean;
  is_restricted: boolean;
}

export async function getDevices(): Promise<SpotifyDevice[]> {
  const data = (await spotifyFetch("/me/player/devices")) as { devices: SpotifyDevice[] } | null;
  return data?.devices ?? [];
}

const TV_LIKE = /^(tv|avr|stb|castvideo|audiodongle|gameconsole)$/i;

function typeRank(type: string): number {
  const t = type.toLowerCase();
  if (t === "smartphone") return 0;
  if (t === "tablet") return 1;
  if (t === "computer") return 2;
  if (t === "speaker") return 3;
  if (TV_LIKE.test(type)) return 9;
  return 5;
}

/**
 * Resolve which Connect device should receive a command.
 * Auto never prefers a TV/cast stick when a phone or computer is available —
 * those stay listed in Spotify even when you're nowhere near them.
 */
export function pickBestDevice(
  devices: SpotifyDevice[],
  opts: {
    requestedId?: string | null;
    requestedName?: string | null;
    playbackDeviceId?: string | null;
  } = {}
): SpotifyDevice | null {
  const list = devices.filter((d) => d.id && !d.is_restricted);
  if (list.length === 0) return null;

  if (opts.requestedId) {
    const exact = list.find((d) => d.id === opts.requestedId);
    if (exact) return exact;
  }

  if (opts.requestedName) {
    const wanted = opts.requestedName.toLowerCase();
    return (
      list.find(
        (d) =>
          d.name.toLowerCase().includes(wanted) || d.type.toLowerCase().includes(wanted)
      ) ?? null
    );
  }

  const ranked = [...list].sort((a, b) => {
    const rank = typeRank(a.type) - typeRank(b.type);
    if (rank !== 0) return rank;
    if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
    if (opts.playbackDeviceId) {
      if (a.id === opts.playbackDeviceId) return -1;
      if (b.id === opts.playbackDeviceId) return 1;
    }
    return 0;
  });
  return ranked[0] ?? null;
}

export async function transferPlayback(deviceId: string, startPlaying = false): Promise<void> {
  await spotifyFetch("/me/player", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ device_ids: [deviceId], play: startPlaying }),
  });
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Transfer if needed, then send play. Retries without a device id on 404. */
export async function startOnDevice(
  deviceId: string | null,
  body: PlayCommand,
  currentDeviceId?: string | null
): Promise<void> {
  if (deviceId && deviceId !== currentDeviceId) {
    try {
      await transferPlayback(deviceId, false);
      await wait(400);
    } catch {
      /* device may already be active */
    }
  }
  try {
    await play(deviceId, body);
  } catch (e) {
    const retryBare =
      deviceId && e instanceof SpotifyError && (e.status === 404 || e.status === 403);
    if (!retryBare) throw e;
    await play(null, body);
  }
}

export interface PlayCommand {
  context_uri?: string;
  uris?: string[];
  offset?: { uri: string };
  position_ms?: number;
}

export async function play(deviceId: string | null, body: PlayCommand): Promise<void> {
  const qs = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : "";
  await spotifyFetch(`/me/player/play${qs}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function setShuffle(deviceId: string | null, state: boolean): Promise<void> {
  const qs = deviceId ? `&device_id=${encodeURIComponent(deviceId)}` : "";
  await spotifyFetch(`/me/player/shuffle?state=${state}${qs}`, { method: "PUT" });
}

export async function pause(deviceId: string | null): Promise<void> {
  const qs = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : "";
  await spotifyFetch(`/me/player/pause${qs}`, { method: "PUT" });
}

/** Resume whatever Spotify already has loaded. Omit device id so we hit the active player. */
export async function resume(deviceId: string | null): Promise<void> {
  const qs = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : "";
  await spotifyFetch(`/me/player/play${qs}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
}

/**
 * Audiobooks surface in the player API as ordinary show/episode URIs, so the
 * only reliable way to tell them apart from podcasts is asking the audiobooks
 * endpoint: it returns the audiobook for audiobook show IDs and 404s for
 * podcast show IDs.
 */
export async function isAudiobookShow(showUri: string): Promise<boolean> {
  const id = showUri.split(":")[2];
  if (!id) return false;
  try {
    await spotifyFetch(`/audiobooks/${id}`);
    return true;
  } catch {
    return false;
  }
}

/** Extract a session snapshot from a Spotify playback state object. */
export function playbackToSnapshot(pb: PlaybackState): Omit<SessionInput, "name"> | null {
  const item = pb?.item;
  if (!item) return null;

  const contextUri: string | null = pb.context?.uri ?? null;

  let kind: SessionKind = "music";
  if (item.type === "episode") kind = "podcast";
  if (
    contextUri?.includes(":audiobook:") ||
    item.type === "chapter" ||
    pb.currently_playing_type === "audiobook"
  ) {
    kind = "audiobook";
  }

  const subtitle: string | null =
    item.artists?.map((a: { name: string }) => a.name).join(", ") ??
    item.show?.name ??
    item.audiobook?.name ??
    null;

  const artwork: string | null =
    item.album?.images?.[0]?.url ??
    item.images?.[0]?.url ??
    item.show?.images?.[0]?.url ??
    item.audiobook?.images?.[0]?.url ??
    null;

  return {
    kind,
    context_uri: contextUri,
    item_uri: item.uri ?? null,
    position_ms: pb.progress_ms ?? 0,
    duration_ms: item.duration_ms ?? null,
    shuffle: pb.shuffle_state ?? false,
    title: item.name ?? null,
    subtitle,
    artwork_url: artwork,
  };
}

/**
 * Name a new session from playback context — playlist/album/show title —
 * without extra product APIs. Playlist name is one Spotify lookup at save time.
 */
export async function deriveSessionName(
  snap: Omit<SessionInput, "name">,
  pb: PlaybackState
): Promise<string> {
  if (snap.kind === "audiobook") {
    return snap.subtitle || snap.title || "Audiobook";
  }
  if (snap.kind === "podcast") {
    return snap.subtitle || snap.title || "Podcast";
  }

  const ctx = snap.context_uri ?? "";
  if (ctx.startsWith("spotify:playlist:")) {
    const id = ctx.split(":")[2];
    if (id) {
      try {
        const data = (await spotifyFetch(`/playlists/${id}?fields=name`)) as { name?: string };
        if (data?.name?.trim()) return data.name.trim();
      } catch {
        /* private playlists may 403 without extra scopes — fall through */
      }
    }
  }

  if (ctx.startsWith("spotify:album:")) {
    const album: string | undefined = pb?.item?.album?.name;
    if (album?.trim()) return album.trim();
  }

  if (snap.title && snap.subtitle) return `${snap.title} — ${snap.subtitle}`;
  return snap.subtitle || snap.title || "New session";
}
