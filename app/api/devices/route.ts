import { NextResponse } from "next/server";
import { requireAccess } from "@/lib/access";
import { errorResponse } from "@/lib/api-utils";
import { getDevices } from "@/lib/spotify";

export async function GET() {
  const denied = await requireAccess();
  if (denied) return denied;
  try {
    return NextResponse.json({ devices: await getDevices() });
  } catch (e) {
    return errorResponse(e);
  }
}
