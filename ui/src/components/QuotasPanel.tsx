import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Coins,
  RefreshCw,
  ExternalLink,
  Cpu,
  Cloud,
  Sparkles,
  Zap,
  Clock,
  CheckCircle2,
  AlertCircle,
  Sliders,
  GripVertical,
  RotateCcw,
  Columns2,
  RectangleHorizontal,
} from "lucide-react";
import { getStudioApi } from "../lib/api";
import {
  GoPoolStatus,
  ProviderQuotaCard,
  QuotasSnapshot,
  QuotaWindow,
} from "../lib/types";
import {
  clampQuotaCardHeight,
  DEFAULT_QUOTA_LAYOUT,
  hasCustomQuotaLayout,
  loadQuotaLayoutPrefs,
  orderQuotaCards,
  QuotaCardLayoutPrefs,
  QuotaCardSize,
  reorderQuotaIds,
  saveQuotaLayoutPrefs,
} from "../lib/quotaLayout";

interface QuotasPanelProps {
  localQuotas: QuotasSnapshot | null;
  peerQuotas: QuotasSnapshot | null;
  loading: boolean;
  onRefresh: () => void;
  onOpenProviders: () => void;
}

interface MergedProviderCard extends ProviderQuotaCard {
  machines: string[];
}

/**
 * Old Studio servers return the auth key's windows in the quotas snapshot even
 * when the pool's active key is different. If the server did not provide
 * `activeSubscription`, enrich the card from the live pool status so the
 * Quotas tab always reflects the key that will actually serve the next turn.
 */
function enrichGoQuotaCard(
  card: ProviderQuotaCard,
  pool: GoPoolStatus | null
): ProviderQuotaCard {
  if (card.providerId !== "opencode-go" || card.activeSubscription || !pool?.enabled) {
    return card;
  }
  const active = pool.keys.find((k) => k.active);
  if (!active) return card;
  return {
    ...card,
    windows: active.windows.length > 0 ? active.windows : card.windows,
    plan: active.plan || card.plan,
    note: active.note ?? card.note,
    activeSubscription: {
      id: active.id,
      label: active.label,
      maskedKey: active.maskedKey,
    },
  };
}

function formatCompact(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "—";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString();
}

function formatResetShort(iso: string | null): string | null {
  if (!iso) return null;
  const target = Date.parse(iso);
  if (!Number.isFinite(target)) return null;
  const diffSec = Math.max(0, Math.floor((target - Date.now()) / 1000));
  if (diffSec < 60) return "<1m";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 48) return `${hrs}h${remMins > 0 ? `${remMins}m` : ""}`;
  const days = Math.floor(hrs / 24);
  return `${days}d`;
}

