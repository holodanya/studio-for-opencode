import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUp,
  Check,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { getStudioApi } from "../lib/api";
import type { GoPoolResponse, MachineTarget, QuotaWindow } from "../lib/types";

function formatReset(iso: string | null): string {
  if (!iso) return "";
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const diff = at - Date.now();
  if (diff <= 0) return "resetting";
  const min = Math.round(diff / 60_000);
  if (min < 60) return `in ${min}m`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 24) return `in ${h}h ${m}m`;
  return `in ${Math.floor(h / 24)}d ${h % 24}h`;
}

function barClass(pct: number): string {
  if (pct >= 95) return "bg-err";
  if (pct >= 80) return "bg-warn";
  if (pct >= 50) return "bg-zinc-400";
  return "bg-ok";
}

function WindowRow({ window }: { window: QuotaWindow }) {
  const pct = Math.max(0, Math.min(100, Number(window.percentUsed) || 0));
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 min-w-0">
        <span className="w-[58px] shrink-0 text-caption text-ink-3 truncate">
          {window.label}
        </span>
        <div className="flex-1 min-w-0 h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
          <div
            className={`h-full rounded-full ${barClass(pct)}`}
            style={{ width: `${Math.max(2, pct)}%` }}
          />
        </div>
        <span className="w-[32px] shrink-0 text-right font-mono text-caption text-zinc-300 tabular-nums">
          {pct.toFixed(0)}%
        </span>
      </div>
      <div className="pl-[64px] text-caption text-ink-3">
        {formatReset(window.resetAt)}
      </div>
    </div>
  );
}

