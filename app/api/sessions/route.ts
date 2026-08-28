import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/access";
import { errorResponse } from "@/lib/api-utils";
import { createSession, listSessions, setActiveSession } from "@/lib/db";
import { getPlayback, isAudiobookShow, playbackToSnapshot } from "@/lib/spotify";

export async function GET() {
  const denied = await requireAccess();
  if (denied) return denied;
  try {
    return NextResponse.json({ sessions: await listSessions() });
  } catch (e) {
    return errorResponse(e);
  }
}

/** Save whatever is currently playing as a new session. */
export async function POST(req: NextRequest) {
  const denied = await requireAccess();
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    const pb = await getPlayback();
    const snap = pb && playbackToSnapshot(pb);
    if (!snap) {
      return NextResponse.json(
        { error: "nothing_playing", message: "Nothing is playing on Spotify right now." },
        { status: 409 }
      );
    }
    if (
      snap.kind === "podcast" &&
      snap.context_uri?.startsWith("spotify:show:") &&
      (await isAudiobookShow(snap.context_uri))
    ) {
      snap.kind = "audiobook";
    }
    const name: string =
      (typeof body.name === "string" && body.name.trim()) ||
      snap.subtitle ||
      snap.title ||
      "New session";
    const session = await createSession({ ...snap, name });
    // What's playing now is by definition the active session
    await setActiveSession(session.id);
    return NextResponse.json({ session: { ...session, is_active: true } });
  } catch (e) {
    return errorResponse(e);
  }
}
