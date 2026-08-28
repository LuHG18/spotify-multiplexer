import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies, headers } from "next/headers";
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

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

export async function hasAccess(): Promise<boolean> {
  if (!accessRequired()) return true;

  // API-key path (iOS Shortcuts, Raycast, curl): Authorization: Bearer <APP_PASSWORD>
  const auth = (await headers()).get("authorization");
  if (auth?.startsWith("Bearer ") && safeEqual(auth.slice(7), process.env.APP_PASSWORD!)) {
    return true;
  }

  // Browser path: HMAC cookie set by POST /api/access
  const cookie = (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!cookie) return false;
  return safeEqual(cookie, expectedAccessToken());
}

/** Returns a 401 response if access is denied, or null if OK. */
export async function requireAccess(): Promise<NextResponse | null> {
  if (await hasAccess()) return null;
  return NextResponse.json({ error: "access_denied" }, { status: 401 });
}
