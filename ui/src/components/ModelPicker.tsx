import React, { useMemo, useState, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  Search,
  Cpu,
  Cloud,
  Check,
  Settings2,
  Sparkles,
  RefreshCw,
  Lock,
  Star,
} from "lucide-react";
import { OcModel, OcProviderCatalog, SelectedModel } from "../lib/types";
import { getStudioApi } from "../lib/api";

const STORAGE_FAVORITE_MODELS = "ocs.favoriteModels";

const LOCAL_PROVIDER_IDS = new Set(["lmstudio", "local-vulkan"]);
const isLocalProvider = (id: string): boolean => LOCAL_PROVIDER_IDS.has(id);

const FEATURED_PROVIDER_ORDER = [
  "lmstudio",
  "local-vulkan",
  "opencode",
  "nano-gpt",
  "venice",
  "openai",
  "anthropic",
  "google",
  "deepseek",
  "openrouter",
  "groq",
  "xai",
];

const QUICK_FILTER_CHIPS: Array<{ id: string; label: string }> = [
  { id: "all", label: "Top" },
  { id: "local", label: "Local" },
  { id: "opencode", label: "Free" },
  { id: "nano-gpt", label: "NanoGPT" },
  { id: "venice", label: "Venice" },
  { id: "openai", label: "OpenAI" },
  { id: "anthropic", label: "Claude" },
  { id: "google", label: "Gemini" },
  { id: "deepseek", label: "DeepSeek" },
  { id: "openrouter", label: "OpenRouter" },
  { id: "groq", label: "Groq" },
  { id: "xai", label: "xAI" },
];

function modelKey(providerID: string, modelID: string): string {
  return `${providerID}/${modelID}`;
}

function formatCtx(limit?: number): string {
  if (!limit) return "";
  if (limit >= 1_000_000) return `${(limit / 1_000_000).toFixed(1)}M`;
  return `${Math.round(limit / 1000)}K`;
}

interface ModelPickerProps {
  catalog: OcProviderCatalog | null;
  selected: SelectedModel | null;
  onSelect: (model: SelectedModel) => void;
  onOpenProviders: () => void;
  onSyncLocal?: () => Promise<void>;
  compact?: boolean;
}

