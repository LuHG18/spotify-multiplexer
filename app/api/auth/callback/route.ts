import { NextRequest, NextResponse } from "next/server";
import { exchangeCodeForTokens } from "@/lib/spotify";
import { errorResponse, requestOrigin } from "@/lib/api-utils";

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  const error = req.nextUrl.searchParams.get("error");
  const savedState = req.cookies.get("ms_oauth_state")?.value;
  const origin = requestOrigin(req);

  if (error) {
    return NextResponse.redirect(new URL(`/?auth_error=${encodeURIComponent(error)}`, origin));
  }
  if (!code || !state || state !== savedState) {
    return NextResponse.json({ error: "invalid_state" }, { status: 400 });
  }

  try {
    // Must byte-for-byte match the redirect_uri sent in the authorize request
    const redirectUri = new URL("/api/auth/callback", origin).toString();
    await exchangeCodeForTokens(code, redirectUri);
  } catch (e) {
    return errorResponse(e);
  }

  const res = NextResponse.redirect(new URL("/", origin));
  res.cookies.delete("ms_oauth_state");
  return res;
}
