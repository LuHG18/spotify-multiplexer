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

const KIND_BADGE: Record<Kind, { icon: string; label: string }> = {
  music: { icon: "♪", label: "Music" },
  podcast: { icon: "🎙", label: "Podcast" },
  audiobook: { icon: "📖", label: "Book" },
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
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || data.error || `Request failed (${res.status})`);
    (err as Error & { code?: string }).code = data.error;
    throw err;
  }
  return data as T;
}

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
  const [toast, setToast] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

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
      setDevices(data.devices.filter((d) => !d.is_restricted));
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

  // Poll now-playing while visible
  useEffect(() => {
    if (!connected) return;
    const tick = () => {
      if (document.visibilityState === "visible") refreshPlayer();
    };
    const iv = setInterval(tick, 5000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(iv);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [connected, refreshPlayer]);

  const pickDevice = (id: string) => {
    setDeviceId(id);
    localStorage.setItem("ms_device", id);
  };

  const activate = async (session: Session) => {
    if (busyId) return;
    setBusyId(session.id);
    try {
      const body = deviceId !== "auto" ? { device_id: deviceId } : {};
      const data = await api<{ sessions: Session[] }>(`/api/sessions/${session.id}/activate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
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

  const swap = async () => {
    if (swapping || busyId) return;
    setSwapping(true);
    try {
      const body = deviceId !== "auto" ? { device_id: deviceId } : {};
      const data = await api<{ active: string; sessions: Session[] }>("/api/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      setSessions(data.sessions);
      showToast(`Switched to “${data.active}”`);
      setTimeout(refreshPlayer, 800);
    } catch (e) {
      showToast(e instanceof Error ? e.message : "Failed to swap");
      refreshDevices();
    } finally {
      setSwapping(false);
    }
  };

  const saveCurrent = async () => {
    setSaving(true);
    try {
      await api("/api/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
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

  const remove = async (session: Session) => {
    if (!confirm(`Delete session "${session.name}"?`)) return;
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
      <main className="flex-1 grid place-items-center">
        <div className="size-8 animate-spin rounded-full border-2 border-neutral-700 border-t-[#1DB954]" />
      </main>
    );
  }

  if (needsPassword) {
    return <PasswordGate onGranted={() => location.reload()} />;
  }

  if (!connected) {
    return (
      <main className="flex-1 grid place-items-center p-6">
        <div className="w-full max-w-sm text-center space-y-6">
          <Logo />
          <p className="text-neutral-400 text-sm leading-relaxed">
            Save multiple listening sessions — music, podcasts, audiobooks — and switch
            Spotify between them without losing your place.
          </p>
          <a
            href="/api/auth/login"
            className="inline-block w-full rounded-full bg-[#1DB954] px-6 py-3.5 font-semibold text-black active:scale-[0.98] transition"
          >
            Connect Spotify
          </a>
        </div>
      </main>
    );
  }

  return (
    <main className="flex-1 w-full max-w-lg mx-auto px-4 pb-32">
      <header className="flex items-center justify-between pt-6 pb-4">
        <Logo small />
        <select
          value={deviceId}
          onChange={(e) => pickDevice(e.target.value)}
          onFocus={refreshDevices}
          className="max-w-[45%] truncate rounded-full border border-neutral-800 bg-neutral-900 px-3 py-1.5 text-xs text-neutral-300"
        >
          <option value="auto">Auto device</option>
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name} {d.is_active ? "●" : ""}
            </option>
          ))}
        </select>
      </header>

      {sessions.length === 0 ? (
        <div className="mt-16 text-center text-neutral-500 text-sm space-y-2">
          <p className="text-4xl">🎧</p>
          <p>No sessions yet.</p>
          <p>Play something in Spotify, then tap “Save current”.</p>
        </div>
      ) : (
        <ul className="space-y-2.5">
          {sessions.map((s) => (
            <SessionCard
              key={s.id}
              session={s}
              busy={busyId === s.id}
              disabled={busyId !== null}
              onActivate={() => activate(s)}
              onRename={(name) => rename(s, name)}
              onDelete={() => remove(s)}
            />
          ))}
        </ul>
      )}

      <div className="fixed inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/95 to-transparent pt-8 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="max-w-lg mx-auto px-4 space-y-3">
          {playing && (
            <div className="flex items-center gap-3 rounded-xl border border-neutral-800 bg-neutral-900/90 px-3 py-2 backdrop-blur">
              {playing.artwork_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={playing.artwork_url} alt="" className="size-9 rounded" />
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium">{playing.title}</p>
                <p className="truncate text-[11px] text-neutral-500">
                  {playing.is_paused ? "Paused" : "Playing"}
                  {playing.device_name ? ` · ${playing.device_name}` : ""}
                  {playing.duration_ms
                    ? ` · ${fmtMs(playing.position_ms)} / ${fmtMs(playing.duration_ms)}`
                    : ""}
                </p>
              </div>
            </div>
          )}
          <div className="flex gap-2">
            <button
              onClick={saveCurrent}
              disabled={saving}
              className="flex-1 rounded-full bg-[#1DB954] py-3.5 font-semibold text-black disabled:opacity-50 active:scale-[0.98] transition"
            >
              {saving ? "Saving…" : "Save current as session"}
            </button>
            <button
              onClick={swap}
              disabled={swapping || busyId !== null}
              className="flex shrink-0 items-center gap-1.5 rounded-full border border-[#1DB954]/70 px-5 py-3.5 font-semibold text-[#1DB954] disabled:opacity-50 active:scale-[0.98] transition"
            >
              {swapping ? (
                <span className="size-4 animate-spin rounded-full border-2 border-[#1DB954]/30 border-t-[#1DB954]" />
              ) : (
                <span aria-hidden className="text-base leading-none">⇄</span>
              )}
              Swap
            </button>
          </div>
        </div>
      </div>

      {toast && (
        <div className="fixed left-1/2 top-4 z-50 -translate-x-1/2 rounded-full bg-neutral-800 px-4 py-2 text-sm shadow-lg">
          {toast}
        </div>
      )}
    </main>
  );
}

function SessionCard({
  session,
  busy,
  disabled,
  onActivate,
  onRename,
  onDelete,
}: {
  session: Session;
  busy: boolean;
  disabled: boolean;
  onActivate: () => void;
  onRename: (name: string) => void;
  onDelete: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(session.name);
  const progress =
    session.duration_ms && session.duration_ms > 0
      ? Math.min(100, (session.position_ms / session.duration_ms) * 100)
      : null;

  return (
    <li
      className={`rounded-2xl border p-3 transition ${
        session.is_active
          ? "border-[#1DB954]/60 bg-[#1DB954]/[0.07]"
          : "border-neutral-800 bg-neutral-900/60"
      }`}
    >
      <div className="flex items-center gap-3">
        <button
          onClick={onActivate}
          disabled={disabled}
          className="flex min-w-0 flex-1 items-center gap-3 text-left active:scale-[0.99] transition disabled:opacity-60"
        >
          {session.artwork_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={session.artwork_url} alt="" className="size-14 shrink-0 rounded-lg" />
          ) : (
            <div className="size-14 shrink-0 rounded-lg bg-neutral-800 grid place-items-center text-lg">
              🎵
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              {session.is_active && (
                <span className="size-2 shrink-0 rounded-full bg-[#1DB954] animate-pulse" />
              )}
              {editing ? (
                <input
                  autoFocus
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      onRename(draft);
                      setEditing(false);
                    }
                    if (e.key === "Escape") setEditing(false);
                  }}
                  onBlur={() => {
                    onRename(draft);
                    setEditing(false);
                  }}
                  className="w-full rounded bg-neutral-800 px-2 py-0.5 text-sm font-semibold outline-none"
                />
              ) : (
                <p className="truncate text-sm font-semibold">{session.name}</p>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs text-neutral-400">
              {session.title}
              {session.subtitle && session.subtitle !== session.name ? ` · ${session.subtitle}` : ""}
            </p>
            <p className="mt-1 flex items-center gap-1.5 text-[11px] text-neutral-500">
              <span className="inline-flex items-center gap-1 rounded-full bg-neutral-800/80 px-1.5 py-px text-[10px] text-neutral-300">
                <span aria-hidden>{KIND_BADGE[session.kind].icon}</span>
                {KIND_BADGE[session.kind].label}
              </span>
              <span>
                {fmtMs(session.position_ms)}
                {session.duration_ms ? ` / ${fmtMs(session.duration_ms)}` : ""}
              </span>
              <span>· {fmtRelative(session.updated_at)}</span>
            </p>
          </div>
          {busy && (
            <div className="size-5 shrink-0 animate-spin rounded-full border-2 border-neutral-700 border-t-[#1DB954]" />
          )}
        </button>
        <div className="flex shrink-0 flex-col gap-1">
          <IconButton
            label="Rename"
            onClick={() => {
              setDraft(session.name);
              setEditing(true);
            }}
          >
            ✎
          </IconButton>
          <IconButton label="Delete" onClick={onDelete}>
            ✕
          </IconButton>
        </div>
      </div>
      {progress !== null && (
        <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-neutral-800">
          <div className="h-full rounded-full bg-[#1DB954]/80" style={{ width: `${progress}%` }} />
        </div>
      )}
    </li>
  );
}

function IconButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      aria-label={label}
      onClick={onClick}
      className="grid size-7 place-items-center rounded-full text-xs text-neutral-500 hover:bg-neutral-800 hover:text-neutral-200 transition"
    >
      {children}
    </button>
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
      setError("Wrong password");
      setBusy(false);
    }
  };

  return (
    <main className="flex-1 grid place-items-center p-6">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 text-center">
        <Logo />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          autoFocus
          className="w-full rounded-xl border border-neutral-800 bg-neutral-900 px-4 py-3 text-center outline-none focus:border-[#1DB954]"
        />
        {error && <p className="text-sm text-red-400">{error}</p>}
        <button
          type="submit"
          disabled={busy || !password}
          className="w-full rounded-full bg-[#1DB954] py-3 font-semibold text-black disabled:opacity-50"
        >
          Unlock
        </button>
      </form>
    </main>
  );
}

function Logo({ small }: { small?: boolean }) {
  return (
    <h1 className={`font-bold tracking-tight ${small ? "text-xl" : "text-3xl"}`}>
      Multi<span className="text-[#1DB954]">Spotify</span>
    </h1>
  );
}
