import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/access";
import { activateSession } from "@/lib/activate";
import { errorResponse } from "@/lib/api-utils";
import { listSessions } from "@/lib/db";

/**
 * Rotate the queue: if a session is active, start the least-recently-updated
 * other session (round-robin). Otherwise resume the most recently updated one.
 */
export async function POST(req: NextRequest) {
  const denied = await requireAccess();
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    const deviceId = typeof body.device_id === "string" ? body.device_id : null;
    const deviceName = typeof body.device_name === "string" ? body.device_name : null;

    // listSessions orders active-first, then by updated_at DESC.
    const sessions = await listSessions();
    if (sessions.length === 0) {
      return NextResponse.json(
        { error: "no_sessions", message: "No sessions saved yet. Save one in the app first." },
        { status: 409 }
      );
    }

    const active = sessions.find((s) => s.is_active) ?? null;
    // listSessions is active-first then updated_at DESC, so the last non-active
    // row is the least recently updated — the next in a round-robin queue.
    const parked = sessions.filter((s) => !s.is_active);
    const target = active ? parked.at(-1) ?? null : sessions[0];
    if (!target) {
      return NextResponse.json(
        { error: "no_other_session", message: "Only one session exists — nothing to toggle to." },
        { status: 409 }
      );
    }

    const result = await activateSession(target.id, { deviceId, deviceName });
    if (!result.ok) {
      return NextResponse.json(
        { error: result.error, message: result.message },
        { status: result.status }
      );
    }
    return NextResponse.json({ ok: true, active: result.session.name, sessions: result.sessions });
  } catch (e) {
    return errorResponse(e);
  }
}
