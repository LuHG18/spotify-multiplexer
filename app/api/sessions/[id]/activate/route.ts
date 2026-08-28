import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/access";
import { errorResponse } from "@/lib/api-utils";
import {
  getActiveSession,
  getSession,
  listSessions,
  setActiveSession,
  updateSessionSnapshot,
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

/**
 * The core toggle: snapshot whatever is currently playing into the
 * currently-active session (if it still matches), then start the target
 * session on a device at its saved position.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAccess();
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const target = await getSession(id);
    if (!target) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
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

    // 2. Pick a target device: explicit choice > currently active > first available.
    let deviceId: string | null = typeof body.device_id === "string" ? body.device_id : null;
    if (!deviceId) deviceId = pb?.device?.id ?? null;
    if (!deviceId) {
      const devices = await getDevices();
      const candidate = devices.find((d) => d.is_active && !d.is_restricted) ?? devices.find((d) => !d.is_restricted);
      deviceId = candidate?.id ?? null;
    }
    if (!deviceId) {
      return NextResponse.json(
        { error: "no_device", message: "No Spotify device found. Open Spotify on a device, then retry." },
        { status: 409 }
      );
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
      return NextResponse.json(
        { error: "empty_session", message: "This session has nothing to resume." },
        { status: 409 }
      );
    }

    try {
      await play(deviceId, primary);
    } catch (e) {
      const canFallBack = e instanceof SpotifyError && e.status < 500 && primary.context_uri && target.item_uri;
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
    return NextResponse.json({ ok: true, sessions: await listSessions() });
  } catch (e) {
    return errorResponse(e);
  }
}