export const ModelPicker: React.FC<ModelPickerProps> = ({
  catalog,
  selected,
  onSelect,
  onOpenProviders,
  onSyncLocal,
  compact = false,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"ready" | "catalog">("ready");
  const [providerChip, setProviderChip] = useState<string>("all");
  const [syncing, setSyncing] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 52, left: 16 });
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_FAVORITE_MODELS);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });

  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const favSet = useMemo(() => new Set(favorites), [favorites]);

  // Sync favorites from server (which mirrors across devices)
  useEffect(() => {
    let cancelled = false;
    getStudioApi("local")
      .getFavorites()
      .then((res) => {
        if (cancelled || !Array.isArray(res.models)) return;
        setFavorites((localPrev) => {
          // If server has favorites, prefer server; if server is empty but local has items, push local up
          if (res.models.length > 0) {
            try {
              localStorage.setItem(STORAGE_FAVORITE_MODELS, JSON.stringify(res.models));
            } catch {
              // ignore
            }
            return res.models;
          }
          if (localPrev.length > 0) {
            void getStudioApi("local").saveFavorites(localPrev).catch(() => {});
          }
          return localPrev;
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);

  const toggleFavorite = (providerID: string, modelID: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const key = modelKey(providerID, modelID);
    setFavorites((prev) => {
      const next = prev.includes(key) ? prev.filter((x) => x !== key) : [key, ...prev];
      try {
        localStorage.setItem(STORAGE_FAVORITE_MODELS, JSON.stringify(next));
      } catch {
        // ignore storage quota
      }
      void getStudioApi("local").saveFavorites(next).catch(() => {});
      return next;
    });
  };

  const updateCoords = () => {
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(420, window.innerWidth - 24);
    const left = Math.min(window.innerWidth - width - 12, Math.max(12, rect.left));
    setCoords({ top: rect.bottom + 8, left });
  };

  useEffect(() => {
    if (!open) return;
    updateCoords();
    const onResize = () => updateCoords();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        panelRef.current &&
        !panelRef.current.contains(target) &&
        btnRef.current &&
        !btnRef.current.contains(target)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [open]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
  }, [tab, providerChip, query]);

  const connectedSet = useMemo(() => new Set(catalog?.connected || []), [catalog]);

  const activeLabel = useMemo(() => {
    if (!selected) return { provider: "Select Model", model: "" };
    const prov = catalog?.all.find((p) => p.id === selected.providerID);
    const mod = prov?.models?.[selected.modelID];
    return {
      provider: prov?.name || selected.providerID,
      model: mod?.name || selected.modelID,
    };
  }, [catalog, selected]);

  const readyCount = useMemo(() => {
    if (!catalog) return 0;
    return catalog.all.filter(
      (p) =>
        (connectedSet.has(p.id) || isLocalProvider(p.id)) &&
        Object.keys(p.models || {}).length > 0
    ).length;
  }, [catalog, connectedSet]);

  // Resolve pinned favorite models across the full catalog
  const favoriteItems = useMemo(() => {
    if (!catalog || favorites.length === 0) return [];
    const q = query.trim().toLowerCase();
    const resolved: Array<{
      providerId: string;
      providerName: string;
      connected: boolean;
      isLocal: boolean;
      model: OcModel;
    }> = [];
    for (const key of favorites) {
      const slash = key.indexOf("/");
      if (slash === -1) continue;
      const pid = key.slice(0, slash);
      const mid = key.slice(slash + 1);
      const prov = catalog.all.find((p) => p.id === pid);
      const mod = prov?.models?.[mid];
      if (!prov || !mod) continue;
      if (
        q &&
        !mod.id.toLowerCase().includes(q) &&
        !(mod.name || "").toLowerCase().includes(q) &&
        !prov.name.toLowerCase().includes(q)
      ) {
        continue;
      }
      resolved.push({
        providerId: prov.id,
        providerName: prov.name,
        connected: connectedSet.has(prov.id),
        isLocal: isLocalProvider(prov.id),
        model: mod,
      });
    }
    return resolved;
  }, [catalog, favorites, connectedSet, query]);

  const grouped = useMemo(() => {
    if (!catalog) return [];
    const q = query.trim().toLowerCase();

    const list = catalog.all
      .filter((p) => {
        if (Object.keys(p.models || {}).length === 0) return false;
        const isConn = connectedSet.has(p.id) || isLocalProvider(p.id);

        if (q) return true;
        if (tab === "ready") return isConn;
        if (providerChip !== "all") return providerChip === "local" ? isLocalProvider(p.id) : p.id === providerChip;
        return FEATURED_PROVIDER_ORDER.includes(p.id) && p.id !== "lmstudio";
      })
      .map((p) => {
        const models = Object.values(p.models || {}).filter((m: OcModel) => {
          if (!q) return true;
          return (
            m.id.toLowerCase().includes(q) ||
            (m.name || "").toLowerCase().includes(q) ||
            p.id.toLowerCase().includes(q) ||
            p.name.toLowerCase().includes(q)
          );
        });
        // Sort starred models within each provider to the top
        models.sort((a, b) => {
          const af = favSet.has(modelKey(p.id, a.id)) ? 0 : 1;
          const bf = favSet.has(modelKey(p.id, b.id)) ? 0 : 1;
          return af - bf;
        });
        const maxPerProvider = q ? 20 : providerChip !== "all" ? 40 : tab === "ready" ? 20 : 6;
        return {
          provider: p,
          connected: connectedSet.has(p.id),
          isLocal: isLocalProvider(p.id),
          totalModels: models.length,
          models: models.slice(0, maxPerProvider),
        };
      })
      .filter((g) => g.models.length > 0);

    list.sort((a, b) => {
      if (tab === "ready" && a.isLocal !== b.isLocal) return a.isLocal ? -1 : 1;
      const ai = FEATURED_PROVIDER_ORDER.indexOf(a.provider.id);
      const bi = FEATURED_PROVIDER_ORDER.indexOf(b.provider.id);
      if (ai !== -1 || bi !== -1) {
        return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
      }
      if (a.connected !== b.connected) return a.connected ? -1 : 1;
      return a.provider.name.localeCompare(b.provider.name);
    });

    return list;
  }, [catalog, connectedSet, query, tab, providerChip, favSet]);

  const renderModelRow = (
    providerId: string,
    m: OcModel,
    connected: boolean,
    isLocal: boolean,
    subtitleOverride?: string
  ) => {
    const isSel = selected?.providerID === providerId && selected?.modelID === m.id;
    const isFav = favSet.has(modelKey(providerId, m.id));
    return (
      <div
        key={`${subtitleOverride ? "fav-" : ""}${providerId}/${m.id}`}
        onClick={() => {
          if (!connected && !isLocal) {
            setOpen(false);
            onOpenProviders();
            return;
          }
          onSelect({ providerID: providerId, modelID: m.id });
          setOpen(false);
        }}
        className={`group w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-left transition-colors cursor-pointer ${
          isSel ? "bg-[#5b8cff]/18 text-white" : "hover:bg-white/[0.045] text-slate-200"
        }`}
      >
        <div className="min-w-0 pr-2 flex-1">
          <div className="text-[12.5px] font-medium truncate flex items-center gap-1.5">
            {!connected && !isLocal && <Lock className="w-3 h-3 text-slate-500 shrink-0" />}
            <span className="truncate">{m.name || m.id}</span>
          </div>
          <div className="font-mono text-[10.5px] text-slate-500 truncate">
            {subtitleOverride || m.id}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {m.limit?.context && (
            <span className="font-mono text-[10.5px] text-slate-500">
              {formatCtx(m.limit.context)}
            </span>
          )}
          <button
            type="button"
            title={isFav ? "Remove from Favorites" : "Add to Favorites"}
            onClick={(e) => toggleFavorite(providerId, m.id, e)}
            className={`p-1 rounded-md transition-colors cursor-pointer ${
              isFav
                ? "text-amber-400 hover:text-amber-300"
                : "text-slate-600 opacity-0 group-hover:opacity-100 hover:text-amber-300"
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${isFav ? "fill-amber-400" : ""}`} />
          </button>
          {isSel && <Check className="w-3.5 h-3.5 text-[#7aa2ff]" />}
        </div>
      </div>
    );
  };

  const popover = open
    ? createPortal(
        <div
          ref={panelRef}
          style={{ top: coords.top, left: coords.left }}
          className="fixed w-[420px] max-w-[calc(100vw-24px)] rounded-2xl border border-[#2a3142] bg-[#12151d] shadow-2xl shadow-black/80 z-[9999] overflow-hidden app-no-drag"
        >
          {/* Search + Tabs */}
          <div className="p-2.5 border-b border-[#202634] space-y-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search all 325 providers & models (venice, claude, gpt, qwen...)"
                className="w-full pl-8 pr-3 py-1.5 text-[12.5px] rounded-xl bg-[#0c0e14] border border-[#232938] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#5b8cff]"
              />
            </div>

            <div className="flex items-center justify-between text-[11px] gap-2">
              <div className="flex items-center gap-1 bg-[#0c0e14] p-0.5 rounded-lg border border-[#1f2431]">
                <button
                  type="button"
                  onClick={() => {
                    setTab("ready");
                    setQuery("");
                  }}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors font-medium ${
                    tab === "ready" && !query
                      ? "bg-[#222b3f] text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Ready ({readyCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab("catalog");
                    setQuery("");
                  }}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors font-medium ${
                    tab === "catalog" && !query
                      ? "bg-[#222b3f] text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Cloud Catalog ({catalog?.all.length || 0})
                </button>
              </div>

              <div className="flex items-center gap-2">
                {onSyncLocal && (
                  <button
                    type="button"
                    disabled={syncing}
                    onClick={async () => {
                      setSyncing(true);
                      try {
                        await onSyncLocal();
                      } finally {
                        setSyncing(false);
                      }
                    }}
                    title="Sync currently loaded LM Studio models"
                    className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3 h-3 ${syncing ? "animate-spin" : ""}`} />
                    Sync Local
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenProviders();
                  }}
                  className="inline-flex items-center gap-1 text-[#7aa2ff] hover:text-[#9cb9ff] cursor-pointer"
                >
                  <Settings2 className="w-3 h-3" />
                  Providers
                </button>
              </div>
            </div>

            {tab === "catalog" && !query && (
              <div className="flex items-center gap-1 flex-wrap pt-0.5">
                {QUICK_FILTER_CHIPS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setProviderChip(c.id)}
                    className={`px-2 py-0.5 rounded-lg text-[10.5px] font-medium border transition-colors cursor-pointer ${
                      providerChip === c.id
                        ? "bg-[#5b8cff]/20 border-[#5b8cff]/50 text-[#a5c2ff]"
                        : "bg-[#0d1017] border-[#1f2533] text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Models list */}
          <div ref={listRef} className="max-h-[420px] overflow-y-auto p-1.5 space-y-2.5">
            {/* Pinned Favorites section at the very top */}
            {favoriteItems.length > 0 && (
              <div className="pb-1.5 border-b border-[#1e2433]">
                <div className="flex items-center justify-between px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-amber-400/90">
                  <span className="flex items-center gap-1.5">
                    <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                    Favorites ({favoriteItems.length})
                  </span>
                </div>
                <div className="space-y-0.5">
                  {favoriteItems.map((item) =>
                    renderModelRow(
                      item.providerId,
                      item.model,
                      item.connected,
                      item.isLocal,
                      `${item.providerName} · ${item.model.id}`
                    )
                  )}
                </div>
              </div>
            )}

            {grouped.length === 0 ? (
              <div className="py-8 text-center space-y-2 text-[12.5px] text-slate-500">
                <div>No matching models found.</div>
                {tab === "ready" && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenProviders();
                    }}
                    className="text-[#7aa2ff] hover:underline text-[12px] cursor-pointer"
                  >
                    Connect Venice, OpenAI, Claude, or Gemini in Providers →
                  </button>
                )}
              </div>
            ) : (
              grouped.map((group) => (
                <div key={group.provider.id}>
                  <div className="flex items-center justify-between px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    <span className="flex items-center gap-1.5">
                      {group.isLocal ? (
                        <Cpu className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Cloud className="w-3 h-3 text-slate-400" />
                      )}
                      {group.provider.name}
                      {group.totalModels > group.models.length && (
                        <span className="text-[10px] font-mono text-slate-600">
                          ({group.models.length}/{group.totalModels})
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!group.connected) {
                          setOpen(false);
                          onOpenProviders();
                        }
                      }}
                      className={`text-[10px] px-1.5 py-0.2 rounded-md ${
                        group.connected
                          ? "bg-emerald-500/15 text-emerald-400"
                          : "bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 cursor-pointer"
                      }`}
                    >
                      {group.connected ? "Connected" : "Connect Key →"}
                    </button>
                  </div>
                  <div className="space-y-0.5">
                    {group.models.map((m) =>
                      renderModelRow(group.provider.id, m, group.connected, group.isLocal)
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>,
        document.body
      )
    : null;

  return (
    <div
      className={`relative app-no-drag max-w-full ${
        compact ? "min-w-[96px] shrink" : "min-w-[116px] shrink"
      }`}
    >
      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        title={activeLabel.model ? `${activeLabel.model} · ${activeLabel.provider}` : activeLabel.provider}
        className={`flex items-center w-full min-w-0 overflow-hidden rounded-xl bg-[#141821] hover:bg-[#1a1f2b] border border-[#242a38] hover:border-[#343d52] transition-colors cursor-pointer ${
          compact
            ? "gap-1.5 px-2 py-1"
            : "gap-1.5 px-2.5 py-1.5 max-w-[230px] @[1180px]:max-w-[260px]"
        }`}
      >
        {isLocalProvider(selected?.providerID ?? "") ? (
          <Cpu className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        ) : (
          <Sparkles className="w-3.5 h-3.5 text-[#7aa2ff] shrink-0" />
        )}
        <div className="flex items-center gap-1 min-w-0 flex-1 overflow-hidden">
          <span
            className={`font-medium text-slate-100 truncate ${
              compact ? "text-[12px]" : "text-[12.5px]"
            }`}
          >
            {activeLabel.model || activeLabel.provider}
          </span>
          {activeLabel.model && (
            <span
              className={`text-[11px] text-slate-500 truncate shrink-0 ${
                compact ? "hidden @[520px]:inline" : "hidden @[1120px]:inline"
              }`}
            >
              · {activeLabel.provider.split(" ")[0]}
            </span>
          )}
        </div>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </button>

      {popover}
    </div>
  );
};
