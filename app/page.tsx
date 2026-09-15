"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Kind = "music" | "podcast" | "audiobook";

interface Session {
  id: string;
  name: string;
  kind: Kind;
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

interface NowPlaying {
  kind: Kind;
  title: string | null;
  subtitle: string | null;
  artwork_url: string | null;
  position_ms: number;
  duration_ms: number | null;
  is_paused: boolean;
  device_name: string | null;
  device_id: string | null;
  context_uri: string | null;
  item_uri: string | null;
}

interface Device {
  id: string;
  name: string;
  type: string;
  is_active: boolean;
  is_restricted: boolean;
}

const KIND_LABEL: Record<Kind, string> = {
  music: "Music",
  podcast: "Podcast",
  audiobook: "Audiobook",
};

function fmtRelative(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60_000) return "just now";
  const m = Math.floor(diff / 60_000);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Age since first created — compact, distinct from last-listened recency. */
function fmtAge(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const m = Math.max(0, Math.floor(diff / 60_000));
  if (m < 60) return `${Math.max(1, m)}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 14) return `${d}d`;
  const w = Math.floor(d / 7);
  if (w < 8) return `${w}w`;
  return `${Math.floor(d / 30)}mo`;
}

function matchesSession(playing: NowPlaying, session: Session): boolean {
  return (
    (!!playing.context_uri && playing.context_uri === session.context_uri) ||
    (!!playing.item_uri && playing.item_uri === session.item_uri)
  );
}

function fmtMs(ms: number): string {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`
    : `${m}:${String(sec).padStart(2, "0")}`;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  const text = await res.text();
  let data: { message?: string; error?: string } = {};
  if (text.trim()) {
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error(text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160) || `Request failed (${res.status})`);
    }
  }
  if (!res.ok) {
    const err = new Error(data.message || data.error || `Request failed (${res.status})`);
    (err as Error & { code?: string }).code = data.error;
    throw err;
  }
  return data as T;
}

/* ---------- Icons: single stroke set (1.5px beside regular text) ---------- */

function Icon({ d, className, filled }: { d: string; className?: string; filled?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"}
      stroke={filled ? "none" : "currentColor"}
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className ?? "size-4"}
    >
      <path d={d} />
    </svg>
  );
}

const PATHS = {
  music: "M9 18V5l12-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm12-2a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z",
  podcast:
    "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3ZM19 10v2a7 7 0 0 1-14 0v-2M12 19v3",
  audiobook: "M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2V3Zm20 0h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7V3Z",
  swap: "M8 3 4 7l4 4M4 7h16m-4 14 4-4-4-4m4 4H4",
  play: "M8 5.14v13.72L19 12 8 5.14Z",
  pause: "M7 5h3v14H7V5Zm7 0h3v14h-3V5Z",
  pencil:
    "M21.17 6.83a2.85 2.85 0 0 0-4-4L3.5 16.5 2 22l5.5-1.5L21.17 6.83ZM15 5l4 4",
  x: "M18 6 6 18M6 6l12 12",
};

function KindIcon({ kind, className }: { kind: Kind; className?: string }) {
  return <Icon d={PATHS[kind]} className={className} />;
}

/* ---------- Page ---------- */

