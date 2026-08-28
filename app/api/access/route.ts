import { NextRequest, NextResponse } from "next/server";
import { ACCESS_COOKIE, accessRequired, expectedAccessToken, hasAccess } from "@/lib/access";

export async function GET() {
  return NextResponse.json({
    required: accessRequired(),
    granted: await hasAccess(),
  });
}

export async function POST(req: NextRequest) {
  if (!accessRequired()) {
    return NextResponse.json({ granted: true });
  }
  const { password } = await req.json();
  if (password !== process.env.APP_PASSWORD) {
    return NextResponse.json({ error: "wrong_password" }, { status: 401 });
  }
  const res = NextResponse.json({ granted: true });
  res.cookies.set(ACCESS_COOKIE, expectedAccessToken(), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 365,
    path: "/",
  });
  return res;
}
