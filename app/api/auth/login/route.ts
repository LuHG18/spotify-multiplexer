import { NextRequest, NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { requireAccess } from "@/lib/access";
import { requestOrigin } from "@/lib/api-utils";
import { SPOTIFY_SCOPES } from "@/lib/spotify";

export async function GET(req: NextRequest) {
  const denied = await requireAccess();
  if (denied) return denied;

  const origin = requestOrigin(req);

  // Spotify's allowlist only accepts the loopback IP, not "localhost".
  // Hop to 127.0.0.1 first so the OAuth state cookie lands on the same host
  // Spotify will redirect back to.
  if (req.headers.get("host")?.startsWith("localhost")) {
    return NextResponse.redirect(new URL("/api/auth/login", origin));
  }

  const state = randomBytes(16).toString("hex");
  const redirectUri = new URL("/api/auth/callback", origin).toString();

  const authorizeUrl = new URL("https://accounts.spotify.com/authorize");
  authorizeUrl.search = new URLSearchParams({
    response_type: "code",
    client_id: process.env.SPOTIFY_CLIENT_ID!,
    scope: SPOTIFY_SCOPES,
    redirect_uri: redirectUri,
    state,
  }).toString();

  const res = NextResponse.redirect(authorizeUrl);
  res.cookies.set("ms_oauth_state", state, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 600,
    path: "/",
  });
  return res;
}