export default function Home() {
  const [loading, setLoading] = useState(true);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [connected, setConnected] = useState(false);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [playing, setPlaying] = useState<NowPlaying | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [deviceId, setDeviceId] = useState<string>(() =>
    typeof window === "undefined" ? "auto" : localStorage.getItem("ms_device") ?? "auto"
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [swapping, setSwapping] = useState(false);
  const [controlling, setControlling] = useState(false);
  const [openDeleteId, setOpenDeleteId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearedTvPref = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  }, []);

  const refreshSessions = useCallback(async () => {
    const data = await api<{ sessions: Session[] }>("/api/sessions");
    setSessions(data.sessions);
  }, []);

  const refreshPlayer = useCallback(async () => {
    try {
      const data = await api<{ playing: NowPlaying | null }>("/api/player");
      setPlaying(data.playing);
    } catch {
      /* transient — keep last known state */
    }
  }, []);

  const refreshDevices = useCallback(async () => {
    try {
      const data = await api<{ devices: Device[] }>("/api/devices");
      const list = data.devices.filter((d) => !d.is_restricted);
      setDevices(list);
      // One-time: an earlier bug persisted the Fire TV id. Drop TV/cast
      // selections so Auto (iPhone first) takes over.
      if (!clearedTvPref.current) {
        clearedTvPref.current = true;
        setDeviceId((current) => {
          const selected = list.find((d) => d.id === current);
          if (selected && /^(tv|avr|stb|castvideo|audiodongle|gameconsole)$/i.test(selected.type)) {
            localStorage.setItem("ms_device", "auto");
            return "auto";
          }
          return current;
        });
      }
    } catch {
      /* non-fatal */
    }
  }, []);

  // Initial load: access gate -> spotify connection -> data
  useEffect(() => {
    (async () => {
      try {
        const access = await api<{ required: boolean; granted: boolean }>("/api/access");
        if (access.required && !access.granted) {
          setNeedsPassword(true);
          return;
        }
        const auth = await api<{ connected: boolean }>("/api/auth/status");
        setConnected(auth.connected);
        if (auth.connected) {
          await Promise.all([refreshSessions(), refreshPlayer(), refreshDevices()]);
        }
      } catch (e) {
        showToast(e instanceof Error ? e.message : "Failed to load");
      } finally {
        setLoading(false);
      }
    })();
  }, [refreshSessions, refreshPlayer, refreshDevices, showToast]);

  // Poll now-playing while visible (this also drives server-side position sync)
  useEffect(() => {
    if (!connected) return;
    const tick = () => {
      if (document.visibilityState === "visible") {
        refreshPlayer();
        refreshDevices();
      }
    };
    const iv = setInterval(tick, 5000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [connected, refreshPlayer, refreshDevices]);

  const pickDevice = (id: string) => {
    setDeviceId(id);
    localStorage.setItem("ms_device", id);
  };

  const deviceChoiceValid = deviceId === "auto" || devices.some((d) => d.id === deviceId);
  const deviceBody = () =>
    deviceChoiceValid && deviceId !== "auto" ? { device_id: deviceId } : {};

  const activate = async (session: Session) => {
    if (busyId) return;
    setBusyId(session.id);
    try {
      refreshDevices();
      const data = await api<{ sessions: Session[] }>(`/api/sessions/${session.id}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(deviceBody()),
      });
      setSessions(data.sessions);
      setTimeout(refreshPlayer, 800);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to switch");
      refreshDevices();
    } finally {
      setBusyId(null);
    }
  };

  const controlPlayer = async (action: "pause" | "resume", session?: Session) => {
    if (controlling || busyId) return;
    setControlling(true);
    try {
      await api("/api/player/control", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      setPlaying((prev) => (prev ? { ...prev, is_paused: action === "pause" } : prev));
      setTimeout(refreshPlayer, 600);
    } catch (e) {
      // Resume often 404s when Spotify has no "active" player — start the
      // session instead of leaving the play button dead.
      if (action === "resume" && session) {
        setControlling(false);
        await activate(session);
        return;
      }
      showToast(e instanceof Error ? e.message : "Playback control failed");
      refreshDevices();
    } finally {
      setControlling(false);
    }
  };

  const swap = async () => {
    if (swapping || busyId) return;
    setSwapping(true);
    try {
      const data = await api<{ active: string; sessions: Session[] }>("/api/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(deviceBody()),
      });
      setSessions(data.sessions);
      showToast(`Rotated to “${data.active}”`);
      setTimeout(refreshPlayer, 800);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to rotate");
      refreshDevices();
    } finally {
      setSwapping(false);
    }
  };

  const saveCurrent = async () => {
    setSaving(true);
    try {
      await api("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      await refreshSessions();
      showToast("Session saved");
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const rename = async (session: Session, name: string) => {
    if (!name.trim() || name === session.name) return;
    setSessions((prev) => prev.map((s) => (s.id === session.id ? { ...s, name } : s)));
    try {
      await api(`/api/sessions/${session.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Rename failed");
      refreshSessions();
    }
  };

  const remove = async (session: Session, confirmFirst = true) => {
    if (confirmFirst && !confirm(`Delete session "${session.name}"?`)) return;
    setOpenDeleteId(null);
    setSessions((prev) => prev.filter((s) => s.id !== session.id));
    try {
      await api(`/api/sessions/${session.id}`, { method: "DELETE" });
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Delete failed");
      refreshSessions();
    }
  };

  if (loading) {
    return (
      <main className="grid flex-1 place-items-center">
        <EqBars live className="h-6" />
      </main>
    );
  }

  if (needsPassword) {
    return <PasswordGate onGranted={() => location.reload()} />;
  }

  if (!connected) {
    return (
      <main className="grid flex-1 place-items-center p-6">
        <div className="w-full max-w-sm space-y-8 text-center">
          <Wordmark className="justify-center text-3xl" />
          <p className="text-pretty text-sm leading-relaxed text-muted">
            Keep several listening sessions going at once — an album, a podcast, an audiobook —
            and move Spotify between them without losing your place in any of them.
          </p>
          <a
            href="/api/auth/login"
            className="press inline-block w-full rounded-full bg-live px-6 py-4 font-display font-semibold text-background"
          >
            Connect Spotify
          </a>
        </div>
      </main>
    );
  }

  const active = sessions.find((s) => s.is_active) ?? null;
  const shelf = sessions.filter((s) => !s.is_active);
  const liveMatch = !!playing && !!active && matchesSession(playing, active);
  const unsaved = playing && !sessions.some((s) => matchesSession(playing, s));

  return (
    <main className="mx-auto w-full max-w-lg flex-1 px-5 pb-40">
      <header className="flex items-center justify-between pb-6 pt-[max(1.25rem,env(safe-area-inset-top))]">
        <Wordmark className="text-lg" />
        <select
          value={deviceChoiceValid ? deviceId : "auto"}
          onChange={(e) => pickDevice(e.target.value)}
          onFocus={refreshDevices}
          className="h-9 max-w-[50%] truncate rounded-full border border-line bg-surface px-3 text-xs text-muted"
          aria-label="Playback device"
        >
          <option value="auto">iPhone if available</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
              {d.type === "Smartphone" ? "" : ` (${d.type})`}
            </option>
          ))}
        </select>
      </header>

      {unsaved && (
        <section aria-label="Unsaved playback" className={sessions.length === 0 ? "" : "mb-8"}>
          <Eyebrow live={!playing.is_paused}>Playing now — unsaved</Eyebrow>
          <UnsavedNow playing={playing} saving={saving} onSave={saveCurrent} />
        </section>
      )}

      {sessions.length === 0 && !unsaved ? (
        <div className="rise mt-20 space-y-3 text-center">
          <p className="font-display text-2xl font-semibold text-foreground">
            Nothing on the shelf yet.
          </p>
          <p className="mx-auto max-w-60 text-sm leading-relaxed text-muted">
            Play something in Spotify, then save it here to start your first session.
          </p>
        </div>
      ) : (
        <>
          {active && (
            <section aria-label="Now active">
              <Eyebrow live={liveMatch && !playing?.is_paused}>On air</Eyebrow>
              <Deck
                session={active}
                playing={liveMatch ? playing : null}
                busy={busyId === active.id || controlling}
                onTransport={() => {
                  if (liveMatch && playing && !playing.is_paused) {
                    controlPlayer("pause");
                  } else if (liveMatch && playing?.is_paused) {
                    controlPlayer("resume", active);
                  } else {
                    activate(active);
                  }
                }}
                onRename={(name) => rename(active, name)}
                onDelete={() => remove(active)}
              />
            </section>
          )}

          {shelf.length > 0 && (
            <section aria-label="Saved sessions" className="mt-8">
              <Eyebrow>Shelf</Eyebrow>
              <ul className="divide-y divide-line">
                {shelf.map((s, i) => (
                  <ShelfRow
                    key={s.id}
                    session={s}
                    index={i}
                    busy={busyId === s.id}
                    disabled={busyId !== null}
                    revealed={openDeleteId === s.id}
                    onReveal={(open) => setOpenDeleteId(open ? s.id : null)}
                    onActivate={() => activate(s)}
                    onRename={(name) => rename(s, name)}
                    onDelete={() => remove(s, false)}
                  />
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <div className="fixed inset-x-0 bottom-0 bg-gradient-to-t from-background via-background/95 to-transparent pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-10">
        <div className="mx-auto flex max-w-lg gap-2.5 px-5">
          <button
            onClick={saveCurrent}
            disabled={saving}
            className="press h-13 flex-1 rounded-full border border-line bg-surface font-medium text-foreground disabled:opacity-40"
          >
            {saving ? "Saving…" : "Save what’s playing"}
          </button>
          <button
            onClick={swap}
            disabled={swapping || busyId !== null || sessions.length < 2}
            className="press flex h-13 shrink-0 items-center gap-2 rounded-full bg-live px-6 font-display font-semibold text-background disabled:opacity-40"
          >
            {swapping ? (
              <span className="size-4 animate-spin rounded-full border-2 border-background/30 border-t-background" />
            ) : (
              <Icon d={PATHS.swap} className="size-4" />
            )}
            Rotate
          </button>
        </div>
      </div>

      {toast && (
        <div
          role="status"
          className="toast-in fixed left-1/2 top-[max(1rem,env(safe-area-inset-top))] z-50 max-w-[85%] -translate-x-1/2 truncate rounded-full border border-line bg-surface-2 px-4 py-2.5 text-sm shadow-lg shadow-black/40"
        >
          {toast}
        </div>
      )}
    </main>
  );
}

/* ---------- Pieces ---------- */

function Wordmark({ className }: { className?: string }) {
  return (
    <h1 className={`flex items-baseline gap-px font-display font-bold tracking-tight ${className ?? ""}`}>
      Q<span className="text-live">&apos;d</span>
    </h1>
  );
}

function Eyebrow({ children, live }: { children: React.ReactNode; live?: boolean }) {
  return (
    <p className="mb-2.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted">
      {live !== undefined && (
        <span className={`size-1.5 rounded-full ${live ? "bg-live" : "bg-muted/50"}`} />
      )}
      {children}
    </p>
  );
}

function EqBars({ live, className }: { live: boolean; className?: string }) {
  return (
    <span className={`flex items-end gap-[3px] ${className ?? "h-3.5"}`} aria-hidden>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          data-live={live}
          className="eq-bar w-[3px] rounded-full bg-live"
          style={{ height: "100%", animationDelay: `${i * 150}ms`, animationDuration: `${0.9 + i * 0.15}s` }}
        />
      ))}
    </span>
  );
}

function Artwork({ url, kind, size, radius }: { url: string | null; kind: Kind; size: string; radius: string }) {
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" className={`art shrink-0 object-cover ${size} ${radius}`} />
  ) : (
    <div className={`art grid shrink-0 place-items-center bg-surface-2 text-muted ${size} ${radius}`}>
      <KindIcon kind={kind} className="size-5" />
    </div>
  );
}

function NameEditor({
  name,
  editing,
  setEditing,
  onRename,
  className,
}: {
  name: string;
  editing: boolean;
  setEditing: (v: boolean) => void;
  onRename: (name: string) => void;
  className: string;
}) {
  if (!editing) return <p className={`truncate ${className}`}>{name}</p>;
  return (
    <EditInput
      initial={name}
      className={className}
      onDone={(value, commit) => {
        if (commit) onRename(value);
        setEditing(false);
      }}
    />
  );
}

/** Mounted only while editing, so its state initializes fresh each time. */
function EditInput({
  initial,
  className,
  onDone,
}: {
  initial: string;
  className: string;
  onDone: (value: string, commit: boolean) => void;
}) {
  const [draft, setDraft] = useState(initial);
  return (
    <input
      autoFocus
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Enter") onDone(draft, true);
        if (e.key === "Escape") onDone(draft, false);
      }}
      onBlur={() => onDone(draft, true)}
      className={`w-full rounded-lg bg-surface-2 px-2 py-0.5 text-base outline-none ${className}`}
    />
  );
}

function CardActions({
  onEdit,
  onDelete,
}: {
  onEdit: () => void;
  onDelete: () => void;
}) {
  return (
    <div className="flex shrink-0">
      <button
        aria-label="Rename"
        onClick={onEdit}
        className="press grid size-11 place-items-center rounded-full text-muted hover:text-foreground"
      >
        <Icon d={PATHS.pencil} className="size-3.5" />
      </button>
      <button
        aria-label="Delete"
        onClick={onDelete}
        className="press -ml-1.5 grid size-11 place-items-center rounded-full text-muted hover:text-foreground"
      >
        <Icon d={PATHS.x} className="size-3.5" />
      </button>
    </div>
  );
}

function UnsavedNow({
  playing,
  saving,
  onSave,
}: {
  playing: NowPlaying;
  saving: boolean;
  onSave: () => void;
}) {
  return (
    <div className="rise flex items-center gap-3.5 rounded-[28px] border border-dashed border-line bg-surface/50 p-4">
      <Artwork url={playing.artwork_url} kind={playing.kind} size="size-16" radius="rounded-xl" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-display text-lg font-semibold leading-snug">{playing.title}</p>
        <p className="mt-0.5 truncate text-sm text-muted">{playing.subtitle}</p>
        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
          <KindIcon kind={playing.kind} className="size-3.5" />
          {playing.is_paused ? "Paused" : "Playing"}
          {playing.device_name ? ` on ${playing.device_name}` : ""}
        </p>
      </div>
      <button
        type="button"
        onClick={onSave}
        disabled={saving}
        className="press h-11 shrink-0 rounded-full bg-live px-4 font-display text-sm font-semibold text-background disabled:opacity-40"
      >
        {saving ? "Saving…" : "Save"}
      </button>
    </div>
  );
}

/** The ON AIR deck: the one live session, elevated above everything else. */
function Deck({
  session,
  playing,
  busy,
  onTransport,
  onRename,
  onDelete,
}: {
  session: Session;
  playing: NowPlaying | null;
  busy: boolean;
  onTransport: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const position = playing ? playing.position_ms : session.position_ms;
  const duration = playing?.duration_ms ?? session.duration_ms;
  const progress = duration && duration > 0 ? Math.min(100, (position / duration) * 100) : null;
  const isLive = !!playing && !playing.is_paused;

  return (
    // 28px outer = 12px artwork radius + 16px padding (concentric radii)
    <div className="rise rounded-[28px] bg-surface p-4 shadow-[0_1px_0_oklch(1_0_0/0.06)_inset,0_12px_32px_-12px_oklch(0_0_0/0.8)]">
      <div className="flex items-start gap-4">
        <div className="relative shrink-0">
          <Artwork url={session.artwork_url} kind={session.kind} size="size-19" radius="rounded-xl" />
          <button
            type="button"
            aria-label={isLive ? "Pause" : "Play"}
            onClick={onTransport}
            disabled={busy}
            className="press absolute inset-0 grid place-items-center rounded-xl bg-black/45 text-foreground disabled:opacity-50"
          >
            {busy ? (
              <span className="size-5 animate-spin rounded-full border-2 border-foreground/30 border-t-foreground" />
            ) : (
              <Icon d={isLive ? PATHS.pause : PATHS.play} filled className="size-7" />
            )}
          </button>
        </div>
        <div className="min-w-0 flex-1 pt-0.5">
          <div className="flex items-start justify-between gap-1">
            <NameEditor
              name={session.name}
              editing={editing}
              setEditing={setEditing}
              onRename={onRename}
              className="font-display text-xl font-semibold leading-snug"
            />
            {isLive && <EqBars live className="mt-1.5 h-3.5 shrink-0" />}
          </div>
          <p className="mt-1 truncate text-sm text-muted">
            {session.title}
            {session.subtitle && session.subtitle !== session.name ? ` — ${session.subtitle}` : ""}
          </p>
          <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted">
            <KindIcon kind={session.kind} className="size-3.5" />
            {KIND_LABEL[session.kind]}
            <span aria-hidden>·</span>
            {fmtAge(session.created_at)} old
            {playing && (
              <>
                <span aria-hidden>·</span>
                {playing.is_paused ? "Paused" : "Playing"}
                {playing.device_name ? ` on ${playing.device_name}` : ""}
              </>
            )}
          </p>
        </div>
        <CardActions onEdit={() => setEditing(true)} onDelete={onDelete} />
      </div>
      <div className="mt-4 flex items-center gap-3">
        <span className="font-mono text-xs tabular-nums text-muted">{fmtMs(position)}</span>
        <div className="h-1 flex-1 overflow-hidden rounded-full bg-surface-2">
          {progress !== null && (
            <div
              className="h-full rounded-full bg-live transition-[width] duration-1000 ease-linear"
              style={{ width: `${progress}%` }}
            />
          )}
        </div>
        <span className="font-mono text-xs tabular-nums text-muted">
          {duration ? fmtMs(duration) : "—"}
        </span>
      </div>
      {busy && (
        <div className="mt-3 flex justify-center">
          <span className="size-4 animate-spin rounded-full border-2 border-line border-t-live" />
        </div>
      )}
    </div>
  );
}

const DELETE_W = 88;

/** A parked session on the shelf: swipe left to reveal delete, tap to play. */
function ShelfRow({
  session,
  index,
  busy,
  disabled,
  revealed,
  onReveal,
  onActivate,
  onRename,
  onDelete,
}: {
  session: Session;
  index: number;
  busy: boolean;
  disabled: boolean;
  revealed: boolean;
  onReveal: (open: boolean) => void;
  onActivate: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const startX = useRef(0);
  const startY = useRef(0);
  const origin = useRef(0);
  const axis = useRef<"none" | "x" | "y">("none");
  const lastDx = useRef(0);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const offset = dragging ? dx : revealed ? -DELETE_W : 0;

  const onPointerDown = (e: React.PointerEvent) => {
    if (editing) return;
    startX.current = e.clientX;
    startY.current = e.clientY;
    origin.current = revealed ? -DELETE_W : 0;
    axis.current = "none";
    lastDx.current = origin.current;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (editing) return;
    const mx = e.clientX - startX.current;
    const my = e.clientY - startY.current;
    if (axis.current === "none") {
      if (Math.abs(mx) < 10 && Math.abs(my) < 10) return;
      axis.current = Math.abs(mx) >= Math.abs(my) ? "x" : "y";
      if (axis.current === "x") setDragging(true);
    }
    if (axis.current !== "x") return;
    const next = Math.min(0, Math.max(-DELETE_W, origin.current + mx));
    lastDx.current = next;
    setDx(next);
  };

  const onPointerUp = () => {
    if (axis.current === "x") {
      const open = lastDx.current < -DELETE_W / 2;
      onReveal(open);
      setDx(open ? -DELETE_W : 0);
    } else if (axis.current === "none" && !disabled && !editing && !revealed) {
      onActivate();
    } else if (revealed && axis.current === "none") {
      onReveal(false);
    }
    axis.current = "none";
    setDragging(false);
  };

  return (
    <li
      className="rise relative overflow-hidden"
      style={{ animationDelay: `${Math.min(index + 1, 6) * 90}ms` }}
    >
      <button
        type="button"
        onClick={onDelete}
        className="absolute inset-y-0 right-0 grid w-[88px] place-items-center bg-red-600 text-sm font-semibold text-white"
        tabIndex={revealed ? 0 : -1}
      >
        Delete
      </button>
      <div
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className={`relative z-10 flex items-center bg-background ${dragging ? "" : "swipe-snap"}`}
        style={{ transform: `translateX(${offset}px)`, touchAction: "pan-y" }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-3.5 py-3">
          <Artwork url={session.artwork_url} kind={session.kind} size="size-12" radius="rounded-lg" />
          <div className="min-w-0 flex-1">
            <NameEditor
              name={session.name}
              editing={editing}
              setEditing={setEditing}
              onRename={onRename}
              className="font-display text-base font-medium leading-snug"
            />
            <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted">
              <KindIcon kind={session.kind} className="size-3 shrink-0" />
              <span className="truncate">{session.title}</span>
            </p>
          </div>
          <div className="shrink-0 text-right">
            {busy ? (
              <span className="inline-block size-4 animate-spin rounded-full border-2 border-line border-t-live" />
            ) : (
              <>
                <p className="font-mono text-xs tabular-nums text-muted">{fmtMs(session.position_ms)}</p>
                <p className="mt-0.5 text-[11px] text-muted/70">
                  {fmtAge(session.created_at)} · {fmtRelative(session.updated_at)}
                </p>
              </>
            )}
          </div>
        </div>
        <button
          aria-label="Rename"
          onClick={(e) => {
            e.stopPropagation();
            setEditing(true);
          }}
          className="press grid size-11 shrink-0 place-items-center rounded-full text-muted hover:text-foreground"
        >
          <Icon d={PATHS.pencil} className="size-3.5" />
        </button>
      </div>
    </li>
  );
}

function PasswordGate({ onGranted }: { onGranted: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      onGranted();
    } catch {
      setError("Wrong password. Try again.");
      setBusy(false);
    }
  };

  return (
    <main className="grid flex-1 place-items-center p-6">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5 text-center">
        <Wordmark className="justify-center text-3xl" />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          autoFocus
          className="h-13 w-full rounded-2xl border border-line bg-surface px-4 text-center text-base outline-none transition-[border-color] duration-150 focus:border-live"
        />
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button
          type="submit"
          disabled={busy || !password}
          className="press h-13 w-full rounded-full bg-live font-display font-semibold text-background disabled:opacity-40"
        >
          Unlock
        </button>
      </form>
    </main>
  );
}
