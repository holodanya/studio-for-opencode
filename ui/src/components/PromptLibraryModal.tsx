import React, { useEffect, useMemo, useState } from "react";
import {
  BookText,
  Plus,
  Search,
  Pin,
  Trash2,
  Copy,
  Check,
  X,
  RotateCcw,
  CornerDownLeft,
} from "lucide-react";
import {
  deletePromptTemplate,
  filterPromptTemplates,
  normalizeSlug,
  PromptTemplate,
  resetPromptLibraryToDefaults,
  savePromptLibrary,
  togglePinPromptTemplate,
  upsertPromptTemplate,
} from "../lib/promptLibrary";
import { formatShortcut } from "../lib/shortcuts";

interface PromptLibraryModalProps {
  open: boolean;
  onClose: () => void;
  templates: PromptTemplate[];
  onChangeTemplates: (next: PromptTemplate[]) => void;
  onInsertTemplate: (content: string) => void;
  initialDraftContent?: string;
}

const CATEGORIES = ["Engineering", "Review", "Debug", "Planning", "AI / Prompts", "General"];

export const PromptLibraryModal: React.FC<PromptLibraryModalProps> = ({
  open,
  onClose,
  templates,
  onChangeTemplates,
  onInsertTemplate,
  initialDraftContent = "",
}) => {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creatingNew, setCreatingNew] = useState(false);

  const [draftTitle, setDraftTitle] = useState("");
  const [draftSlug, setDraftSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [draftCategory, setDraftCategory] = useState("Engineering");
  const [draftDesc, setDraftDesc] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [draftPinned, setDraftPinned] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);

  const filtered = useMemo(
    () => filterPromptTemplates(templates, search),
    [templates, search]
  );

  const loadIntoEditor = (tpl: PromptTemplate) => {
    setCreatingNew(false);
    setSelectedId(tpl.id);
    setDraftTitle(tpl.title);
    setDraftSlug(tpl.slug);
    setSlugTouched(true);
    setDraftCategory(tpl.category || "General");
    setDraftDesc(tpl.description || "");
    setDraftContent(tpl.content);
    setDraftPinned(Boolean(tpl.pinned));
  };

  const startNewTemplate = (prefillContent = "") => {
    setCreatingNew(true);
    setSelectedId(null);
    setDraftTitle("");
    setDraftSlug("");
    setSlugTouched(false);
    setDraftCategory("Engineering");
    setDraftDesc("");
    setDraftContent(prefillContent);
    setDraftPinned(false);
  };

  useEffect(() => {
    if (!open) return;
    setSearch("");
    setSavedFlash(false);
    if (initialDraftContent.trim()) {
      startNewTemplate(initialDraftContent);
      return;
    }
    const first = filterPromptTemplates(templates, "")[0];
    if (first) {
      loadIntoEditor(first);
    } else {
      startNewTemplate("");
    }
  }, [open, initialDraftContent]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const persist = (next: PromptTemplate[]) => {
    savePromptLibrary(next);
    onChangeTemplates(next);
  };

  const handleSave = () => {
    if (!draftTitle.trim() || !draftContent.trim()) return;
    const { list, saved } = upsertPromptTemplate(templates, {
      id: creatingNew ? undefined : selectedId || undefined,
      title: draftTitle,
      slug: draftSlug || draftTitle,
      category: draftCategory,
      description: draftDesc,
      content: draftContent,
      pinned: draftPinned,
    });
    persist(list);
    loadIntoEditor(saved);
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1500);
  };

  const handleDelete = (id: string) => {
    const next = deletePromptTemplate(templates, id);
    persist(next);
    if (selectedId === id) {
      const fallback = next[0];
      if (fallback) loadIntoEditor(fallback);
      else startNewTemplate("");
    }
  };

  const handleDuplicate = (tpl: PromptTemplate) => {
    const { list, saved } = upsertPromptTemplate(templates, {
      title: `${tpl.title} (Copy)`,
      slug: `${tpl.slug}-copy`,
      category: tpl.category,
      description: tpl.description,
      content: tpl.content,
      pinned: false,
    });
    persist(list);
    loadIntoEditor(saved);
  };

  const handleResetDefaults = () => {
    const defaults = resetPromptLibraryToDefaults();
    onChangeTemplates(defaults);
    if (defaults[0]) loadIntoEditor(defaults[0]);
  };

  const effectiveSlug = normalizeSlug(draftSlug || draftTitle || "template");
  const canSave = Boolean(draftTitle.trim() && draftContent.trim());

  return (
    <div
      className="fixed inset-0 z-[9999] bg-black/70 flex items-center justify-center p-4 app-no-drag"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl h-[min(78vh,660px)] rounded-2xl border border-line-strong bg-surface shadow-2xl overflow-hidden flex flex-col animate-msg-reveal">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-line-medium flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-xl bg-zinc-400/15 border border-line-medium flex items-center justify-center shrink-0">
              <BookText className="w-4 h-4 text-zinc-200" />
            </div>
            <div className="min-w-0">
              <div className="text-[14.5px] font-semibold text-zinc-100 leading-tight">
                Prompt Library
              </div>
              <div className="text-[11.5px] text-ink-2 truncate">
                Type <span className="font-mono text-zinc-200">/slug</span> in the composer or press{" "}
                <span className="font-mono text-zinc-300">{formatShortcut("mod+K")}</span> to insert any template
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleResetDefaults}
              title="Restore built-in starter templates"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-elevated hover:bg-active border border-line-strong text-[11.5px] text-zinc-300 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Defaults</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-ink-2 hover:text-white hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body: 2 columns */}
        <div className="flex-1 min-h-0 flex">
          {/* Left: template list */}
          <div className="w-[290px] shrink-0 border-r border-line-medium bg-panel flex flex-col">
            <div className="p-2.5 space-y-2 border-b border-line">
              <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-surface border border-line-medium">
                <Search className="w-3.5 h-3.5 text-ink-3 shrink-0" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter templates..."
                  className="flex-1 bg-transparent text-[12.5px] text-zinc-100 placeholder:text-ink-3 focus:outline-none min-w-0"
                />
              </div>
              <button
                type="button"
                onClick={() => startNewTemplate("")}
                className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-xl bg-accent/10 hover:bg-accent/15 border border-accent/25 text-accent-pale text-[12px] font-medium cursor-pointer transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Template</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {filtered.length === 0 ? (
                <div className="py-8 text-center text-[12px] text-ink-3">
                  No templates match "{search}"
                </div>
              ) : (
                filtered.map((tpl) => {
                  const active = !creatingNew && selectedId === tpl.id;
                  return (
                    <div
                      key={tpl.id}
                      onClick={() => loadIntoEditor(tpl)}
                      className={`group px-2.5 py-2 rounded-xl border transition-colors cursor-pointer ${
                        active
                          ? "bg-elevated border-line-strong text-white"
                          : "bg-transparent border-transparent hover:bg-white/[0.04] text-zinc-200"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="font-mono text-meta text-zinc-200 truncate">
                          /{tpl.slug}
                        </span>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            title={tpl.pinned ? "Unpin" : "Pin to top"}
                            onClick={(e) => {
                              e.stopPropagation();
                              const next = togglePinPromptTemplate(templates, tpl.id);
                              persist(next);
                              if (selectedId === tpl.id) setDraftPinned(!tpl.pinned);
                            }}
                            className={`p-0.5 rounded cursor-pointer ${
                              tpl.pinned
                                ? "text-warn"
                                : "text-ink-4 opacity-0 group-hover:opacity-100 hover:text-zinc-300"
                            }`}
                          >
                            <Pin className="w-3 h-3" />
                          </button>
                          <span className="text-caption px-1.5 py-0.2 rounded bg-white/[0.05] text-ink-2">
                            {tpl.category}
                          </span>
                        </div>
                      </div>
                      <div className="text-[12.5px] font-medium truncate mt-0.5">{tpl.title}</div>
                      {tpl.description && (
                        <div className="text-meta text-ink-3 truncate mt-0.5">
                          {tpl.description}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right: editor */}
          <div className="flex-1 min-w-0 flex flex-col p-4 overflow-y-auto space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-meta font-medium text-ink-2">Title</label>
                <input
                  type="text"
                  value={draftTitle}
                  onChange={(e) => {
                    const v = e.target.value;
                    setDraftTitle(v);
                    if (!slugTouched) setDraftSlug(normalizeSlug(v));
                  }}
                  placeholder="e.g. Deep Security Audit"
                  className="w-full px-3 py-1.5 rounded-xl bg-panel border border-line-medium focus:border-accent text-[13px] text-zinc-100 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-meta font-medium text-ink-2">Slash Shortcut</label>
                  <div className="flex items-center px-2.5 py-1.5 rounded-xl bg-panel border border-line-medium focus-within:border-accent">
                    <span className="font-mono text-[12.5px] text-zinc-200 mr-0.5">/</span>
                    <input
                      type="text"
                      value={draftSlug}
                      onChange={(e) => {
                        setSlugTouched(true);
                        setDraftSlug(e.target.value);
                      }}
                      placeholder="audit"
                      className="flex-1 min-w-0 bg-transparent font-mono text-[12.5px] text-zinc-100 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-meta font-medium text-ink-2">Category</label>
                  <select
                    value={CATEGORIES.includes(draftCategory) ? draftCategory : "General"}
                    onChange={(e) => setDraftCategory(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-panel border border-line-medium focus:border-accent text-[12.5px] text-zinc-100 focus:outline-none cursor-pointer"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c} className="bg-surface">
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-meta font-medium text-ink-2">Short Description</label>
              <input
                type="text"
                value={draftDesc}
                onChange={(e) => setDraftDesc(e.target.value)}
                placeholder="One-line summary shown in the / autocomplete menu"
                className="w-full px-3 py-1.5 rounded-xl bg-panel border border-line-medium focus:border-accent text-[12.5px] text-zinc-200 focus:outline-none"
              />
            </div>

            <div className="flex-1 min-h-[180px] flex flex-col space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-meta font-medium text-ink-2">Prompt Text</label>
                <span className="font-mono text-meta text-ink-3">
                  Trigger: /{effectiveSlug} · {draftContent.length} chars
                </span>
              </div>
              <textarea
                value={draftContent}
                onChange={(e) => setDraftContent(e.target.value)}
                placeholder="Write your reusable prompt instructions here..."
                className="flex-1 w-full resize-none rounded-xl bg-panel border border-line-medium focus:border-accent p-3 text-[13px] font-mono text-zinc-100 placeholder:text-ink-4 leading-relaxed focus:outline-none"
              />
            </div>

            {/* Action bar */}
            <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {!creatingNew && selectedId && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const cur = templates.find((t) => t.id === selectedId);
                        if (cur) handleDuplicate(cur);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-elevated hover:bg-active border border-line-strong text-[12px] text-zinc-300 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Duplicate
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(selectedId)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.04] border border-line-medium text-[12px] text-err cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  </>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!draftContent.trim()}
                  onClick={() => {
                    if (!draftContent.trim()) return;
                    onInsertTemplate(draftContent);
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-400/18 hover:bg-zinc-400/28 disabled:opacity-40 border border-line-medium text-zinc-200 text-[12px] font-medium cursor-pointer"
                >
                  <CornerDownLeft className="w-3.5 h-3.5" />
                  Insert into Chat
                </button>
                <button
                  type="button"
                  disabled={!canSave}
                  onClick={handleSave}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-accent hover:bg-accent-hover disabled:bg-elevated disabled:text-ink-3 text-accent-fg text-[12px] font-medium cursor-pointer"
                >
                  {savedFlash ? <Check className="w-3.5 h-3.5" /> : null}
                  {savedFlash ? "Saved" : creatingNew ? "Create Template" : "Save Changes"}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
