# MultiSpotify

Save multiple Spotify listening sessions — music, podcasts, audiobooks — and toggle the real Spotify app between them without losing your place. Works with the Spotify desktop app and the Spotify iOS app via Spotify Connect; this app never plays audio itself.

## How it works

A **session** stores what you were listening to (playlist/show/audiobook context, current track/episode, exact position). Tapping a session:

1. Snapshots current playback into the currently active session (so you never lose your spot).
2. Tells Spotify to resume the target session on your chosen device at its saved position.

Spotify allows one active stream per account, so this toggles between sessions rather than playing them simultaneously.

## Requirements

- Spotify **Premium** (the playback-control API requires it)
- A [Spotify Developer app](https://developer.spotify.com/dashboard) (free)
- A [Neon](https://neon.tech) Postgres database (free tier)

## Setup

1. In the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard), create an app and add these redirect URIs:
   - `http://127.0.0.1:3000/api/auth/callback` (local dev — must be `127.0.0.1`, Spotify no longer accepts `localhost`)
   - `https://<your-app>.vercel.app/api/auth/callback` (after deploying)
2. Copy `.env.example` to `.env.local` and fill in `DATABASE_URL`, `SPOTIFY_CLIENT_ID`, and `SPOTIFY_CLIENT_SECRET`. `APP_PASSWORD` is optional locally but recommended in production.
3. Create the tables (once):

```sql
CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'music',
  context_uri text,
  item_uri text,
  position_ms bigint NOT NULL DEFAULT 0,
  duration_ms bigint,
  shuffle boolean NOT NULL DEFAULT false,
  title text,
  subtitle text,
  artwork_url text,
  is_active boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS spotify_auth (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  refresh_token text NOT NULL,
  access_token text,
  access_token_expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
```

4. Run it:

```bash
npm install
npm run dev
```

Open **http://127.0.0.1:3000** (not `localhost`, so the OAuth redirect matches), connect Spotify, play something in the Spotify app, and tap "Save current as session".

## Deploying to Vercel (use from your iPhone)

1. Push this repo and import it in [Vercel](https://vercel.com), or run `npx vercel`.
2. Set env vars in Vercel: `DATABASE_URL`, `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET`, `APP_PASSWORD`.
3. Add `https://<your-app>.vercel.app/api/auth/callback` to the Spotify app's redirect URIs.
4. On your iPhone, open the site in Safari → Share → **Add to Home Screen** for a full-screen app.

### iPhone caveat

Spotify Connect can only target devices Spotify considers active. If iOS has killed the Spotify app in the background, it won't appear in the device list — open Spotify (just launching it is enough), then toggle. The desktop app doesn't have this limitation.

## API

When `APP_PASSWORD` is set, endpoints accept either the browser access cookie or an API-key header: `Authorization: Bearer <APP_PASSWORD>`.

- `GET /api/sessions` — list sessions
- `POST /api/sessions` — save current playback as a new session (`{"name": "optional"}`)
- `POST /api/sessions/:id/activate` — switch to a session (`{"device_id": "optional", "device_name": "optional"}`)
- `POST /api/player/control` — `{"action": "pause" | "resume", "device_id": "optional"}`
- `POST /api/toggle` — rotate to the least-recently-updated parked session (`{"device_id": "optional", "device_name": "optional"}`); returns the newly active session name. `device_name` matches case-insensitively against device name or type (e.g. `"iphone"`); if the named device isn't available the request fails rather than playing elsewhere.
- `PATCH /api/sessions/:id` — rename; `DELETE /api/sessions/:id` — delete
- `GET /api/player` — now playing; `GET /api/devices` — available devices

## iOS Shortcuts

Rotate sessions with one tap (Action Button, Back Tap, or a lock-screen widget):

1. In the Shortcuts app, create a new Shortcut with a single **Get Contents of URL** action.
2. URL: `https://spotify-multiplexer.vercel.app/api/toggle` — Method: **POST** — Headers: `Authorization` = `Bearer <your APP_PASSWORD>` — Request Body: JSON with field `device_name` = `iphone` (so the toggle targets your phone instead of whatever device Spotify lists first, e.g. a TV).
3. Optionally add a **Show Notification** action with the response to see which session became active.
4. Bind it: Settings → Action Button, or Settings → Accessibility → Touch → Back Tap, or add the Shortcut to a lock-screen widget.

Remember the iPhone caveat above: Spotify must be running somewhere for the toggle to find a device.