function formatResetIn(iso: string | null): string | null {
  if (!iso) return null;
  const target = Date.parse(iso);
  if (!Number.isFinite(target)) return null;
  const diffSec = Math.max(0, Math.floor((target - Date.now()) / 1000));
  if (diffSec < 60) return "resets <1m";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `resets in ${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 48) return `resets in ${hrs}h${remMins > 0 ? ` ${remMins}m` : ""}`;
  const days = Math.floor(hrs / 24);
  const remHrs = hrs % 24;
  return `resets in ${days}d${remHrs > 0 ? ` ${remHrs}h` : ""}`;
}

function formatWindowValue(w: QuotaWindow): { left: string; right: string } {
  if (w.unit === "percent") {
    const rem = w.remaining !== null ? `${Math.round(w.remaining)}% left` : "";
    return {
      left: `${Math.round(w.percentUsed)}% used`,
      right: rem,
    };
  }
  if (w.unit === "usd") {
    return {
      left: `$${(w.used || 0).toFixed(2)} / $${(w.limit || 0).toFixed(2)}`,
      right: w.remaining !== null ? `$${w.remaining.toFixed(2)} left` : "",
    };
  }
  if (w.unit === "images") {
    return {
      left: `${Math.round(w.used || 0)} / ${Math.round(w.limit || 0)}`,
      right: w.remaining !== null ? `${Math.round(w.remaining)} left` : "",
    };
  }
  return {
    left: `${formatCompact(w.used)} / ${formatCompact(w.limit)}`,
    right: w.remaining !== null ? `${formatCompact(w.remaining)} left` : "",
  };
}

function shortWindowLabel(label: string): string {
  if (/5h/i.test(label)) return "5h";
  if (/week|7d/i.test(label)) return "7d";
  if (/month|30d/i.test(label)) return "30d";
  if (/daily.*image/i.test(label)) return "Img";
  if (/daily/i.test(label)) return "24h";
  return label.split(" ")[0] || label;
}

function shortMachine(name: string): string {
  if (/mac/i.test(name)) return "Mac";
  if (/hpc|win|pc/i.test(name)) return "PC";
  return name.slice(0, 8);
}

const SIZE_LABELS: Array<{ id: QuotaCardSize; short: string; title: string }> = [
  { id: "compact", short: "S", title: "Compact card" },
  { id: "normal", short: "M", title: "Normal card" },
  { id: "expanded", short: "L", title: "Expanded card with detailed stats" },
];

export const QuotasPanel: React.FC<QuotasPanelProps> = ({
  localQuotas,
  peerQuotas,
  loading,
  onRefresh,
  onOpenProviders,
}) => {
  const [layoutPrefs, setLayoutPrefs] = useState<QuotaCardLayoutPrefs>(() =>
    loadQuotaLayoutPrefs()
  );
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    id: string;
    position: "before" | "after";
  } | null>(null);
  const [resizingId, setResizingId] = useState<string | null>(null);
  const [isWideGrid, setIsWideGrid] = useState(false);
  const [goPoolByMachine, setGoPoolByMachine] = useState<{
    local: GoPoolStatus | null;
    peer: GoPoolStatus | null;
  }>({ local: null, peer: null });

  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Persist layout changes immediately
  const updateLayoutPrefs = useCallback(
    (updater: (prev: QuotaCardLayoutPrefs) => QuotaCardLayoutPrefs) => {
      setLayoutPrefs((prev) => {
        const next = updater(prev);
        saveQuotaLayoutPrefs(next);
        return next;
      });
    },
    []
  );

  // Detect wide drawer (>= 520px) so cards can flow in a 2-column grid with per-card span
  useEffect(() => {
    const el = listContainerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setIsWideGrid(entry.contentRect.width >= 520);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The quota snapshot is served per provider; the pool status is the source of
  // truth for which subscription key is active. Fetch both machines so the
  // Quotas tab can show the active key even on older server builds.
  useEffect(() => {
    let cancelled = false;
    const loadGoPools = async () => {
      const [local, peer] = await Promise.all([
        getStudioApi("local")
          .getGoPool()
          .then((r) => r.pool)
          .catch(() => null),
        getStudioApi("peer")
          .getGoPool()
          .then((r) => r.pool)
          .catch(() => null),
      ]);
      if (!cancelled) setGoPoolByMachine({ local, peer });
    };
    void loadGoPools();
    const timer = setInterval(loadGoPools, 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  const { mergedCards, totals } = useMemo(() => {
    const byId = new Map<string, MergedProviderCard>();
    const snapshots = [
      localQuotas ? { snap: localQuotas, pool: goPoolByMachine.local } : null,
      peerQuotas ? { snap: peerQuotas, pool: goPoolByMachine.peer } : null,
    ].filter(
      (x): x is { snap: QuotasSnapshot; pool: GoPoolStatus | null } => Boolean(x)
    );

    for (const { snap, pool } of snapshots) {
      const mLabel = shortMachine(snap.machineName);
      for (const rawCard of snap.providers) {
        const p = enrichGoQuotaCard(rawCard, pool);
        const existing = byId.get(p.providerId);
        if (!existing) {
          byId.set(p.providerId, {
            ...p,
            machines: [mLabel],
            localUsage: { ...p.localUsage },
          });
        } else {
          if (!existing.machines.includes(mLabel)) {
            existing.machines.push(mLabel);
          }
          // Prefer whichever host actually fetched live quota windows/balances
          const existingRich = existing.windows.length + existing.balances.length;
          const incomingRich = p.windows.length + p.balances.length;
          if (incomingRich > existingRich || (p.status === "live" && existing.status !== "live")) {
            existing.windows = p.windows;
            existing.balances = p.balances;
            existing.plan = p.plan || existing.plan;
            existing.status = p.status;
            existing.note = p.note;
          }
          if (p.activeSubscription) {
            existing.activeSubscription = p.activeSubscription;
          }
          if (p.loadedModels?.length) {
            existing.loadedModels = Array.from(
              new Set([...(existing.loadedModels || []), ...p.loadedModels])
            );
          }
          // Sum local usage across both machines
          existing.localUsage.messages24h += p.localUsage.messages24h;
          existing.localUsage.messages7d += p.localUsage.messages7d;
          existing.localUsage.freshInput7d += p.localUsage.freshInput7d;
          existing.localUsage.cachedRead7d += p.localUsage.cachedRead7d;
          existing.localUsage.output7d += p.localUsage.output7d;
          existing.localUsage.reasoning7d += p.localUsage.reasoning7d;
          existing.localUsage.cost24h += p.localUsage.cost24h;
          existing.localUsage.cost7d += p.localUsage.cost7d;
          const grossIn = existing.localUsage.freshInput7d + existing.localUsage.cachedRead7d;
          existing.localUsage.cacheHitPct =
            grossIn > 0 ? Math.round((existing.localUsage.cachedRead7d / grossIn) * 1000) / 10 : 0;
        }
      }
    }

    const PRIORITY = [
      "openai",
      "opencode-go",
      "nano-gpt",
      "venice",
      "openrouter",
      "deepseek",
      "google",
      "anthropic",
      "lmstudio",
      "opencode",
    ];
    const defaultSorted = Array.from(byId.values()).sort((a, b) => {
      const aLive = a.windows.length > 0 || a.balances.length > 0 ? 0 : 1;
      const bLive = b.windows.length > 0 || b.balances.length > 0 ? 0 : 1;
      if (aLive !== bLive) return aLive - bLive;
      const ai = PRIORITY.indexOf(a.providerId);
      const bi = PRIORITY.indexOf(b.providerId);
      if (ai !== -1 && bi !== -1) return ai - bi;
      if (ai !== -1) return -1;
      if (bi !== -1) return 1;
      return a.name.localeCompare(b.name);
    });

    const cards = orderQuotaCards(defaultSorted, layoutPrefs.order);

    let cost24h = 0;
    let cost7d = 0;
    let fresh7d = 0;
    let cached7d = 0;
    let out7d = 0;
    for (const c of cards) {
      cost24h += c.localUsage.cost24h;
      cost7d += c.localUsage.cost7d;
      fresh7d += c.localUsage.freshInput7d;
      cached7d += c.localUsage.cachedRead7d;
      out7d += c.localUsage.output7d + c.localUsage.reasoning7d;
    }
    const gross = fresh7d + cached7d;
    return {
      mergedCards: cards,
      totals: {
        connectedCount: cards.length,
        cost24h,
        cost7d,
        tokens7d: fresh7d + cached7d + out7d,
        cachedRead7d: cached7d,
        cacheHitPct: gross > 0 ? Math.round((cached7d / gross) * 1000) / 10 : 0,
      },
    };
  }, [localQuotas, peerQuotas, layoutPrefs.order, goPoolByMachine]);

  const currentCardIds = useMemo(
    () => mergedCards.map((c) => c.providerId),
    [mergedCards]
  );

  const handleSetCardSize = useCallback(
    (providerId: string, size: QuotaCardSize) => {
      updateLayoutPrefs((prev) => {
        const nextSizes = { ...prev.sizes };
        const nextHeights = { ...prev.heights };
        if (size === "normal") {
          delete nextSizes[providerId];
        } else {
          nextSizes[providerId] = size;
        }
        // Clear manual height override when user picks an explicit size preset
        delete nextHeights[providerId];
        return { ...prev, sizes: nextSizes, heights: nextHeights };
      });
    },
    [updateLayoutPrefs]
  );

  const handleToggleSpan = useCallback(
    (providerId: string) => {
      updateLayoutPrefs((prev) => {
        const current = prev.spans[providerId] ?? (prev.sizes[providerId] === "expanded" ? 2 : 1);
        const nextSpan: 1 | 2 = current === 2 ? 1 : 2;
        return {
          ...prev,
          spans: { ...prev.spans, [providerId]: nextSpan },
        };
      });
    },
    [updateLayoutPrefs]
  );

  const handleResetHeight = useCallback(
    (providerId: string) => {
      updateLayoutPrefs((prev) => {
        if (!(providerId in prev.heights)) return prev;
        const nextHeights = { ...prev.heights };
        delete nextHeights[providerId];
        return { ...prev, heights: nextHeights };
      });
    },
    [updateLayoutPrefs]
  );

  const handleResetLayout = useCallback(() => {
    updateLayoutPrefs(() => ({ ...DEFAULT_QUOTA_LAYOUT }));
  }, [updateLayoutPrefs]);

  // Drag-and-drop card reordering handlers
  const handleDragStart = useCallback(
    (e: React.DragEvent<HTMLDivElement>, providerId: string) => {
      if (resizingId) {
        e.preventDefault();
        return;
      }
      setDraggedId(providerId);
      e.dataTransfer.effectAllowed = "move";
      try {
        e.dataTransfer.setData("text/plain", providerId);
      } catch {
        // ignore
      }
    },
    [resizingId]
  );

  const handleDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>, targetId: string) => {
      if (!draggedId || draggedId === targetId) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const rect = e.currentTarget.getBoundingClientRect();
      const position: "before" | "after" =
        e.clientY < rect.top + rect.height / 2 ? "before" : "after";
      setDropTarget((prev) =>
        prev && prev.id === targetId && prev.position === position
          ? prev
          : { id: targetId, position }
      );
    },
    [draggedId]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>, targetId: string) => {
      e.preventDefault();
      const sourceId = draggedId || e.dataTransfer.getData("text/plain");
      if (!sourceId || sourceId === targetId) {
        setDraggedId(null);
        setDropTarget(null);
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const position: "before" | "after" =
        e.clientY < rect.top + rect.height / 2 ? "before" : "after";
      const nextOrder = reorderQuotaIds(currentCardIds, sourceId, targetId, position);
      updateLayoutPrefs((prev) => ({ ...prev, order: nextOrder }));
      setDraggedId(null);
      setDropTarget(null);
    },
    [draggedId, currentCardIds, updateLayoutPrefs]
  );

  const handleDragEnd = useCallback(() => {
    setDraggedId(null);
    setDropTarget(null);
  }, []);

  // Vertical bottom-edge pointer resize handler
  const handleStartHeightResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, providerId: string) => {
      e.preventDefault();
      e.stopPropagation();
      const cardEl = cardRefs.current[providerId];
      if (!cardEl) return;

      const startY = e.clientY;
      const startHeight = cardEl.getBoundingClientRect().height;
      setResizingId(providerId);

      const onPointerMove = (moveEvent: PointerEvent) => {
        const nextHeight = clampQuotaCardHeight(startHeight + (moveEvent.clientY - startY));
        setLayoutPrefs((prev) => ({
          ...prev,
          heights: { ...prev.heights, [providerId]: nextHeight },
        }));
      };

      const onPointerUp = (upEvent: PointerEvent) => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp);
        window.removeEventListener("pointercancel", onPointerUp);
        const finalHeight = clampQuotaCardHeight(startHeight + (upEvent.clientY - startY));
        updateLayoutPrefs((prev) => ({
          ...prev,
          heights: { ...prev.heights, [providerId]: finalHeight },
        }));
        setResizingId(null);
      };

      window.addEventListener("pointermove", onPointerMove);
      window.addEventListener("pointerup", onPointerUp);
      window.addEventListener("pointercancel", onPointerUp);
    },
    [updateLayoutPrefs]
  );

  const isCustomized = hasCustomQuotaLayout(layoutPrefs);

  return (
    <div className="h-full min-w-0 overflow-hidden flex flex-col">
      <div className="px-3 py-2.5 border-b border-[#1c212c] flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 text-[12px] font-medium text-slate-200 min-w-0">
          <Coins className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <span className="truncate">Quotas &amp; Balances</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {isCustomized && (
            <button
              type="button"
              onClick={handleResetLayout}
              title="Reset card order & sizes"
              className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-300 hover:bg-white/[0.06] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenProviders}
            title="Manage provider API keys"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <Sliders className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            title="Refresh live balances & quotas"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] disabled:opacity-40 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      <div ref={listContainerRef} className="flex-1 overflow-y-auto p-3 space-y-3">
        {/* Global 7d summary row */}
        <div className="grid grid-cols-3 gap-1.5">
          <div className="p-2.5 rounded-xl bg-[#121620] border border-[#1f2636]">
            <div className="text-[10px] text-slate-500 uppercase tracking-wide">Active</div>
            <div className="mt-0.5 font-mono text-[13px] font-semibold text-slate-100 tabular-nums">
              {totals.connectedCount}
            </div>
            <div className="text-[10px] text-slate-500">providers</div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#121620] border border-[#1f2636]">
            <div className="text-[10px] text-slate-500 uppercase tracking-wide">Spend 7d</div>
            <div className="mt-0.5 font-mono text-[13px] font-semibold text-emerald-300 tabular-nums">
              ${totals.cost7d.toFixed(2)}
            </div>
            <div className="text-[10px] text-slate-500 font-mono tabular-nums">
              24h: ${totals.cost24h.toFixed(2)}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-[#121620] border border-[#1f2636]">
            <div className="text-[10px] text-slate-500 uppercase tracking-wide">Cache Hit</div>
            <div className="mt-0.5 font-mono text-[13px] font-semibold text-amber-300 tabular-nums">
              {totals.cacheHitPct > 0 ? `${totals.cacheHitPct.toFixed(0)}%` : "—"}
            </div>
            <div className="text-[10px] text-slate-500 font-mono tabular-nums">
              {formatCompact(totals.tokens7d)} tok
            </div>
          </div>
        </div>

        {loading && mergedCards.length === 0 && (
          <div className="p-6 text-center text-[12px] text-slate-500">
            Fetching live provider balances &amp; quotas…
          </div>
        )}

        {!loading && mergedCards.length === 0 && (
          <div className="p-5 rounded-2xl bg-[#121620] border border-[#1f2636] text-center space-y-2">
            <div className="text-[12.5px] text-slate-300">No providers connected yet</div>
            <button
              type="button"
              onClick={onOpenProviders}
              className="px-3 py-1.5 rounded-xl bg-[#1a2234] hover:bg-[#232e46] border border-[#2f3d5c] text-[11.5px] text-slate-100 cursor-pointer"
            >
              Connect Providers
            </button>
          </div>
        )}

        <div className={isWideGrid ? "grid grid-cols-2 gap-2.5 items-start" : "space-y-2.5"}>
          {mergedCards.map((card) => {
            const isLocal = card.providerId === "lmstudio";
            const isFree = card.authType === "free";
            const isOpenCodeGo = card.providerId === "opencode-go";
            const hasLocalStats = card.localUsage.messages7d > 0;
            const size: QuotaCardSize = layoutPrefs.sizes[card.providerId] || "normal";
            const customHeight = layoutPrefs.heights[card.providerId];
            const effectiveSpan: 1 | 2 =
              layoutPrefs.spans[card.providerId] ?? (size === "expanded" ? 2 : 1);
            const isDragging = draggedId === card.providerId;
            const isDropBefore =
              dropTarget?.id === card.providerId && dropTarget.position === "before";
            const isDropAfter =
              dropTarget?.id === card.providerId && dropTarget.position === "after";

            return (
              <div
                key={card.providerId}
                ref={(el) => {
                  cardRefs.current[card.providerId] = el;
                }}
                draggable={!resizingId}
                onDragStart={(e) => handleDragStart(e, card.providerId)}
                onDragOver={(e) => handleDragOver(e, card.providerId)}
                onDrop={(e) => handleDrop(e, card.providerId)}
                onDragEnd={handleDragEnd}
                style={customHeight ? { height: `${customHeight}px` } : undefined}
                className={`group relative rounded-2xl border transition-all flex flex-col ${
                  isWideGrid && effectiveSpan === 2 ? "col-span-2" : ""
                } ${
                  isOpenCodeGo
                    ? "bg-[#111824]/95 border-cyan-500/25"
                    : "bg-[#121620]/95 border-[#202737]"
                } ${isDragging ? "opacity-45 scale-[0.985]" : ""} ${
                  resizingId === card.providerId ? "ring-1 ring-cyan-400/50 select-none" : ""
                }`}
              >
                {/* Drop insertion line indicators */}
                {isDropBefore && (
                  <div className="pointer-events-none absolute -top-[6px] left-2 right-2 h-[2.5px] rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)] z-20" />
                )}
                {isDropAfter && (
                  <div className="pointer-events-none absolute -bottom-[6px] left-2 right-2 h-[2.5px] rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)] z-20" />
                )}

                <div
                  className={`flex-1 min-h-0 ${
                    customHeight ? "overflow-y-auto" : ""
                  } ${
                    size === "compact"
                      ? "px-2.5 py-1.5 space-y-1"
                      : size === "expanded"
                        ? "p-3.5 space-y-3"
                        : "px-2.5 py-2 space-y-1.5"
                  }`}
                >
                  {/* Header */}
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="flex items-start gap-1.5 min-w-0">
                      <span
                        title="Drag to reorder card"
                        className="mt-0.5 text-slate-600 group-hover:text-slate-400 cursor-grab active:cursor-grabbing shrink-0"
                      >
                        <GripVertical className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {isLocal ? (
                            <Cpu className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : isOpenCodeGo ? (
                            <Zap className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                          ) : isFree ? (
                            <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                          ) : (
                            <Cloud className="w-3.5 h-3.5 text-[#7aa2ff] shrink-0" />
                          )}
                          <span
                            className={`font-semibold text-slate-100 truncate ${
                              size === "expanded" ? "text-[13px]" : "text-[12px]"
                            }`}
                          >
                            {card.name}
                          </span>
                          {card.status === "live" ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                          ) : card.status === "error" ? (
                            <AlertCircle className="w-3 h-3 text-amber-400 shrink-0" />
                          ) : null}
                          {size === "normal" && card.plan && (
                            <span
                              className={`hidden sm:inline font-mono text-[9.5px] truncate ${
                                isOpenCodeGo ? "text-cyan-300/80" : "text-slate-500"
                              }`}
                            >
                              · {card.plan}
                              {card.activeSubscription ? ` · ${card.activeSubscription.label}` : ""}
                            </span>
                          )}
                        </div>
                        {size === "expanded" && (
                          <div className="mt-1 flex items-center flex-wrap gap-1.5 text-[10.5px]">
                            {card.plan && (
                              <span
                                className={`font-mono ${
                                  isOpenCodeGo ? "text-cyan-300/90" : "text-slate-400"
                                }`}
                              >
                                {card.plan}
                              </span>
                            )}
                            <span className="px-1.5 py-0.2 rounded bg-white/[0.04] border border-white/[0.06] font-mono text-[9.5px] text-slate-400">
                              {card.machines.join(" · ")}
                            </span>
                            {card.activeSubscription && (
                              <span
                                className="px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-400/25 font-mono text-[9.5px] text-cyan-200 truncate max-w-[220px]"
                                title={`Active: ${card.activeSubscription.label} · ${card.activeSubscription.maskedKey}`}
                              >
                                Active: {card.activeSubscription.label} · {card.activeSubscription.maskedKey}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Card Controls: Size S/M/L + Span (when wide) + Billing link */}
                    <div className="flex items-center gap-1 shrink-0">
                      <div
                        className={`inline-flex items-center rounded-md bg-[#0b0e15] border border-white/[0.07] p-0.5 transition-opacity ${
                          size === "normal"
                            ? "opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                            : "opacity-100"
                        }`}
                      >
                        {SIZE_LABELS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSetCardSize(card.providerId, opt.id);
                            }}
                            title={opt.title}
                            className={`px-1 py-0.5 rounded text-[9px] font-mono leading-none cursor-pointer transition-colors ${
                              size === opt.id
                                ? "bg-cyan-500/25 text-cyan-200 font-semibold"
                                : "text-slate-500 hover:text-slate-200"
                            }`}
                          >
                            {opt.short}
                          </button>
                        ))}
                      </div>

                      {isWideGrid && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleSpan(card.providerId);
                          }}
                          title={effectiveSpan === 2 ? "Half width (1 col)" : "Full width (2 cols)"}
                          className="p-1 rounded-lg text-slate-500 hover:text-slate-200 hover:bg-white/[0.06] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                        >
                          {effectiveSpan === 2 ? (
                            <Columns2 className="w-3 h-3" />
                          ) : (
                            <RectangleHorizontal className="w-3 h-3" />
                          )}
                        </button>
                      )}

                      {card.billingUrl && (
                        <a
                          href={card.billingUrl}
                          target="_blank"
                          rel="noreferrer"
                          title="Open billing dashboard"
                          className="p-1 rounded-lg text-slate-500 hover:text-slate-200 hover:bg-white/[0.06] shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      )}
                    </div>
                  </div>

                  {/* S (COMPACT): Ultra-slim chip strip */}
                  {size === "compact" ? (
                    <div className="flex items-center flex-wrap gap-1 pl-5 text-[10px] font-mono tabular-nums">
                      {card.balances.map((b) => (
                        <span
                          key={b.label}
                          className="px-1.5 py-0.5 rounded-md bg-[#0c0f16] border border-[#1d2433] text-slate-200"
                        >
                          {b.formatted}
                        </span>
                      ))}
                      {card.windows.map((w) => {
                        const pctColor =
                          w.percentUsed >= 85
                            ? "text-rose-300 border-rose-500/30 bg-rose-500/10"
                            : w.percentUsed >= 60
                              ? "text-amber-300 border-amber-500/30 bg-amber-500/10"
                              : isOpenCodeGo
                                ? "text-cyan-300 border-cyan-500/25 bg-cyan-500/10"
                                : "text-emerald-300 border-emerald-500/25 bg-emerald-500/10";
                        return (
                          <span
                            key={w.label}
                            title={`${w.label}: ${Math.round(w.percentUsed)}% used${w.resetAt ? ` (${formatResetIn(w.resetAt) || ""})` : ""}`}
                            className={`px-1.5 py-0.5 rounded-md border ${pctColor}`}
                          >
                            {shortWindowLabel(w.label)} {Math.round(w.percentUsed)}%
                          </span>
                        );
                      })}
                      {card.balances.length === 0 && card.windows.length === 0 && (
                        <span className="text-slate-500 truncate">
                          {hasLocalStats
                            ? `${card.localUsage.messages7d} steps · $${card.localUsage.cost7d.toFixed(2)}`
                            : card.plan || "Connected"}
                        </span>
                      )}
                    </div>
                  ) : size === "normal" ? (
                    /* M (MEDIUM): Crisp, compact card — visibly smaller than L */
                    <div className="space-y-1.5">
                      {card.balances.length > 0 && (
                        <div className="flex items-center flex-wrap gap-1">
                          {card.balances.map((b) => (
                            <div
                              key={b.label}
                              className="flex-1 min-w-[96px] px-2 py-1 rounded-lg bg-[#0c0f16] border border-[#1d2433] flex items-center justify-between gap-1.5"
                            >
                              <span className="text-[10px] text-slate-400 truncate">{b.label}</span>
                              <span
                                className={`font-mono text-[11px] font-semibold tabular-nums ${
                                  isLocal ? "text-emerald-300" : "text-slate-100"
                                }`}
                              >
                                {b.formatted}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {card.windows.length > 0 && (
                        <div className="space-y-1.5">
                          {card.windows.map((w) => {
                            const resetShort = formatResetShort(w.resetAt);
                            const barColor =
                              w.percentUsed >= 85
                                ? "bg-rose-500"
                                : w.percentUsed >= 60
                                  ? "bg-amber-400"
                                  : isOpenCodeGo
                                    ? "bg-cyan-400"
                                    : "bg-emerald-400";
                            const valText =
                              w.unit === "percent"
                                ? `${Math.round(w.percentUsed)}%`
                                : formatWindowValue(w).left;
                            return (
                              <div
                                key={w.label}
                                title={`${w.label}: ${formatWindowValue(w).left}${w.resetAt ? ` · ${formatResetIn(w.resetAt) || ""}` : ""}`}
                                className="space-y-0.5"
                              >
                                <div className="flex items-center justify-between gap-1.5 text-[10.5px]">
                                  <span className="text-slate-300 truncate">{w.label}</span>
                                  <span className="inline-flex items-center gap-1.5 font-mono text-[10px] text-slate-300 tabular-nums shrink-0">
                                    <span>{valText}</span>
                                    {resetShort && (
                                      <span className="text-slate-500">· {resetShort}</span>
                                    )}
                                  </span>
                                </div>
                                <div className="h-1 rounded-full bg-[#1b2232] overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                                    style={{
                                      width: `${w.percentUsed > 0 ? Math.max(3, w.percentUsed) : 0}%`,
                                    }}
                                  />
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {card.note && card.windows.length === 0 && card.balances.length === 0 && (
                        <div className="text-[10px] text-slate-400/85 truncate">{card.note}</div>
                      )}

                      {hasLocalStats && (
                        <div className="pt-1 border-t border-white/[0.05] flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[9.5px] font-mono text-slate-500 tabular-nums">
                          <span>{card.localUsage.messages7d} steps</span>
                          {card.localUsage.cachedRead7d > 0 && (
                            <>
                              <span>·</span>
                              <span className="text-amber-300/80">
                                {Math.round(card.localUsage.cacheHitPct)}% cache
                              </span>
                            </>
                          )}
                          {card.localUsage.cost7d > 0 && (
                            <>
                              <span>·</span>
                              <span className="text-emerald-300/85">
                                ${card.localUsage.cost7d.toFixed(2)}
                              </span>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  ) : (
                    /* L (EXPANDED): Full rich dashboard card with 2x2 telemetry breakdown */
                    <>
                      {/* Balances */}
                      {card.balances.length > 0 && (
                        <div className="flex items-center flex-wrap gap-1.5">
                          {card.balances.map((b) => (
                            <div
                              key={b.label}
                              className="flex-1 min-w-[110px] px-2.5 py-2 rounded-xl bg-[#0c0f16] border border-[#1d2433] flex items-center justify-between gap-2"
                            >
                              <span className="text-[10.5px] text-slate-400 truncate">
                                {b.label}
                              </span>
                              <span
                                className={`font-mono text-[12.5px] font-semibold tabular-nums ${
                                  isLocal ? "text-emerald-300" : "text-slate-100"
                                }`}
                              >
                                {b.formatted}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Live Quota Windows (full 3-line rich bars) */}
                      {card.windows.length > 0 && (
                        <div className="space-y-2.5">
                          {card.windows.map((w) => {
                            const vals = formatWindowValue(w);
                            const resetStr = formatResetIn(w.resetAt);
                            const barColor =
                              w.percentUsed >= 85
                                ? "bg-rose-500"
                                : w.percentUsed >= 60
                                  ? "bg-amber-400"
                                  : isOpenCodeGo
                                    ? "bg-cyan-400"
                                    : "bg-emerald-400";
                            return (
                              <div key={w.label} className="space-y-1">
                                <div className="flex items-center justify-between text-[11.5px]">
                                  <span className="text-slate-200 font-medium">{w.label}</span>
                                  <span className="font-mono text-slate-100 tabular-nums">
                                    {vals.left}
                                  </span>
                                </div>
                                <div className="h-2 rounded-full bg-[#1b2232] overflow-hidden">
                                  <div
                                    className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                                    style={{
                                      width: `${w.percentUsed > 0 ? Math.max(3, w.percentUsed) : 0}%`,
                                    }}
                                  />
                                </div>
                                <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 tabular-nums">
                                  <span>
                                    {Math.round(w.percentUsed)}% used
                                    {vals.right ? ` · ${vals.right}` : ""}
                                  </span>
                                  {resetStr && (
                                    <span className="inline-flex items-center gap-0.5 text-slate-400">
                                      <Clock className="w-2.5 h-2.5" />
                                      {resetStr}
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Note */}
                      {card.note && (
                        <div className="text-[10.5px] text-slate-400/90 leading-snug">
                          {card.note}
                        </div>
                      )}

                      {/* Always-visible 2x2 detailed local telemetry grid on L */}
                      <div className="pt-2 border-t border-white/[0.06] grid grid-cols-2 gap-1.5 text-[10px] font-mono tabular-nums">
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#0b0e15] border border-white/[0.05]">
                          <div className="text-[9px] text-slate-500 uppercase">Steps (24h / 7d)</div>
                          <div className="text-slate-200 mt-0.5">
                            {card.localUsage.messages24h} / {card.localUsage.messages7d}
                          </div>
                        </div>
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#0b0e15] border border-white/[0.05]">
                          <div className="text-[9px] text-slate-500 uppercase">Spend (24h / 7d)</div>
                          <div className="text-emerald-300 mt-0.5">
                            ${card.localUsage.cost24h.toFixed(3)} / ${card.localUsage.cost7d.toFixed(3)}
                          </div>
                        </div>
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#0b0e15] border border-white/[0.05]">
                          <div className="text-[9px] text-slate-500 uppercase">Fresh / Cached In</div>
                          <div className="text-slate-200 mt-0.5">
                            ↑{formatCompact(card.localUsage.freshInput7d)} ·{" "}
                            <span className="text-amber-300">
                              {formatCompact(card.localUsage.cachedRead7d)} (
                              {Math.round(card.localUsage.cacheHitPct)}%)
                            </span>
                          </div>
                        </div>
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#0b0e15] border border-white/[0.05]">
                          <div className="text-[9px] text-slate-500 uppercase">Output + Think</div>
                          <div className="text-slate-200 mt-0.5">
                            ↓{formatCompact(card.localUsage.output7d)}
                            {card.localUsage.reasoning7d > 0
                              ? ` (+${formatCompact(card.localUsage.reasoning7d)})`
                              : ""}
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* Bottom edge vertical drag-resize grip (double-click to reset auto height) */}
                <div
                  role="separator"
                  aria-orientation="horizontal"
                  title={
                    customHeight
                      ? `Height: ${customHeight}px · Drag to resize, double-click for auto`
                      : "Drag bottom edge to resize card height"
                  }
                  onPointerDown={(e) => handleStartHeightResize(e, card.providerId)}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    handleResetHeight(card.providerId);
                  }}
                  className="h-2 w-full flex items-center justify-center cursor-ns-resize rounded-b-2xl group/resize shrink-0"
                >
                  <span
                    className={`h-[2.5px] w-8 rounded-full transition-all ${
                      resizingId === card.providerId
                        ? "bg-cyan-400 w-12"
                        : customHeight
                          ? "bg-cyan-400/50 group-hover/resize:bg-cyan-400 group-hover/resize:w-12"
                          : "bg-white/[0.06] opacity-0 group-hover:opacity-100 group-hover/resize:bg-cyan-400/80 group-hover/resize:w-12"
                    }`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
