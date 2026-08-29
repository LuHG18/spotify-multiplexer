import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/access";
import { errorResponse } from "@/lib/api-utils";
import { pause, resume } from "@/lib/spotify";

export async function POST(req: NextRequest) {
  const denied = await requireAccess();
  if (denied) return denied;
  try {
    const body = await req.json().catch(() => ({}));
    const deviceId = typeof body.device_id === "string" ? body.device_id : null;
    if (body.action === "pause") {
      await pause(deviceId);
    } else if (body.action === "resume") {
      await resume(deviceId);
    } else {
      return NextResponse.json({ error: "invalid_action" }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorResponse(e);
  }
}