export const GoPoolPanel: React.FC<{ machine: MachineTarget }> = ({ machine }) => {
  const api = useMemo(() => getStudioApi(machine), [machine]);
  const [data, setData] = useState<GoPoolResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [action, setAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [keyDraft, setKeyDraft] = useState("");

  const apply = useCallback((res: GoPoolResponse) => {
    setData(res);
    setError(null);
  }, []);

  const load = useCallback(
    async (refresh: boolean) => {
      try {
        const res = refresh ? await api.refreshGoPool() : await api.getGoPool();
        apply(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load OpenCode Go pool");
      } finally {
        setLoading(false);
      }
    },
    [api, apply]
  );

  useEffect(() => {
    setLoading(true);
    void load(true);
    const timer = setInterval(() => {
      void load(false);
    }, 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const run = async (name: string, fn: () => Promise<GoPoolResponse>) => {
    setAction(name);
    setError(null);
    try {
      apply(await fn());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Action failed");
    } finally {
      setAction(null);
    }
  };

  const pool = data?.pool;
  const reloadPending = Boolean(
    data?.reload.pendingReasons?.some((r) => r.startsWith("opencode-go-pool"))
  );

  return (
    <div className="mt-2.5 w-full min-w-0 overflow-hidden rounded-xl border border-line-medium bg-zinc-400/[0.04] p-2.5">
      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
        <ShieldCheck className="w-3.5 h-3.5 text-zinc-200 shrink-0" />
        <span className="min-w-0 text-[11.5px] font-semibold text-zinc-100 truncate">
          OpenCode Go subscriptions
        </span>
        <span className="text-caption text-ink-3 shrink-0">
          {pool?.keys.length ?? 0} key{(pool?.keys.length ?? 0) === 1 ? "" : "s"}
        </span>
        <div className="ml-auto flex items-center gap-1.5 shrink-0">
          {loading ? <Loader2 className="w-3 h-3 animate-spin text-ink-2" /> : null}
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={loading || Boolean(action)}
            className="inline-flex items-center gap-1 px-1.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-line text-caption text-zinc-300 cursor-pointer disabled:opacity-40"
            title="Refresh quotas now"
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void run("reset", () => api.clearGoPoolCooldowns())}
            disabled={Boolean(action)}
            className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] border border-line text-ink-2 cursor-pointer disabled:opacity-40"
            title="Reset exhausted cooldowns"
          >
            <RotateCcw className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div className="mt-1 text-caption text-ink-3 leading-snug">
        First healthy key is used. On 401/402/403/429 the same request is retried with the
        next key; quotas are polled every 60s and keys switch before the next turn fails.
      </div>

      {reloadPending && (
        <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-line-medium bg-white/[0.04] px-2 py-1.5 text-caption text-ink-2">
          <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />
          <span className="min-w-0">
            Engine reload queued — failover routing activates when the current turn
            finishes.
          </span>
        </div>
      )}

      {error && (
        <div className="mt-2 rounded-lg border border-line-medium bg-white/[0.04] px-2 py-1.5 text-caption text-ink-2 break-words">
          {error}
        </div>
      )}

      <div className="mt-2 space-y-1.5">
        {(pool?.keys || []).map((key) => {
          const exhausted = Boolean(
            key.exhaustedUntil && Date.parse(key.exhaustedUntil) > Date.now()
          );
          return (
            <div
              key={key.id}
              className={`min-w-0 rounded-lg border px-2 py-1.5 ${
                key.active
                  ? "border-line-medium bg-zinc-400/[0.06]"
                  : "border-line bg-black/15"
              }`}
            >
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <div className="flex items-center gap-1 min-w-0 flex-1">
                  <KeyRound className="w-3 h-3 text-ink-3 shrink-0" />
                  <span className="text-meta font-medium text-zinc-200 truncate">
                    {key.label}
                  </span>
                  <span className="font-mono text-caption text-ink-3 truncate">
                    {key.maskedKey}
                  </span>
                </div>
                <div className="ml-auto flex items-center gap-1 shrink-0">
                  {key.active && (
                    <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-zinc-400/15 border border-line-medium text-caption font-semibold text-zinc-200">
                      <Check className="w-2.5 h-2.5" />
                      Active
                    </span>
                  )}
                  {exhausted && (
                    <span className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-white/[0.04] border border-line-medium text-caption text-ink-2">
                      Exhausted
                    </span>
                  )}
                  {!key.active && (
                    <button
                      type="button"
                      onClick={() =>
                        void run(`prefer:${key.id}`, () => api.preferGoPoolKey(key.id))
                      }
                      disabled={Boolean(action)}
                      className="inline-flex items-center gap-0.5 px-1 py-0.5 rounded bg-white/[0.04] hover:bg-white/[0.08] border border-line text-caption text-zinc-300 cursor-pointer disabled:opacity-40"
                      title="Make this key the first choice"
                    >
                      <ArrowUp className="w-2.5 h-2.5" />
                      Use
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (!window.confirm(`Remove ${key.label} from the failover pool?`)) return;
                      void run(`remove:${key.id}`, () => api.removeGoPoolKey(key.id));
                    }}
                    disabled={Boolean(action)}
                    className="p-0.5 rounded text-ink-3 hover:text-err hover:bg-white/[0.04] cursor-pointer disabled:opacity-40"
                    title="Remove key"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="mt-1.5 space-y-1">
                {(key.windows || []).length > 0 ? (
                  key.windows.map((w) => <WindowRow key={w.label} window={w} />)
                ) : (
                  <div className="text-caption text-ink-3">
                    {key.lastCheckedAt ? "No live windows" : "Quota not checked yet"}
                    {key.note ? ` · ${key.note}` : ""}
                  </div>
                )}
              </div>

              {(key.exhaustedUntil || key.lastError) && (
                <div className="mt-1 text-caption text-ink-3 break-words">
                  {key.exhaustedUntil
                    ? `Back in rotation ${formatReset(key.exhaustedUntil)}`
                    : key.lastError}
                  {key.lastError && key.exhaustedUntil ? ` · ${key.lastError}` : ""}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            role="switch"
            aria-checked={Boolean(pool?.enabled)}
            onClick={() => void run("toggle", () => api.setGoPoolEnabled(!pool?.enabled))}
            disabled={Boolean(action) || !pool}
            className={`relative w-7 h-4 rounded-full transition-colors cursor-pointer disabled:opacity-40 ${
              pool?.enabled ? "bg-zinc-400/70" : "bg-white/[0.12]"
            }`}
            title="Enable/disable automatic failover"
          >
            <span
              className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all ${
                pool?.enabled ? "left-3.5" : "left-0.5"
              }`}
            />
          </button>
          <span className="text-caption text-ink-2">
            Auto-failover {pool?.enabled ? "on" : "off"}
          </span>
        </div>
        <div className="ml-auto text-caption text-ink-3">
          {pool?.lastRefreshAt
            ? `checked ${new Date(pool.lastRefreshAt).toLocaleTimeString()}`
            : ""}
        </div>
      </div>

      <div className="mt-2 flex flex-col gap-1.5 min-w-0">
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Label (e.g. Subscription 2)"
          className="w-full min-w-0 px-2 py-1.5 rounded-lg bg-canvas border border-line-strong text-meta text-zinc-200 placeholder:text-ink-4 outline-none focus:border-line-medium"
        />
        <div className="flex items-center gap-1.5 min-w-0">
          <input
            value={keyDraft}
            onChange={(e) => setKeyDraft(e.target.value)}
            placeholder="Paste OpenCode Go API key"
            type="password"
            autoComplete="off"
            className="flex-1 min-w-0 px-2 py-1.5 rounded-lg bg-canvas border border-line-strong text-meta text-zinc-200 placeholder:text-ink-4 outline-none focus:border-line-medium font-mono"
          />
          <button
            type="button"
            onClick={() => {
              const key = keyDraft.trim();
              if (!key) return;
              setAction("add");
              setError(null);
              void api
                .addGoPoolKey(label.trim(), key)
                .then((res) => {
                  apply(res);
                  setKeyDraft("");
                  setLabel("");
                })
                .catch((err) =>
                  setError(err instanceof Error ? err.message : "Failed to add key")
                )
                .finally(() => setAction(null));
            }}
            disabled={Boolean(action) || !keyDraft.trim()}
            className="shrink-0 inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg bg-zinc-400/20 hover:bg-zinc-400/30 border border-line-medium text-meta font-medium text-zinc-100 cursor-pointer disabled:opacity-40"
          >
            {action === "add" ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Plus className="w-3 h-3" />
            )}
            Add
          </button>
        </div>
      </div>

      {(pool?.keys.length ?? 0) < 2 && (
        <div className="mt-1.5 text-caption text-ink-3">
          Add a second key to enable automatic failover. The first subscription stays
          untouched.
        </div>
      )}
    </div>
  );
};
