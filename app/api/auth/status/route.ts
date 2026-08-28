import { NextResponse } from "next/server";
import { requireAccess } from "@/lib/access";
import { getSpotifyAuth } from "@/lib/db";

export async function GET() {
  const denied = await requireAccess();
  if (denied) return denied;
  const auth = await getSpotifyAuth();
  return NextResponse.json({ connected: !!auth });
}
