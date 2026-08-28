import { NextResponse } from "next/server";
import { requireAccess } from "@/lib/access";
import { errorResponse } from "@/lib/api-utils";
import { getActiveSession, updateSessionSnapshot } from "@/lib/db";
import { getPlayback, playbackToSnapshot } from "@/lib/spotify";

export async function GET() {
  const denied = await requireAccess();
  if (denied) return denied;
  try {
    const pb = await getPlayback();
    if (!pb) return NextResponse.json({ playing: null });
    const snap = playbackToSnapshot(pb);

    // Best-effort position sync: while the app is open and Spotify is still
    // playing the active session's content, keep its stored position fresh.
    if (snap) {
      try {
        const active = await getActiveSession();
        const matches =
          active &&
          ((active.context_uri && snap.context_uri === active.context_uri) ||
            (active.item_uri && snap.item_uri === active.item_uri));
        if (matches) await updateSessionSnapshot(active.id, snap);
      } catch {
        /* never let sync failures break the player response */
      }
    }

    return NextResponse.json({
      playing: snap && {
        ...snap,
        is_paused: !pb.is_playing,
        device_name: pb.device?.name ?? null,
        device_id: pb.device?.id ?? null,
      },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
