import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // We use 127.0.0.1 (not localhost) in dev because Spotify's OAuth redirect
  // allowlist only accepts the loopback IP.
  allowedDevOrigins: ["127.0.0.1"],
};

export default nextConfig;
