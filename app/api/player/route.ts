import { NextResponse } from "next/server";
import { requireAccess } from "@/lib/access";
import { errorResponse } from "@/lib/api-utils";
import { getPlayback, playbackToSnapshot } from "@/lib/spotify";

export async function GET() {
  const denied = await requireAccess();
  if (denied) return denied;
  try {
    const pb = await getPlayback();
    if (!pb) return NextResponse.json({ playing: null });
    const snap = playbackToSnapshot(pb);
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
