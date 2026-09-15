import { NextRequest, NextResponse } from "next/server";
import { NotConnectedError, SpotifyError } from "@/lib/spotify";

/**
 * The real origin of the request. In dev, req.nextUrl always reports
 * "localhost" regardless of the Host header, but Spotify's redirect-URI
 * allowlist only accepts 127.0.0.1, so we reconstruct the origin ourselves
 * (honoring proxy headers so this also works behind Vercel).
 */
export function requestOrigin(req: NextRequest): string {
  const proto = req.headers.get("x-forwarded-proto") ?? "http";
  const host =
    req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "127.0.0.1:3000";
  return `${proto}://${host.replace(/^localhost/, "127.0.0.1")}`;
}

export function errorResponse(e: unknown): NextResponse {
  if (e instanceof NotConnectedError) {
    return NextResponse.json({ error: "not_connected" }, { status: 401 });
  }
  if (e instanceof SpotifyError) {
    if (e.status === 404 || /no active device/i.test(e.message)) {
      return NextResponse.json(
        { error: "no_device", message: "No Spotify device available. Open Spotify and press play once, then retry." },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { error: "spotify_error", message: e.message },
      { status: e.status >= 500 ? 502 : e.status }
    );
  }
  const message = e instanceof Error ? e.message : "Unknown error";
  // Never leak raw JSON.parse failures ("Unexpected token 'T'") to the UI.
  const safe =
    /unexpected token/i.test(message)
      ? "Spotify sent a response we could not read. Open Spotify on your phone and try again."
      : message;
  console.error(e);
  return NextResponse.json({ error: "internal", message: safe }, { status: 500 });
}
