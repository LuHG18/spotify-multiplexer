import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/access";
import { errorResponse } from "@/lib/api-utils";
import { pause, resume } from "@/lib/spotify";

export async function POST(req: NextRequest) {
  const denied = await requireAccess();
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    // Pause/resume the *current* player. Passing a stale TV/phone id here is
    // why the control looked like it did nothing (command hit the wrong device).
    if (body.action === "pause") {
      await pause(null);
    } else if (body.action === "resume") {
      await resume(null);
    } else {
      return NextResponse.json({ error: "invalid_action" }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
