import {
  getActiveSession,
  getSession,
  listSessions,
  setActiveSession,
  updateSessionSnapshot,
  type SessionRow,
} from "@/lib/db";
import {
  getDevices,
  getPlayback,
  play,
  playbackToSnapshot,
  setShuffle,
  SpotifyError,
  type PlayCommand,
} from "@/lib/spotify";

export type ActivateResult =
  | { ok: true; session: SessionRow; sessions: SessionRow[] }
  | { ok: false; status: number; error: string; message: string };

export interface DevicePreference {
  deviceId?: string | null;
  /** Case-insensitive substring match against device name or type, e.g. "iphone". */
  deviceName?: string | null;
}

/**
 * The core toggle: snapshot whatever is currently playing into the
 * currently-active session (if it still matches), then start the target
 * session on a device at its saved position. Shared by the activate route
 * and POST /api/toggle. Throws SpotifyError/NotConnectedError for transport
 * failures; returns a structured failure for expected conditions.
 */
export async function activateSession(
  targetId: string,
  { deviceId: requestedDeviceId, deviceName }: DevicePreference = {}
): Promise<ActivateResult> {
  const target = await getSession(targetId);
  if (!target) {
    return { ok: false, status: 404, error: "not_found", message: "Session not found." };
  }

  // 1. Auto-snapshot current playback into the active session, but only if
  //    Spotify is still playing that session's content (the user may have
  //    started something else directly in Spotify).
  const pb = await getPlayback();
  const active = await getActiveSession();
  if (pb && active && active.id !== target.id) {
    const snap = playbackToSnapshot(pb);
    const matches =
      snap &&
      ((active.context_uri && snap.context_uri === active.context_uri) ||
        (active.item_uri && snap.item_uri === active.item_uri));
    if (matches) {
      await updateSessionSnapshot(active.id, snap);
    }
  }

  // 2. Pick a target device: explicit id > name match > currently active > first available.
  let deviceId: string | null = requestedDeviceId ?? null;
  if (!deviceId && deviceName) {
    const wanted = deviceName.toLowerCase();
    const devices = await getDevices();
    const match = devices.find(
      (d) =>
        !d.is_restricted &&
        (d.name.toLowerCase().includes(wanted) || d.type.toLowerCase().includes(wanted))
    );
    if (!match) {
      // A named device was requested; playing somewhere else instead would be
      // worse than failing, so don't fall through to another device.
      return {
        ok: false,
        status: 409,
        error: "no_device",
        message: `No Spotify device matching "${deviceName}" is available. Open Spotify on it, then retry.`,
      };
    }
    deviceId = match.id;
  }
  if (!deviceId) deviceId = pb?.device?.id ?? null;
  if (!deviceId) {
    const devices = await getDevices();
    const candidate =
      devices.find((d) => d.is_active && !d.is_restricted) ?? devices.find((d) => !d.is_restricted);
    deviceId = candidate?.id ?? null;
  }
  if (!deviceId) {
    return {
      ok: false,
      status: 409,
      error: "no_device",
      message: "No Spotify device found. Open Spotify on a device, then retry.",
    };
  }

  // 3. Build the play command and send it, falling back to a bare item play
  //    if the saved context can't be resumed (deleted playlist, artist
  //    context which rejects offsets, etc).
  const position = Math.max(0, Math.round(target.position_ms));
  const primary: PlayCommand = {};
  if (target.context_uri && !target.context_uri.startsWith("spotify:artist:")) {
    primary.context_uri = target.context_uri;
    if (target.item_uri) primary.offset = { uri: target.item_uri };
    primary.position_ms = position;
  } else if (target.item_uri) {
    primary.uris = [target.item_uri];
    primary.position_ms = position;
  } else {
    return {
      ok: false,
      status: 409,
      error: "empty_session",
      message: "This session has nothing to resume.",
    };
  }

  try {
    await play(deviceId, primary);
  } catch (e) {
    const canFallBack =
      e instanceof SpotifyError && e.status < 500 && primary.context_uri && target.item_uri;
    if (!canFallBack) throw e;
    await play(deviceId, { uris: [target.item_uri!], position_ms: position });
  }

  // 4. Restore shuffle for music sessions (best effort — not all devices support it).
  if (target.kind === "music") {
    try {
      await setShuffle(deviceId, target.shuffle);
    } catch {}
  }

  await setActiveSession(target.id);
  return { ok: true, session: target, sessions: await listSessions() };
}
