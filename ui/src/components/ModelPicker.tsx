import React, { useMemo, useState, useRef, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  ChevronRight,
  Search,
  Cpu,
  Cloud,
  Check,
  Settings2,
  Sparkles,
  RefreshCw,
  Lock,
  Star,
  Clock,
  X,
  Brain,
  Eye,
} from "lucide-react";
import { OcModel, OcProviderCatalog, SelectedModel } from "../lib/types";
import { getStudioApi } from "../lib/api";
import {
  CATALOG_FILTER_CHIPS,
  MAX_RECENT_MODELS,
  STORAGE_FAVORITE_MODELS,
  STORAGE_RECENT_MODELS,
  buildProviderGroups,
  buildReadyProviderPills,
  computeInitialExpandedProviders,
  formatCtx,
  getModelCapabilities,
  isLocalProvider,
  isProviderReady,
  loadStoredStringList,
  modelKey,
  recordRecentModel,
  removeRecentModel,
  resolveKeyedModels,
  saveStoredStringList,
  searchCatalogModels,
  shortProviderLabel,
  type ModelCapabilitiesSummary,
} from "../lib/modelPicker";

interface ModelPickerProps {
  catalog: OcProviderCatalog | null;
  selected: SelectedModel | null;
  onSelect: (model: SelectedModel) => void;
  onOpenProviders: () => void;
  onSyncLocal?: () => Promise<void>;
  onRefreshModels?: () => Promise<void> | void;
  compact?: boolean;
}

interface NavigableItem {
  rowId: string;
  providerId: string;
  modelId: string;
  connected: boolean;
  isLocal: boolean;
}

const DEFAULT_VISIBLE_PER_PROVIDER = 14;

