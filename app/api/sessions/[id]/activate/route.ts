import { NextRequest, NextResponse } from "next/server";
import { requireAccess } from "@/lib/access";
import { activateSession } from "@/lib/activate";
import { errorResponse } from "@/lib/api-utils";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAccess();
  if (denied) return denied;
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const deviceId = typeof body.device_id === "string" ? body.device_id : null;
    const deviceName = typeof body.device_name === "string" ? body.device_name : null;

    const result = await activateSession(id, { deviceId, deviceName });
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
