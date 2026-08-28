import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export const ACCESS_COOKIE = "ms_access";

export function accessRequired(): boolean {
  return !!process.env.APP_PASSWORD;
}

export function expectedAccessToken(): string {
  return createHmac("sha256", process.env.APP_PASSWORD!)
    .update("multispotify-access-v1")
    .digest("hex");
}

export async function hasAccess(): Promise<boolean> {
  if (!accessRequired()) return true;
  const cookie = (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!cookie) return false;
  const expected = expectedAccessToken();
  if (cookie.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(cookie), Buffer.from(expected));
}

/** Returns a 401 response if access is denied, or null if OK. */
export async function requireAccess(): Promise<NextResponse | null> {
  if (await hasAccess()) return null;
  return NextResponse.json({ error: "access_denied" }, { status: 401 });
}
