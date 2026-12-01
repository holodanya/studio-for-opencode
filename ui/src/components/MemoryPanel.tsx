import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Brain,
  Search,
  Plus,
  RefreshCw,
  Trash2,
  Copy,
  Check,
  Tag,
  AlertTriangle,
  X,
} from "lucide-react";
import { getStudioApi } from "../lib/api";
import {
  MachineTarget,
  MemoryHealthSummary,
  MemoryItem,
} from "../lib/types";

interface MemoryPanelProps {
  machine: MachineTarget;
  onInsertMemory?: (text: string) => void;
}

function formatDateShort(iso?: string): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso.slice(0, 10);
  return new Date(ts).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "2-digit",
  });
}

export const MemoryPanel: React.FC<MemoryPanelProps> = ({ machine, onInsertMemory }) => {
  const [health, setHealth] = useState<MemoryHealthSummary | null>(null);
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string>("");
  const [query, setQuery] = useState("");
  const [searchMode, setSearchMode] = useState<"semantic" | "exact">("semantic");
  const [isSearchActive, setIsSearchActive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Add form
  const [adding, setAdding] = useState(false);
  const [newContent, setNewContent] = useState("");
  const [newTags, setNewTags] = useState("type:fact, source:session");
  const [newType, setNewType] = useState("observation");
  const [saving, setSaving] = useState(false);

  // Per-card actions
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [confirmDeleteHash, setConfirmDeleteHash] = useState<string | null>(null);
  const [deletingHash, setDeletingHash] = useState<string | null>(null);

  const loadHealthAndList = useCallback(
    async (targetPage = 1, tagFilter = selectedTag) => {
      setLoading(true);
      setError(null);
      try {
        const api = getStudioApi(machine);
        const [h, list] = await Promise.all([
          api.getMemoryHealth(),
          api.listMemories({ page: targetPage, pageSize: 25, tag: tagFilter || undefined }),
        ]);
        setHealth(h);
        setMemories(list.memories);
        setTotal(list.total);
        setPage(list.page);
        setHasMore(list.hasMore);
        setIsSearchActive(false);
        if (!tagFilter) {
          setAllTags(list.tags);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load memories");
      } finally {
        setLoading(false);
      }
    },
    [machine, selectedTag]
  );

  useEffect(() => {
    void loadHealthAndList(1, selectedTag);
  }, [machine, selectedTag]);

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const clean = query.trim();
    if (!clean) {
      await loadHealthAndList(1, selectedTag);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await getStudioApi(machine).searchMemories({
        query: clean,
        tag: selectedTag || undefined,
        mode: searchMode,
        limit: 25,
      });
      setMemories(res.memories);
      setTotal(res.rawCount);
      setHasMore(false);
      setIsSearchActive(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Memory search failed");
    } finally {
      setLoading(false);
    }
  };

  const handleStore = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newContent.trim();
    if (!clean || saving) return;
    setSaving(true);
    setError(null);
    try {
      const tags = newTags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      await getStudioApi(machine).storeMemory({
        content: clean,
        tags,
        type: newType,
      });
      setNewContent("");
      setAdding(false);
      await loadHealthAndList(1, selectedTag);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save memory");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (hash: string) => {
    setDeletingHash(hash);
    setError(null);
    try {
      await getStudioApi(machine).deleteMemory(hash);
      setMemories((prev) => prev.filter((m) => m.content_hash !== hash));
      setTotal((t) => Math.max(0, t - 1));
      setConfirmDeleteHash(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete memory");
    } finally {
      setDeletingHash(null);
    }
  };

  const prioritizedTags = useMemo(() => {
    const proj = allTags.filter((t) => t.startsWith("project:")).sort();
    const rest = allTags.filter((t) => !t.startsWith("project:")).sort();
    return [...proj, ...rest].slice(0, 18);
  }, [allTags]);

  const statusTone =
    health?.status === "healthy"
      ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/30"
      : health?.status === "degraded"
        ? "bg-amber-500/15 text-amber-300 border-amber-500/30"
        : "bg-rose-500/15 text-rose-300 border-rose-500/30";

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden text-slate-200">
      {/* Header + health */}
      <div className="px-3 py-2.5 border-b border-[#1c212c] bg-[#0d1016]/80 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 min-w-0">
            <Brain className="w-3.5 h-3.5 text-violet-300 shrink-0" />
            <span className="text-[12px] font-semibold text-slate-100 truncate">
              Memory Explorer
            </span>
            {health && (
              <span
                title={health.message}
                className={`text-[9.5px] font-mono px-1.5 py-0.2 rounded-full border shrink-0 ${statusTone}`}
              >
                {health.status}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setAdding((v) => !v)}
              title="Add new memory"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium cursor-pointer transition-colors ${
                adding
                  ? "bg-violet-500/25 text-violet-200 border border-violet-400/40"
                  : "bg-[#171d2c] hover:bg-[#1f283c] text-slate-200 border border-[#2a344c]"
              }`}
            >
              <Plus className="w-3 h-3" />
              <span>Add</span>
            </button>
            <button
              type="button"
              onClick={() => void loadHealthAndList(1, selectedTag)}
              title="Refresh memories"
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {health && (
          <div className="text-[10px] font-mono text-slate-500 flex items-center justify-between gap-2">
            <span className="truncate">
              {health.embeddingModel || "no-embedder"} · {health.totalMemories} total
            </span>
            {health.missingEmbeddings > 0 && (
              <span className="text-amber-300/90 shrink-0">
                {health.missingEmbeddings} unindexed
              </span>
            )}
          </div>
        )}

        {/* Search bar */}
        <form onSubmit={handleSearch} className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Semantic search memories…"
              className="w-full pl-8 pr-6 py-1.5 rounded-xl bg-[#0a0d13] border border-[#242c3e] text-[12px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#5b8cff]"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  void loadHealthAndList(1, selectedTag);
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            title="Toggle search mode (semantic vs exact)"
            onClick={() => setSearchMode((m) => (m === "semantic" ? "exact" : "semantic"))}
            className="px-2 py-1.5 rounded-xl bg-[#141925] border border-[#242d40] text-[10.5px] font-mono text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            {searchMode === "semantic" ? "Vec" : "Exact"}
          </button>
        </form>

        {/* Tag filter pills */}
        {prioritizedTags.length > 0 && (
          <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
            <button
              type="button"
              onClick={() => setSelectedTag("")}
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono shrink-0 cursor-pointer border transition-colors ${
                selectedTag === ""
                  ? "bg-violet-500/20 text-violet-200 border-violet-400/40"
                  : "bg-[#121620] text-slate-400 border-[#222938] hover:text-slate-200"
              }`}
            >
              All
            </button>
            {prioritizedTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setSelectedTag((cur) => (cur === tag ? "" : tag))}
                className={`px-2 py-0.5 rounded-full text-[10px] font-mono shrink-0 cursor-pointer border transition-colors ${
                  selectedTag === tag
                    ? "bg-violet-500/20 text-violet-200 border-violet-400/40"
                    : "bg-[#121620] text-slate-400 border-[#222938] hover:text-slate-200"
                }`}
              >
                {tag}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Collapsible Add Memory form */}
      {adding && (
        <form
          onSubmit={handleStore}
          className="p-3 border-b border-[#242c3f] bg-[#121624] space-y-2 shrink-0"
        >
          <textarea
            rows={3}
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            placeholder="Write a self-contained fact or decision to store in memory-sqlite…"
            className="w-full px-2.5 py-1.5 rounded-xl bg-[#0a0d13] border border-[#2a354e] text-[12px] text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-violet-400 resize-none"
          />
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newTags}
              onChange={(e) => setNewTags(e.target.value)}
              placeholder="project:machub, type:fact"
              className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-[#0a0d13] border border-[#263047] text-[11px] font-mono text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-violet-400"
            />
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value)}
              className="px-2 py-1 rounded-lg bg-[#0a0d13] border border-[#263047] text-[11px] text-slate-200 cursor-pointer"
            >
              <option value="observation">fact</option>
              <option value="decision">decision</option>
              <option value="milestone">milestone</option>
              <option value="error">error</option>
            </select>
          </div>
          <div className="flex items-center justify-end gap-1.5">
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="px-2.5 py-1 rounded-lg text-[11px] text-slate-400 hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!newContent.trim() || saving}
              className="px-3 py-1 rounded-lg bg-violet-500 hover:bg-violet-400 disabled:opacity-45 text-white text-[11px] font-medium cursor-pointer"
            >
              {saving ? "Saving…" : "Store Memory"}
            </button>
          </div>
        </form>
      )}

      {error && (
        <div className="mx-2.5 mt-2 rounded-xl bg-rose-500/10 border border-rose-500/30 px-2.5 py-2 text-[11px] text-rose-300 flex items-start gap-1.5 shrink-0">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span className="break-words">{error}</span>
        </div>
      )}

      {/* Memories list */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {!loading && memories.length === 0 ? (
          <div className="py-10 text-center text-[12px] text-slate-500">
            {isSearchActive ? "No memories matched your search." : "No memories found."}
          </div>
        ) : (
          memories.map((mem) => {
            const isConfirming = confirmDeleteHash === mem.content_hash;
            return (
              <div
                key={mem.content_hash}
                className="group rounded-xl bg-[#131722] border border-[#202737] hover:border-[#2e3850] p-2.5 space-y-1.5 transition-colors"
              >
                <div className="text-[12px] text-slate-200 leading-relaxed whitespace-pre-wrap break-words line-clamp-5">
                  {mem.content}
                </div>

                {mem.tags && mem.tags.length > 0 && (
                  <div className="flex items-center gap-1 flex-wrap">
                    {mem.tags.slice(0, 6).map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setSelectedTag(t)}
                        className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-[#0d111a] border border-[#232b3e] text-[9.5px] font-mono text-violet-300/90 hover:border-violet-400/40 cursor-pointer"
                      >
                        <Tag className="w-2.5 h-2.5 opacity-60" />
                        {t}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px] text-slate-500">
                  <span className="font-mono">
                    {formatDateShort(mem.created_at_iso)} · {mem.memory_type || "observation"}
                  </span>

                  {isConfirming ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={deletingHash === mem.content_hash}
                        onClick={() => void handleDelete(mem.content_hash)}
                        className="px-2 py-0.5 rounded bg-rose-500/80 hover:bg-rose-500 text-white text-[10px] font-medium cursor-pointer"
                      >
                        {deletingHash === mem.content_hash ? "…" : "Delete"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteHash(null)}
                        className="px-1.5 py-0.5 rounded bg-[#1b2130] text-slate-300 text-[10px] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1 opacity-75 group-hover:opacity-100">
                      {onInsertMemory && (
                        <button
                          type="button"
                          title="Insert into chat prompt"
                          onClick={() => onInsertMemory(mem.content + "\n")}
                          className="px-1.5 py-0.5 rounded hover:bg-white/[0.08] text-slate-400 hover:text-[#9cb9ff] text-[10px] cursor-pointer"
                        >
                          Use
                        </button>
                      )}
                      <button
                        type="button"
                        title="Copy memory text"
                        onClick={() => {
                          void navigator.clipboard?.writeText(mem.content);
                          setCopiedHash(mem.content_hash);
                          window.setTimeout(() => setCopiedHash(null), 1300);
                        }}
                        className="p-1 rounded hover:bg-white/[0.08] text-slate-400 hover:text-white cursor-pointer"
                      >
                        {copiedHash === mem.content_hash ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        title="Delete memory"
                        onClick={() => setConfirmDeleteHash(mem.content_hash)}
                        className="p-1 rounded hover:bg-rose-500/15 text-slate-400 hover:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {!isSearchActive && (page > 1 || hasMore) && (
          <div className="pt-1 flex items-center justify-between text-[11px] text-slate-400">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => void loadHealthAndList(page - 1, selectedTag)}
              className="px-2.5 py-1 rounded-lg bg-[#141925] border border-[#242c3e] disabled:opacity-40 cursor-pointer"
            >
              Prev
            </button>
            <span className="font-mono text-[10.5px]">
              Page {page} · {total} memories
            </span>
            <button
              type="button"
              disabled={!hasMore || loading}
              onClick={() => void loadHealthAndList(page + 1, selectedTag)}
              className="px-2.5 py-1 rounded-lg bg-[#141925] border border-[#242c3e] disabled:opacity-40 cursor-pointer"
            >
              Next
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