export const ModelPicker: React.FC<ModelPickerProps> = ({
  catalog,
  selected,
  onSelect,
  onOpenProviders,
  onSyncLocal,
  onRefreshModels,
  compact = false,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"ready" | "catalog">("ready");
  const [readyFilter, setReadyFilter] = useState<string>("all");
  const [catalogChip, setCatalogChip] = useState<string>("all");
  const [syncing, setSyncing] = useState(false);
  const [refreshingCatalog, setRefreshingCatalog] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 52, left: 16 });
  const [favorites, setFavorites] = useState<string[]>(() =>
    loadStoredStringList(STORAGE_FAVORITE_MODELS)
  );
  const [recents, setRecents] = useState<string[]>(() =>
    loadStoredStringList(STORAGE_RECENT_MODELS)
  );
  const [expandedProviders, setExpandedProviders] = useState<Set<string>>(() => new Set());
  const [showAllByProvider, setShowAllByProvider] = useState<Set<string>>(() => new Set());
  const [showOtherSearchMatches, setShowOtherSearchMatches] = useState(false);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);

  const btnRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const favSet = useMemo(() => new Set(favorites), [favorites]);
  const recentSet = useMemo(() => new Set(recents), [recents]);
  const connectedSet = useMemo(() => new Set(catalog?.connected || []), [catalog]);

  // Seed recent history with the active model if history is empty
  useEffect(() => {
    if (!selected) return;
    setRecents((prev) => {
      if (prev.length > 0) return prev;
      const next = recordRecentModel(prev, selected, MAX_RECENT_MODELS);
      saveStoredStringList(STORAGE_RECENT_MODELS, next);
      return next;
    });
  }, [selected]);

  // Refresh recent list from localStorage when opening (so split panes stay in sync)
  // and kick off a catalog reload if the model list hasn't finished loading yet.
  useEffect(() => {
    if (!open) return;
    setRecents(loadStoredStringList(STORAGE_RECENT_MODELS));
    if ((!catalog || catalog.all.length === 0) && onRefreshModels) {
      setRefreshingCatalog(true);
      Promise.resolve(onRefreshModels())
        .catch(() => {})
        .finally(() => setRefreshingCatalog(false));
    }
  }, [open, catalog, onRefreshModels]);

  // Sync favorites from server (which mirrors across local <-> remote peer)
  useEffect(() => {
    let cancelled = false;
    getStudioApi("local")
      .getFavorites()
      .then((res) => {
        if (cancelled || !Array.isArray(res.models)) return;
        setFavorites((localPrev) => {
          if (res.models.length > 0) {
            saveStoredStringList(STORAGE_FAVORITE_MODELS, res.models);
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

  const toggleFavorite = useCallback((providerID: string, modelID: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const key = modelKey(providerID, modelID);
    setFavorites((prev) => {
      const next = prev.includes(key) ? prev.filter((x) => x !== key) : [key, ...prev];
      saveStoredStringList(STORAGE_FAVORITE_MODELS, next);
      void getStudioApi("local").saveFavorites(next).catch(() => {});
      return next;
    });
  }, []);

  const handleRemoveRecent = useCallback((key: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setRecents((prev) => {
      const next = removeRecentModel(prev, key);
      saveStoredStringList(STORAGE_RECENT_MODELS, next);
      return next;
    });
  }, []);

  const handleClearRecents = useCallback(() => {
    setRecents([]);
    saveStoredStringList(STORAGE_RECENT_MODELS, []);
  }, []);

  const commitSelection = useCallback(
    (providerId: string, modelId: string, connected: boolean, isLocal: boolean) => {
      if (!connected && !isLocal) {
        setOpen(false);
        onOpenProviders();
        return;
      }
      const nextSel: SelectedModel = { providerID: providerId, modelID: modelId };
      setRecents((prev) => {
        const next = recordRecentModel(prev, nextSel, MAX_RECENT_MODELS);
        saveStoredStringList(STORAGE_RECENT_MODELS, next);
        return next;
      });
      onSelect(nextSel);
      setOpen(false);
    },
    [onOpenProviders, onSelect]
  );

  const updateCoords = useCallback(() => {
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(480, window.innerWidth - 24);
    const left = Math.min(window.innerWidth - width - 12, Math.max(12, rect.left));
    const maxPanelHeight = 540;
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const top =
      spaceBelow >= 280 || rect.top < 300
        ? rect.bottom + 8
        : Math.max(12, rect.top - Math.min(maxPanelHeight, rect.top - 16));
    setCoords({ top, left });
  }, []);

  const activeLabel = useMemo(() => {
    if (!selected) return { provider: "Select Model", badge: "", model: "" };
    const prov = catalog?.all.find((p) => p.id === selected.providerID);
    const mod = prov?.models?.[selected.modelID];
    return {
      provider: prov?.name || selected.providerID,
      badge: shortProviderLabel(selected.providerID, prov?.name),
      model: mod?.name || selected.modelID,
    };
  }, [catalog, selected]);

  const readyPills = useMemo(
    () => buildReadyProviderPills(catalog, connectedSet),
    [catalog, connectedSet]
  );

  // Reset stale provider filter if that provider disappeared (e.g. switched machine or removed key)
  useEffect(() => {
    if (readyFilter !== "all" && !readyPills.some((p) => p.id === readyFilter)) {
      setReadyFilter("all");
    }
  }, [readyFilter, readyPills]);

  const readyProviderCount = useMemo(() => {
    if (!catalog) return 0;
    return catalog.all.filter(
      (p) =>
        isProviderReady(p, connectedSet) &&
        Object.keys(p.models || {}).length > 0
    ).length;
  }, [catalog, connectedSet]);

  const recentItems = useMemo(
    () => resolveKeyedModels(catalog, recents, connectedSet, { readyOnly: true }).slice(0, 6),
    [catalog, recents, connectedSet]
  );

  const favoriteItems = useMemo(
    () => resolveKeyedModels(catalog, favorites, connectedSet),
    [catalog, favorites, connectedSet]
  );

  const trimmedQuery = query.trim();
  const isSearching = trimmedQuery.length > 0;

  const searchResults = useMemo(
    () =>
      isSearching
        ? searchCatalogModels(catalog, trimmedQuery, connectedSet, favSet, recentSet)
        : { ready: [], other: [] },
    [catalog, trimmedQuery, isSearching, connectedSet, favSet, recentSet]
  );

  const activeFilter = tab === "ready" ? readyFilter : catalogChip;
  const groups = useMemo(
    () =>
      isSearching
        ? []
        : buildProviderGroups(catalog, connectedSet, favSet, recentSet, tab, activeFilter),
    [catalog, connectedSet, favSet, recentSet, tab, activeFilter, isSearching]
  );

  // Reset transient state & compute calm default accordions whenever picker opens or tab/filter switches
  useEffect(() => {
    if (!open) return;
    const hasQuick = tab === "ready" && readyFilter === "all" && (recentItems.length > 0 || favoriteItems.length > 0);
    setExpandedProviders(
      computeInitialExpandedProviders(groups, selected?.providerID, hasQuick)
    );
    setShowAllByProvider(new Set());
    setShowOtherSearchMatches(false);
    setActiveRowId(null);
  }, [open, tab, readyFilter, catalogChip]);

  // Keep scroll at top when filtering or searching
  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = 0;
    setActiveRowId(null);
  }, [tab, readyFilter, catalogChip, trimmedQuery]);

  // Build ordered navigable items list for Up/Down/Enter keyboard selection
  const showQuickZone = !isSearching && tab === "ready" && readyFilter === "all";

  const navigableItems = useMemo<NavigableItem[]>(() => {
    const items: NavigableItem[] = [];
    if (isSearching) {
      for (const item of searchResults.ready) {
        items.push({
          rowId: `sr-${item.key}`,
          providerId: item.providerId,
          modelId: item.model.id,
          connected: item.connected,
          isLocal: item.isLocal,
        });
      }
      if (showOtherSearchMatches || searchResults.ready.length === 0) {
        for (const item of searchResults.other) {
          items.push({
            rowId: `so-${item.key}`,
            providerId: item.providerId,
            modelId: item.model.id,
            connected: item.connected,
            isLocal: item.isLocal,
          });
        }
      }
      return items;
    }

    if (showQuickZone) {
      for (const item of recentItems) {
        items.push({
          rowId: `rec-${item.key}`,
          providerId: item.providerId,
          modelId: item.model.id,
          connected: item.connected,
          isLocal: item.isLocal,
        });
      }
      for (const item of favoriteItems) {
        items.push({
          rowId: `fav-${item.key}`,
          providerId: item.providerId,
          modelId: item.model.id,
          connected: item.connected,
          isLocal: item.isLocal,
        });
      }
    }

    for (const g of groups) {
      if (!expandedProviders.has(g.provider.id)) continue;
      const limit = showAllByProvider.has(g.provider.id)
        ? g.models.length
        : DEFAULT_VISIBLE_PER_PROVIDER;
      for (const m of g.models.slice(0, limit)) {
        items.push({
          rowId: `grp-${modelKey(g.provider.id, m.id)}`,
          providerId: g.provider.id,
          modelId: m.id,
          connected: g.connected,
          isLocal: g.isLocal,
        });
      }
    }
    return items;
  }, [
    isSearching,
    searchResults,
    showOtherSearchMatches,
    showQuickZone,
    recentItems,
    favoriteItems,
    groups,
    expandedProviders,
    showAllByProvider,
  ]);

  // Open/close, outside click, resize, and keyboard navigation
  useEffect(() => {
    if (!open) return;
    updateCoords();
    const onResize = () => updateCoords();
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
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (query.trim()) {
          setQuery("");
          searchInputRef.current?.focus();
        } else {
          setOpen(false);
        }
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        if (navigableItems.length === 0) return;
        e.preventDefault();
        const curIdx = activeRowId
          ? navigableItems.findIndex((x) => x.rowId === activeRowId)
          : -1;
        const nextIdx =
          e.key === "ArrowDown"
            ? curIdx < navigableItems.length - 1
              ? curIdx + 1
              : 0
            : curIdx > 0
              ? curIdx - 1
              : navigableItems.length - 1;
        const nextItem = navigableItems[nextIdx];
        if (nextItem) {
          setActiveRowId(nextItem.rowId);
          const el = listRef.current?.querySelector(`[data-row-id="${CSS.escape(nextItem.rowId)}"]`);
          el?.scrollIntoView({ block: "nearest" });
        }
        return;
      }
      if (e.key === "Enter" && navigableItems.length > 0) {
        const chosen =
          (activeRowId && navigableItems.find((x) => x.rowId === activeRowId)) ||
          (isSearching ? navigableItems[0] : null);
        if (chosen) {
          e.preventDefault();
          commitSelection(chosen.providerId, chosen.modelId, chosen.connected, chosen.isLocal);
        }
      }
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [open, updateCoords, query, navigableItems, activeRowId, isSearching, commitSelection]);

  const toggleGroupExpanded = (providerId: string) => {
    setExpandedProviders((prev) => {
      const next = new Set(prev);
      if (next.has(providerId)) next.delete(providerId);
      else next.add(providerId);
      return next;
    });
  };

  const renderModelRow = (opts: {
    rowId: string;
    providerId: string;
    providerBadge?: string;
    model: OcModel;
    connected: boolean;
    isLocal: boolean;
    caps?: ModelCapabilitiesSummary;
    removableRecentKey?: string;
  }) => {
    const {
      rowId,
      providerId,
      providerBadge,
      model,
      connected,
      isLocal,
      removableRecentKey,
    } = opts;
    const caps = opts.caps ?? getModelCapabilities(model);
    const isSel = selected?.providerID === providerId && selected?.modelID === model.id;
    const isFav = favSet.has(modelKey(providerId, model.id));
    const isHighlighted = activeRowId === rowId;
    const displayName = model.name || model.id;
    const showMonoId = displayName.toLowerCase() !== model.id.toLowerCase();

    return (
      <div
        key={rowId}
        data-row-id={rowId}
        onMouseEnter={() => setActiveRowId(rowId)}
        onClick={() => commitSelection(providerId, model.id, connected, isLocal)}
        className={`group w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl text-left transition-colors cursor-pointer ${
          isSel
            ? "bg-[#5b8cff]/20 text-white ring-1 ring-[#5b8cff]/35"
            : isHighlighted
              ? "bg-white/[0.06] text-white"
              : "hover:bg-white/[0.045] text-slate-200"
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            {!connected && !isLocal && <Lock className="w-3 h-3 text-slate-500 shrink-0" />}
            <span className="text-[12.5px] font-medium truncate">{displayName}</span>
            {providerBadge && (
              <span
                className={`shrink-0 px-1.5 py-[1px] rounded-md text-[10px] font-medium border ${
                  isLocal
                    ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-300"
                    : providerId === "opencode-go"
                      ? "bg-cyan-500/10 border-cyan-400/25 text-cyan-200"
                      : "bg-white/[0.04] border-white/[0.08] text-slate-400"
                }`}
              >
                {providerBadge}
              </span>
            )}
          </div>
          {showMonoId && (
            <div className="font-mono text-[10px] text-slate-500 truncate leading-tight mt-0.5">
              {model.id}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {caps.free && (
            <span className="px-1.5 py-[1px] rounded text-[9.5px] font-medium bg-emerald-500/15 text-emerald-300">
              Free
            </span>
          )}
          {caps.reasoning && (
            <span title="Supports reasoning / thinking" className="text-violet-300/80">
              <Brain className="w-3 h-3" />
            </span>
          )}
          {caps.vision && (
            <span title="Supports image / vision input" className="text-sky-300/80">
              <Eye className="w-3 h-3" />
            </span>
          )}
          {model.limit?.context && (
            <span className="font-mono text-[10.5px] text-slate-500 tabular-nums min-w-[30px] text-right">
              {formatCtx(model.limit.context)}
            </span>
          )}
          {removableRecentKey && (
            <button
              type="button"
              title="Remove from Recent"
              onClick={(e) => handleRemoveRecent(removableRecentKey, e)}
              className="p-0.5 rounded-md text-slate-600 opacity-0 group-hover:opacity-100 hover:text-slate-300 hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
          <button
            type="button"
            title={isFav ? "Unpin model" : "Pin model to top"}
            onClick={(e) => toggleFavorite(providerId, model.id, e)}
            className={`p-1 rounded-md transition-colors cursor-pointer ${
              isFav
                ? "text-amber-400 hover:text-amber-300"
                : "text-slate-600 opacity-0 group-hover:opacity-100 hover:text-amber-300"
            }`}
          >
            <Star className={`w-3.5 h-3.5 ${isFav ? "fill-amber-400" : ""}`} />
          </button>
          <span className="w-3.5 flex items-center justify-center">
            {isSel && <Check className="w-3.5 h-3.5 text-[#7aa2ff]" />}
          </span>
        </div>
      </div>
    );
  };

  const popover = open
    ? createPortal(
        <div
          ref={panelRef}
          style={{ top: coords.top, left: coords.left }}
          className="fixed w-[480px] max-w-[calc(100vw-24px)] rounded-2xl border border-[#2a3246] bg-[#10141c] shadow-2xl shadow-black/85 z-[9999] overflow-hidden app-no-drag flex flex-col"
        >
          {/* Top bar: Search + Mode Switch + Provider Pills */}
          <div className="p-2.5 border-b border-[#1d2332] space-y-2 bg-[#121620]">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={searchInputRef}
                  type="text"
                  autoFocus
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search model, provider, or trait (go flash, mimo, thinking...)"
                  className="w-full pl-8 pr-7 py-1.5 text-[12.5px] rounded-xl bg-[#0a0d13] border border-[#232b3d] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#5b8cff]"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      searchInputRef.current?.focus();
                    }}
                    title="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-500 hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-0.5 bg-[#0a0d13] p-0.5 rounded-xl border border-[#1f2636] shrink-0 text-[11px]">
                <button
                  type="button"
                  onClick={() => {
                    setTab("ready");
                    setQuery("");
                  }}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors font-medium ${
                    tab === "ready" && !isSearching
                      ? "bg-[#222d44] text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  My Models ({readyProviderCount})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab("catalog");
                    setQuery("");
                  }}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors font-medium ${
                    tab === "catalog" && !isSearching
                      ? "bg-[#222d44] text-white"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  All ({catalog?.all.length || 0})
                </button>
              </div>
            </div>

            {/* Dynamic Provider Filter Strip (only connected providers in My Models) */}
            {!isSearching && tab === "ready" && readyPills.length > 1 && (
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  onClick={() => setReadyFilter("all")}
                  className={`shrink-0 px-2 py-0.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                    readyFilter === "all"
                      ? "bg-[#5b8cff]/20 border-[#5b8cff]/50 text-[#a9c5ff]"
                      : "bg-[#0b0e15] border-[#1f2636] text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Overview
                </button>
                {readyPills.map((pill) => (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => setReadyFilter(pill.id)}
                    className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium border transition-colors cursor-pointer ${
                      readyFilter === pill.id
                        ? "bg-[#5b8cff]/20 border-[#5b8cff]/50 text-[#a9c5ff]"
                        : "bg-[#0b0e15] border-[#1f2636] text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {pill.isLocal && <Cpu className="w-2.5 h-2.5 text-emerald-400" />}
                    <span>{pill.label}</span>
                    <span className="font-mono text-[9.5px] opacity-60">{pill.count}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Cloud Catalog Quick Chips */}
            {!isSearching && tab === "catalog" && (
              <div className="flex items-center gap-1 flex-wrap pt-0.5">
                {CATALOG_FILTER_CHIPS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCatalogChip(c.id)}
                    className={`px-2 py-0.5 rounded-lg text-[10.5px] font-medium border transition-colors cursor-pointer ${
                      catalogChip === c.id
                        ? "bg-[#5b8cff]/20 border-[#5b8cff]/50 text-[#a9c5ff]"
                        : "bg-[#0b0e15] border-[#1f2636] text-slate-400 hover:text-slate-200"
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Scrollable Body */}
          <div ref={listRef} className="max-h-[430px] overflow-y-auto p-2 space-y-2.5">
            {isSearching ? (
              <>
                {searchResults.ready.length > 0 && (
                  <div className="space-y-0.5">
                    <div className="px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                      Ready to use ({searchResults.ready.length})
                    </div>
                    {searchResults.ready.map((item) =>
                      renderModelRow({
                        rowId: `sr-${item.key}`,
                        providerId: item.providerId,
                        providerBadge: item.providerBadge,
                        model: item.model,
                        connected: item.connected,
                        isLocal: item.isLocal,
                        caps: item.caps,
                      })
                    )}
                  </div>
                )}

                {searchResults.other.length > 0 && (
                  <div className={searchResults.ready.length > 0 ? "pt-1.5 border-t border-[#1d2433]" : ""}>
                    {searchResults.ready.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setShowOtherSearchMatches((v) => !v)}
                        className="w-full flex items-center justify-between px-2 py-1 rounded-lg text-[11px] font-medium text-slate-400 hover:text-slate-200 hover:bg-white/[0.03] cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5">
                          {showOtherSearchMatches ? (
                            <ChevronDown className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5" />
                          )}
                          Other providers — requires API key ({searchResults.other.length})
                        </span>
                      </button>
                    ) : (
                      <div className="px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-amber-300/80">
                        Not connected yet ({searchResults.other.length})
                      </div>
                    )}
                    {(showOtherSearchMatches || searchResults.ready.length === 0) && (
                      <div className="mt-0.5 space-y-0.5">
                        {searchResults.other.map((item) =>
                          renderModelRow({
                            rowId: `so-${item.key}`,
                            providerId: item.providerId,
                            providerBadge: item.providerBadge,
                            model: item.model,
                            connected: item.connected,
                            isLocal: item.isLocal,
                            caps: item.caps,
                          })
                        )}
                      </div>
                    )}
                  </div>
                )}

                {searchResults.ready.length === 0 && searchResults.other.length === 0 && (
                  <div className="py-10 text-center text-[12.5px] text-slate-500">
                    No models match <span className="font-mono text-slate-300">“{trimmedQuery}”</span>
                  </div>
                )}
              </>
            ) : (
              <>
                {/* Quick-Access Zone: Recent + Pinned */}
                {showQuickZone && recentItems.length > 0 && (
                  <div className="pb-2 border-b border-[#1c2231]">
                    <div className="flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-cyan-300/85">
                      <span className="flex items-center gap-1.5">
                        <Clock className="w-3 h-3 text-cyan-400" />
                        Recent
                      </span>
                      <button
                        type="button"
                        onClick={handleClearRecents}
                        className="text-[10px] font-normal normal-case tracking-normal text-slate-500 hover:text-slate-300 cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                    <div className="mt-0.5 space-y-0.5">
                      {recentItems.map((item) =>
                        renderModelRow({
                          rowId: `rec-${item.key}`,
                          providerId: item.providerId,
                          providerBadge: item.providerBadge,
                          model: item.model,
                          connected: item.connected,
                          isLocal: item.isLocal,
                          caps: item.caps,
                          removableRecentKey: item.key,
                        })
                      )}
                    </div>
                  </div>
                )}

                {showQuickZone && favoriteItems.length > 0 && (
                  <div className="pb-2 border-b border-[#1c2231]">
                    <div className="flex items-center justify-between px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-amber-400/90">
                      <span className="flex items-center gap-1.5">
                        <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                        Pinned ({favoriteItems.length})
                      </span>
                    </div>
                    <div className="mt-0.5 space-y-0.5">
                      {favoriteItems.map((item) =>
                        renderModelRow({
                          rowId: `fav-${item.key}`,
                          providerId: item.providerId,
                          providerBadge: item.providerBadge,
                          model: item.model,
                          connected: item.connected,
                          isLocal: item.isLocal,
                          caps: item.caps,
                        })
                      )}
                    </div>
                  </div>
                )}

                {/* Collapsible Provider Accordions */}
                {groups.length === 0 ? (
                  <div className="py-8 text-center space-y-2.5 text-[12.5px] text-slate-500">
                    {!catalog || catalog.all.length === 0 ? (
                      <>
                        <div>
                          {refreshingCatalog
                            ? "Loading model catalog from OpenCode engine…"
                            : "Model catalog is still loading."}
                        </div>
                        <div className="flex items-center justify-center gap-3">
                          {onRefreshModels && (
                            <button
                              type="button"
                              disabled={refreshingCatalog}
                              onClick={() => {
                                setRefreshingCatalog(true);
                                Promise.resolve(onRefreshModels())
                                  .catch(() => {})
                                  .finally(() => setRefreshingCatalog(false));
                              }}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#1a2234] hover:bg-[#232e46] text-[#9bb8ff] text-[12px] cursor-pointer disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`w-3 h-3 ${refreshingCatalog ? "animate-spin" : ""}`}
                              />
                              Retry
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setOpen(false);
                              onOpenProviders();
                            }}
                            className="text-[#7aa2ff] hover:underline text-[12px] cursor-pointer"
                          >
                            Open Providers →
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <div>No models available in this view.</div>
                        <div className="flex items-center justify-center gap-3">
                          {tab === "ready" && (
                            <button
                              type="button"
                              onClick={() => {
                                setTab("catalog");
                                setCatalogChip("all");
                              }}
                              className="px-2.5 py-1 rounded-lg bg-[#1a2234] hover:bg-[#232e46] text-[#9bb8ff] text-[12px] cursor-pointer"
                            >
                              Browse All ({catalog.all.length})
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setOpen(false);
                              onOpenProviders();
                            }}
                            className="text-[#7aa2ff] hover:underline text-[12px] cursor-pointer"
                          >
                            Connect a provider in Settings →
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1">
                    {showQuickZone && (recentItems.length > 0 || favoriteItems.length > 0) && (
                      <div className="px-2 pt-0.5 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                        Browse by provider
                      </div>
                    )}
                    {groups.map((group) => {
                      const isExpanded = expandedProviders.has(group.provider.id);
                      const hasSelectedInside = selected?.providerID === group.provider.id;
                      const showAll = showAllByProvider.has(group.provider.id);
                      const visibleModels = showAll
                        ? group.models
                        : group.models.slice(0, DEFAULT_VISIBLE_PER_PROVIDER);
                      const hiddenCount = group.totalModels - visibleModels.length;

                      return (
                        <div
                          key={group.provider.id}
                          className="rounded-xl border border-transparent hover:border-[#1e2536]/80"
                        >
                          <div className="flex items-center justify-between px-2 py-1.5 rounded-xl hover:bg-white/[0.03]">
                            <button
                              type="button"
                              onClick={() => toggleGroupExpanded(group.provider.id)}
                              className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
                            >
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              )}
                              {group.isLocal ? (
                                <Cpu className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              ) : (
                                <Cloud className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              )}
                              <span className="text-[11.5px] font-semibold text-slate-200 truncate">
                                {group.provider.name}
                              </span>
                              <span className="font-mono text-[10px] text-slate-500 shrink-0">
                                {group.totalModels}
                              </span>
                              {hasSelectedInside && !isExpanded && (
                                <span
                                  title="Current model is in this provider"
                                  className="w-1.5 h-1.5 rounded-full bg-[#7aa2ff] shrink-0"
                                />
                              )}
                            </button>
                            {!group.connected && !group.isLocal && (
                              <button
                                type="button"
                                onClick={() => {
                                  setOpen(false);
                                  onOpenProviders();
                                }}
                                className="text-[10px] px-1.5 py-0.5 rounded-md bg-amber-500/15 text-amber-300 hover:bg-amber-500/25 cursor-pointer shrink-0"
                              >
                                Connect →
                              </button>
                            )}
                          </div>

                          {isExpanded && (
                            <div className="pl-2 pr-0.5 pb-1 space-y-0.5">
                              {visibleModels.map((m) =>
                                renderModelRow({
                                  rowId: `grp-${modelKey(group.provider.id, m.id)}`,
                                  providerId: group.provider.id,
                                  model: m,
                                  connected: group.connected,
                                  isLocal: group.isLocal,
                                })
                              )}
                              {hiddenCount > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShowAllByProvider((prev) => new Set([...prev, group.provider.id]))
                                  }
                                  className="w-full py-1 text-center text-[11px] text-[#7aa2ff] hover:text-[#a6c2ff] hover:bg-white/[0.03] rounded-lg cursor-pointer"
                                >
                                  Show all {group.totalModels} models (+{hiddenCount} more)
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Footer: Keyboard Hints + Quick Actions */}
          <div className="px-3 py-1.5 border-t border-[#1d2332] bg-[#0d1018] flex items-center justify-between text-[10.5px] text-slate-500">
            <span className="hidden sm:inline">
              <kbd className="font-mono text-slate-400">↑↓</kbd> navigate ·{" "}
              <kbd className="font-mono text-slate-400">↵</kbd> select ·{" "}
              <kbd className="font-mono text-slate-400">Esc</kbd> close
            </span>
            <div className="flex items-center gap-3 ml-auto">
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
              · {activeLabel.badge}
            </span>
          )}
        </div>
        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </button>

      {popover}
    </div>
  );
};
