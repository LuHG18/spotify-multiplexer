import { neon } from "@neondatabase/serverless";

export const sql = neon(process.env.DATABASE_URL!);

export type SessionKind = "music" | "podcast" | "audiobook";

export interface SessionRow {
  id: string;
  name: string;
  kind: SessionKind;
  context_uri: string | null;
  item_uri: string | null;
  position_ms: number;
  duration_ms: number | null;
  shuffle: boolean;
  title: string | null;
  subtitle: string | null;
  artwork_url: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

const SESSION_COLS = `id, name, kind, context_uri, item_uri,
  position_ms::float8 AS position_ms, duration_ms::float8 AS duration_ms,
  shuffle, title, subtitle, artwork_url, is_active, created_at, updated_at`;

export async function listSessions(): Promise<SessionRow[]> {
  const rows = await sql.query(
    `SELECT ${SESSION_COLS} FROM sessions ORDER BY is_active DESC, updated_at DESC`
  );
  return rows as SessionRow[];
}

export async function getSession(id: string): Promise<SessionRow | null> {
  const rows = await sql.query(
    `SELECT ${SESSION_COLS} FROM sessions WHERE id = $1`,
    [id]
  );
  return (rows[0] as SessionRow) ?? null;
}

export async function getActiveSession(): Promise<SessionRow | null> {
  const rows = await sql.query(
    `SELECT ${SESSION_COLS} FROM sessions WHERE is_active LIMIT 1`
  );
  return (rows[0] as SessionRow) ?? null;
}

export interface SessionInput {
  name: string;
  kind: SessionKind;
  context_uri: string | null;
  item_uri: string | null;
  position_ms: number;
  duration_ms: number | null;
  shuffle: boolean;
  title: string | null;
  subtitle: string | null;
  artwork_url: string | null;
}

export async function createSession(s: SessionInput): Promise<SessionRow> {
  const rows = await sql.query(
    `INSERT INTO sessions
       (name, kind, context_uri, item_uri, position_ms, duration_ms, shuffle, title, subtitle, artwork_url)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     RETURNING ${SESSION_COLS}`,
    [s.name, s.kind, s.context_uri, s.item_uri, Math.round(s.position_ms), s.duration_ms, s.shuffle, s.title, s.subtitle, s.artwork_url]
  );
  return rows[0] as SessionRow;
}

/** Update a session's playback snapshot (position, current item, metadata). */
export async function updateSessionSnapshot(
  id: string,
  s: Partial<SessionInput>
): Promise<void> {
  await sql.query(
    `UPDATE sessions SET
       item_uri = COALESCE($2, item_uri),
       position_ms = COALESCE($3, position_ms),
       duration_ms = COALESCE($4, duration_ms),
       title = COALESCE($5, title),
       subtitle = COALESCE($6, subtitle),
       artwork_url = COALESCE($7, artwork_url),
       updated_at = now()
     WHERE id = $1`,
    [id, s.item_uri ?? null, s.position_ms != null ? Math.round(s.position_ms) : null, s.duration_ms ?? null, s.title ?? null, s.subtitle ?? null, s.artwork_url ?? null]
  );
}

export async function renameSession(id: string, name: string): Promise<void> {
  await sql.query(`UPDATE sessions SET name = $2 WHERE id = $1`, [id, name]);
}

export async function deleteSession(id: string): Promise<void> {
  await sql.query(`DELETE FROM sessions WHERE id = $1`, [id]);
}

export async function setActiveSession(id: string | null): Promise<void> {
  await sql.query(`UPDATE sessions SET is_active = (id = $1)`, [id]);
}

export interface SpotifyAuthRow {
  refresh_token: string;
  access_token: string | null;
  access_token_expires_at: string | null;
}

export async function getSpotifyAuth(): Promise<SpotifyAuthRow | null> {
  const rows = await sql.query(
    `SELECT refresh_token, access_token, access_token_expires_at FROM spotify_auth WHERE id = 1`
  );
  return (rows[0] as SpotifyAuthRow) ?? null;
}

export async function saveSpotifyAuth(
  refreshToken: string,
  accessToken: string,
  expiresAt: Date
): Promise<void> {
  await sql.query(
    `INSERT INTO spotify_auth (id, refresh_token, access_token, access_token_expires_at, updated_at)
     VALUES (1, $1, $2, $3, now())
     ON CONFLICT (id) DO UPDATE SET
       refresh_token = EXCLUDED.refresh_token,
       access_token = EXCLUDED.access_token,
       access_token_expires_at = EXCLUDED.access_token_expires_at,
       updated_at = now()`,
    [refreshToken, accessToken, expiresAt.toISOString()]
  );
}
