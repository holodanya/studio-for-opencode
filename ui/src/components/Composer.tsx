import React, {
  forwardRef,
  useCallback,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useEffect,
} from "react";
import {
  Send,
  Square,
  Paperclip,
  X,
  Sparkles,
  FileCode2,
  ListPlus,
  CornerDownLeft,
  Pencil,
  Play,
  Clock,
  Zap,
  Check,
  ImagePlus,
  BookText,
  Mic,
  Loader2,
  Terminal as TerminalIcon,
  GitCompare,
  AlertTriangle,
  Shield,
} from "lucide-react";
import { SkillEntry } from "../lib/types";
import { QueuedPrompt } from "../lib/promptQueue";
import { getActiveDragPayload } from "../lib/paneTabs";
import { formatShortcut } from "../lib/shortcuts";
import { useVoiceRecorder } from "../hooks/useVoiceRecorder";
import {
  extractDropSnapshot,
  hasExternalFileDrag,
  resolveDroppedAttachments,
  resolveFilesToAttachments,
} from "../lib/fileDrop";
import {
  applySlashTemplate,
  detectSlashCommandQuery,
  filterPromptTemplates,
  loadPromptLibrary,
  PROMPT_LIBRARY_CHANGED_EVENT,
  PromptTemplate,
} from "../lib/promptLibrary";

export interface ComposerAttachment {
  id: string;
  filename: string;
  mime: string;
  url: string;
}

export interface ComposerHandle {
  attachFromDataTransfer: (dt: DataTransfer | null) => Promise<void>;
}

interface ComposerProps {
  value: string;
  onChange: (val: string) => void;
  onSend: (text: string, attachments: ComposerAttachment[]) => Promise<void>;
  /** Cleanly interrupts the running turn (abort -> wait for idle) and immediately sends the prompt. */
  onInterruptAndSend?: (text: string, attachments: ComposerAttachment[]) => Promise<void> | void;
  /** Default when busy: hold prompt in an editable tray above the composer until sent or run now. */
  onQueuePrompt?: (text: string, attachments: ComposerAttachment[]) => void;
  queuedPrompts?: QueuedPrompt[];
  queuePaused?: boolean;
  onRemoveQueued?: (id: string) => void;
  onUpdateQueued?: (id: string, nextText: string) => void;
  onEditQueued?: (item: QueuedPrompt) => void;
  onEditingQueuedChange?: (editing: boolean) => void;
  onRunQueuedNow?: (id: string) => void;
  onResumeQueue?: () => void;
  onAbort: () => void;
  isBusy: boolean;
  disabled: boolean;
  skills: SkillEntry[];
  projectFiles: string[];
  modelLabel: string;
  onOpenPromptLibrary?: (draftContent?: string) => void;
  /** Smart context mentions (@terminal, @diff, @errors, @rules) resolved dynamically into Composer text. */
  onResolveSmartMention?: (kind: "terminal" | "diff" | "errors" | "rules") => Promise<string>;
  /** Double-Escape while empty opens Visual Checkpoint Rewind modal. */
  onOpenRewind?: () => void;
  /** Whether read-only Plan Mode is currently active. */
  isPlanMode?: boolean;
  /** Optional compact sticky banners rendered directly above the composer box (TodoTrackerBar, PlanActionBar). */
  aboveComposer?: React.ReactNode;
}

export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  {
    value,
    onChange,
    onSend,
    onInterruptAndSend,
    onQueuePrompt,
    queuedPrompts = [],
    queuePaused = false,
    onRemoveQueued,
    onUpdateQueued,
    onEditQueued,
    onEditingQueuedChange,
    onRunQueuedNow,
    onResumeQueue,
    onAbort,
    isBusy,
    disabled,
    skills,
    projectFiles,
    modelLabel,
    onOpenPromptLibrary,
    onResolveSmartMention,
    onOpenRewind,
    isPlanMode = false,
    aboveComposer,
  },
  ref
) {
  const lastEscTimeRef = useRef<number>(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inlineEditRef = useRef<HTMLTextAreaElement>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const [attachments, setAttachments] = useState<ComposerAttachment[]>([]);
  const [dropNotice, setDropNotice] = useState<string | null>(null);
  const [isComposerDragOver, setIsComposerDragOver] = useState(false);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [promptTemplates, setPromptTemplates] = useState<PromptTemplate[]>(() => loadPromptLibrary());
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissedQuery, setSlashDismissedQuery] = useState<string | null>(null);
  const [editingQueuedId, setEditingQueuedId] = useState<string | null>(null);
  const [editingQueuedText, setEditingQueuedText] = useState("");
  const pttHeldRef = useRef(false);
  const valueRef = useRef(value);
  valueRef.current = value;

  const voice = useVoiceRecorder({
    onTranscript: (text) => {
      const cur = valueRef.current;
      const sep = cur && !/\s$/.test(cur) ? " " : "";
      onChange(`${cur}${sep}${text}`);
      window.setTimeout(() => textareaRef.current?.focus(), 20);
    },
    onNotice: (msg) => {
      setDropNotice(msg);
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = window.setTimeout(() => {
        setDropNotice((cur) => (cur === msg ? null : cur));
      }, 4200);
    },
  });

  // Push-to-Talk via Alt+Space (hold to record, release to transcribe) + Esc to cancel
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && voice.state === "recording") {
        e.preventDefault();
        pttHeldRef.current = false;
        voice.cancel();
        return;
      }
      if (e.altKey && e.code === "Space" && !e.metaKey && !e.ctrlKey && !e.repeat) {
        if (document.activeElement !== textareaRef.current) return;
        if (voice.state !== "idle") return;
        e.preventDefault();
        pttHeldRef.current = true;
        void voice.start();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (pttHeldRef.current && (e.code === "Space" || e.key === "Alt")) {
        pttHeldRef.current = false;
        if (voice.state === "recording") {
          voice.stop();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [voice]);

  useEffect(() => {
    const syncTemplates = () => setPromptTemplates(loadPromptLibrary());
    window.addEventListener(PROMPT_LIBRARY_CHANGED_EVENT, syncTemplates);
    window.addEventListener("storage", syncTemplates);
    return () => {
      window.removeEventListener(PROMPT_LIBRARY_CHANGED_EVENT, syncTemplates);
      window.removeEventListener("storage", syncTemplates);
    };
  }, []);

  // Sync editing state upward so auto-dispatch pauses while user is editing a queued prompt
  useEffect(() => {
    onEditingQueuedChange?.(editingQueuedId !== null);
  }, [editingQueuedId, onEditingQueuedChange]);

  // Clear inline edit if the target item was removed or dispatched
  useEffect(() => {
    if (editingQueuedId && !queuedPrompts.some((q) => q.id === editingQueuedId)) {
      setEditingQueuedId(null);
      setEditingQueuedText("");
    }
  }, [editingQueuedId, queuedPrompts]);

  // Focus inline edit textarea when opened
  useEffect(() => {
    if (editingQueuedId && inlineEditRef.current) {
      const el = inlineEditRef.current;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      el.style.height = "auto";
      el.style.height = `${Math.min(160, Math.max(36, el.scrollHeight))}px`;
    }
  }, [editingQueuedId]);

  const startInlineEdit = (item: QueuedPrompt) => {
    if (onUpdateQueued) {
      setEditingQueuedId(item.id);
      setEditingQueuedText(item.text);
      return;
    }
    if (onEditQueued) {
      if (item.attachments.length > 0) {
        setAttachments((prev) => [...prev, ...item.attachments]);
      }
      onEditQueued(item);
      textareaRef.current?.focus();
    }
  };

  const commitInlineEdit = () => {
    if (!editingQueuedId) return;
    onUpdateQueued?.(editingQueuedId, editingQueuedText);
    setEditingQueuedId(null);
    setEditingQueuedText("");
    textareaRef.current?.focus();
  };

  const cancelInlineEdit = () => {
    setEditingQueuedId(null);
    setEditingQueuedText("");
    textareaRef.current?.focus();
  };

  // Auto-resize textarea
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(220, Math.max(48, el.scrollHeight))}px`;
  }, [value]);

  // Detect active @mention token at end of input
  const mentionQuery = useMemo(() => {
    const match = value.match(/(?:^|\s)@([a-zA-Z0-9_./-]*)$/);
    return match ? match[1] : null;
  }, [value]);

  const mentionSuggestions = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    const smartDefs = onResolveSmartMention
      ? [
          {
            kind: "smart" as const,
            smartId: "terminal" as const,
            label: "terminal",
            sub: "Insert recent output from integrated PTY terminal",
            insert: "@terminal ",
          },
          {
            kind: "smart" as const,
            smartId: "diff" as const,
            label: "diff",
            sub: "Insert current project git diff",
            insert: "@diff ",
          },
          {
            kind: "smart" as const,
            smartId: "errors" as const,
            label: "errors",
            sub: "Insert recent hook / build / background-task errors",
            insert: "@errors ",
          },
          {
            kind: "smart" as const,
            smartId: "rules" as const,
            label: "rules",
            sub: "Insert active .opencode/rules/*.md summary",
            insert: "@rules ",
          },
        ].filter((item) => item.label.includes(q) || item.sub.toLowerCase().includes(q))
      : [];
    const skillItems = skills
      .filter((s) => s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q))
      .slice(0, 6)
      .map((s) => ({
        kind: "skill" as const,
        smartId: undefined,
        label: s.name,
        sub: s.description,
        insert: `Use skill @${s.name} `,
      }));
    const fileItems = projectFiles
      .filter((f) => f.toLowerCase().includes(q))
      .slice(0, 8)
      .map((f) => ({
        kind: "file" as const,
        smartId: undefined,
        label: f,
        sub: "Project file",
        insert: `@${f} `,
      }));
    return [...smartDefs, ...skillItems, ...fileItems].slice(0, 12);
  }, [mentionQuery, skills, projectFiles, onResolveSmartMention]);

  useEffect(() => {
    setMentionIndex(0);
  }, [mentionQuery]);

  const applyMention = (
    insertText: string,
    smartId?: "terminal" | "diff" | "errors" | "rules"
  ) => {
    if (smartId && onResolveSmartMention) {
      const baseWithoutToken = value.replace(/(^|\s)@[a-zA-Z0-9_./-]*$/, "$1");
      onChange(`${baseWithoutToken}[loading @${smartId}…]`);
      void onResolveSmartMention(smartId)
        .then((resolved) => {
          onChange(`${baseWithoutToken}${resolved}\n`);
          textareaRef.current?.focus();
        })
        .catch(() => {
          onChange(baseWithoutToken);
        });
      return;
    }
    const replaced = value.replace(/(^|\s)@[a-zA-Z0-9_./-]*$/, `$1${insertText}`);
    onChange(replaced);
    textareaRef.current?.focus();
  };

  // Detect active /template slash command at end of input (when @mention is not active)
  const slashQuery = useMemo(() => {
    if (mentionQuery !== null) return null;
    return detectSlashCommandQuery(value);
  }, [value, mentionQuery]);

  const slashSuggestions = useMemo(() => {
    if (slashQuery === null || slashQuery === slashDismissedQuery) return [];
    return filterPromptTemplates(promptTemplates, slashQuery).slice(0, 8);
  }, [slashQuery, slashDismissedQuery, promptTemplates]);

  useEffect(() => {
    setSlashIndex(0);
    if (slashQuery === null) setSlashDismissedQuery(null);
  }, [slashQuery]);

  const applySlash = (tpl: PromptTemplate) => {
    onChange(applySlashTemplate(value, tpl.content));
    setSlashDismissedQuery(null);
    textareaRef.current?.focus();
  };

  const showDropNotice = useCallback((msg: string) => {
    setDropNotice(msg);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => {
      setDropNotice(null);
      noticeTimerRef.current = null;
    }, 4500);
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const handleFiles = useCallback(
    async (files: FileList | File[]) => {
      const { attachments: nextAtts, skipped } = await resolveFilesToAttachments(
        files,
        window.studioDesktop?.getPathForFile,
        { readDroppedFile: window.studioDesktop?.readDroppedFile }
      );
      if (nextAtts.length > 0) {
        setAttachments((prev) => [...prev, ...nextAtts]);
        textareaRef.current?.focus();
      }
      if (skipped.length > 0) {
        showDropNotice(skipped[0]);
      }
    },
    [showDropNotice]
  );

  const attachFromDataTransfer = useCallback(
    async (dt: DataTransfer | null) => {
      if (!dt) return;
      // Extract synchronously before Chromium clears DataTransfer after drop turn
      const snapshot = extractDropSnapshot(dt, window.studioDesktop?.getPathForFile);
      const { attachments: nextAtts, skipped } = await resolveDroppedAttachments(snapshot, {
        readDroppedFile: window.studioDesktop?.readDroppedFile,
      });
      if (nextAtts.length > 0) {
        setAttachments((prev) => [...prev, ...nextAtts]);
        textareaRef.current?.focus();
      }
      if (skipped.length > 0) {
        showDropNotice(skipped[0]);
      }
    },
    [showDropNotice]
  );

  useImperativeHandle(
    ref,
    () => ({
      attachFromDataTransfer,
    }),
    [attachFromDataTransfer]
  );

  const triggerSend = async (mode: "default" | "interrupt" = "default") => {
    const trimmed = value.trim();
    if ((!trimmed && attachments.length === 0) || disabled) return;
    const toSend = [...attachments];
    onChange("");
    setAttachments([]);
    if (isBusy) {
      if (mode === "interrupt" && onInterruptAndSend) {
        await onInterruptAndSend(trimmed, toSend);
        return;
      }
      if (onQueuePrompt) {
        onQueuePrompt(trimmed, toSend);
        return;
      }
      if (onInterruptAndSend) {
        await onInterruptAndSend(trimmed, toSend);
        return;
      }
    }
    await onSend(trimmed, toSend);
  };

  const hasDraft = Boolean(value.trim() || attachments.length > 0);

  return (
    <div className="@container shrink-0 px-3.5 @[540px]:px-7 pb-3.5 @[540px]:pb-4 pt-2 bg-gradient-to-t from-[#0b0c0f] via-[#0b0c0f] to-transparent">
      <div className="studio-chat-column mx-auto relative">
        {aboveComposer}
        {isPlanMode && (
          <div className="mb-1.5 inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/35 text-[11px] text-indigo-200">
            <Shield className="w-3 h-3 text-indigo-300" />
            <span>Plan Mode (Read-Only) · Shift+Tab to switch to Orchestrator</span>
          </div>
        )}
        {/* @ Mention popover */}
        {mentionSuggestions.length > 0 && (
          <div className="absolute bottom-full left-0 mb-2 w-full max-w-md rounded-xl border border-[#2a3142] bg-[#131720] shadow-2xl shadow-black/70 overflow-hidden z-40">
            <div className="px-3 py-1.5 border-b border-[#1f2533] text-[10.5px] uppercase tracking-wider text-slate-500 font-semibold">
              Context, Skills &amp; Project Files
            </div>
            <div className="max-h-60 overflow-y-auto p-1">
              {mentionSuggestions.map((item, i) => (
                <button
                  key={`${item.kind}-${item.label}`}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyMention(item.insert, item.smartId);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-left cursor-pointer ${
                    i === mentionIndex
                      ? "bg-[#5b8cff]/20 text-white"
                      : "hover:bg-white/[0.04] text-slate-200"
                  }`}
                >
                  {item.kind === "smart" ? (
                    item.smartId === "terminal" ? (
                      <TerminalIcon className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : item.smartId === "diff" ? (
                      <GitCompare className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    ) : item.smartId === "errors" ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    ) : (
                      <Shield className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                    )
                  ) : item.kind === "skill" ? (
                    <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                  ) : (
                    <FileCode2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-[12px] truncate">
                      {item.kind === "smart" ? `@${item.label}` : item.label}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">{item.sub}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* / Prompt Templates popover */}
        {mentionSuggestions.length === 0 && slashSuggestions.length > 0 && (
          <div className="absolute bottom-full left-0 mb-2 w-full max-w-lg rounded-xl border border-[#2a3142] bg-[#131720] shadow-2xl shadow-black/70 overflow-hidden z-40">
            <div className="px-3 py-1.5 border-b border-[#1f2533] flex items-center justify-between text-[10.5px] uppercase tracking-wider text-slate-500 font-semibold">
              <span>Prompt Templates</span>
              {onOpenPromptLibrary && (
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onOpenPromptLibrary();
                  }}
                  className="normal-case font-medium text-[#8ab0ff] hover:text-white cursor-pointer"
                >
                  Manage Library…
                </button>
              )}
            </div>
            <div className="max-h-64 overflow-y-auto p-1">
              {slashSuggestions.map((tpl, i) => (
                <button
                  key={tpl.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySlash(tpl);
                  }}
                  className={`w-full flex items-start gap-2.5 px-2.5 py-1.5 rounded-lg text-left cursor-pointer ${
                    i === slashIndex
                      ? "bg-[#5b8cff]/20 text-white"
                      : "hover:bg-white/[0.04] text-slate-200"
                  }`}
                >
                  <BookText className="w-3.5 h-3.5 text-violet-300 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[11.5px] text-violet-300 shrink-0">
                        /{tpl.slug}
                      </span>
                      <span className="text-[12px] font-medium truncate">{tpl.title}</span>
                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-white/[0.05] text-slate-400 shrink-0 ml-auto">
                        {tpl.category}
                      </span>
                    </div>
                    {tpl.description && (
                      <div className="text-[11px] text-slate-500 truncate mt-0.5">
                        {tpl.description}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Queued follow-up prompts tray (editable until dispatched) */}
        {queuedPrompts.length > 0 && (
          <div className="mb-2 rounded-2xl border border-[#28334a] bg-[#10141f]/95 shadow-lg overflow-hidden animate-msg-reveal">
            <div className="px-3 py-1.5 bg-[#141928] border-b border-[#20293d] flex items-center justify-between gap-2 text-[11px]">
              <div className="flex items-center gap-1.5 text-slate-300 min-w-0">
                <Clock className="w-3 h-3 text-[#7aa2ff] shrink-0" />
                <span className="font-medium">
                  Queued ({queuedPrompts.length})
                </span>
                <span className="text-slate-500 truncate hidden @[360px]:inline">
                  {editingQueuedId
                    ? "· editing (auto-send paused)"
                    : queuePaused
                      ? "· paused after stop"
                      : "· click to edit before sent · runs automatically when idle"}
                </span>
              </div>
              {queuePaused && onResumeQueue && !editingQueuedId && (
                <button
                  type="button"
                  onClick={onResumeQueue}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#5b8cff]/20 hover:bg-[#5b8cff]/30 border border-[#5b8cff]/40 text-[#9cb9ff] text-[10.5px] font-medium cursor-pointer shrink-0"
                >
                  <Play className="w-2.5 h-2.5 fill-current" />
                  Resume
                </button>
              )}
            </div>
            <div className="divide-y divide-[#1b2232] max-h-52 overflow-y-auto">
              {queuedPrompts.map((item, idx) => {
                const isEditingThis = editingQueuedId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`px-3 py-2 text-[12px] ${
                      isEditingThis ? "bg-[#151c2c]" : "hover:bg-white/[0.025]"
                    }`}
                  >
                    {isEditingThis ? (
                      <div className="space-y-2">
                        <div className="flex items-start gap-2">
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#5b8cff]/25 text-[#9cb9ff] shrink-0 mt-1">
                            #{idx + 1}
                          </span>
                          <textarea
                            ref={inlineEditRef}
                            rows={2}
                            value={editingQueuedText}
                            onChange={(e) => {
                              setEditingQueuedText(e.target.value);
                              e.target.style.height = "auto";
                              e.target.style.height = `${Math.min(160, Math.max(36, e.target.scrollHeight))}px`;
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.preventDefault();
                                cancelInlineEdit();
                                return;
                              }
                              if (e.key === "Enter" && !e.shiftKey) {
                                e.preventDefault();
                                commitInlineEdit();
                              }
                            }}
                            className="flex-1 resize-none rounded-lg bg-[#0d111a] border border-[#4b72cc]/70 px-2.5 py-1.5 text-[12.5px] text-slate-100 focus:outline-none leading-relaxed"
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 pl-8">
                          <span className="text-[10.5px] text-slate-500">
                            Enter to save · Shift+Enter new line · Esc to cancel
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={cancelInlineEdit}
                              className="px-2 py-0.5 rounded-md text-[11px] text-slate-400 hover:text-slate-200 hover:bg-white/[0.06] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={commitInlineEdit}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-[#5b8cff] hover:bg-[#4b7df0] text-white text-[11px] font-medium cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              Save
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => startInlineEdit(item)}
                          title="Click to edit queued prompt before it is sent"
                          className="flex items-start gap-2 min-w-0 flex-1 text-left cursor-text group"
                        >
                          <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#1a2234] text-[#8ab0ff] shrink-0 mt-0.5">
                            #{idx + 1}
                          </span>
                          <span className="text-slate-200 group-hover:text-white whitespace-pre-wrap break-words line-clamp-3 leading-snug flex-1">
                            {item.text || `${item.attachments.length} attachment(s)`}
                          </span>
                          {item.attachments.length > 0 && item.text && (
                            <span className="text-[10px] font-mono text-slate-500 shrink-0 mt-0.5">
                              +{item.attachments.length} file
                            </span>
                          )}
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          {onRunQueuedNow && (
                            <button
                              type="button"
                              title={
                                isBusy
                                  ? "Interrupt current run and send this prompt now"
                                  : "Send this prompt now"
                              }
                              onClick={() => onRunQueuedNow(item.id)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 text-[10.5px] font-medium cursor-pointer transition-colors"
                            >
                              <Zap className="w-2.5 h-2.5 fill-current" />
                              <span className="hidden @[360px]:inline">
                                {isBusy ? "Send now" : "Run"}
                              </span>
                            </button>
                          )}
                          {(onUpdateQueued || onEditQueued) && (
                            <button
                              type="button"
                              title="Edit queued prompt"
                              onClick={() => startInlineEdit(item)}
                              className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.07] cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          )}
                          {onRemoveQueued && (
                            <button
                              type="button"
                              title="Remove from queue"
                              onClick={() => onRemoveQueued(item.id)}
                              className="p-1 rounded-md text-slate-400 hover:text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div
          onDragOver={(e) => {
            if (!hasExternalFileDrag(e.dataTransfer, Boolean(getActiveDragPayload()))) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "copy";
            setIsComposerDragOver(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setIsComposerDragOver(false);
            }
          }}
          onDrop={(e) => {
            setIsComposerDragOver(false);
            if (!hasExternalFileDrag(e.dataTransfer, Boolean(getActiveDragPayload()))) return;
            e.preventDefault();
            e.stopPropagation();
            void attachFromDataTransfer(e.dataTransfer);
          }}
          className={`rounded-2xl border bg-[#12151d] shadow-xl shadow-black/40 transition-colors ${
            isComposerDragOver
              ? "border-[#5b8cff] ring-2 ring-[#5b8cff]/35 bg-[#151a26]"
              : "border-[#252c3b] focus-within:border-[#4b72cc]"
          }`}
        >
          {dropNotice && (
            <div className="mx-3.5 mt-2.5 px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[11px] flex items-center justify-between gap-2">
              <span className="truncate">{dropNotice}</span>
              <button
                type="button"
                onClick={() => setDropNotice(null)}
                className="text-amber-300/80 hover:text-amber-100 cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {isComposerDragOver && (
            <div className="mx-3.5 mt-2.5 px-3 py-1.5 rounded-lg border border-dashed border-[#5b8cff]/70 bg-[#5b8cff]/10 text-[#9cb9ff] text-[11.5px] font-medium flex items-center gap-2 pointer-events-none">
              <ImagePlus className="w-3.5 h-3.5 shrink-0" />
              <span>Drop image or file to attach</span>
            </div>
          )}

          {/* Attachments preview */}
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 px-3.5 pt-3">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="relative group flex items-center gap-2 pr-2 pl-1.5 py-1 rounded-lg bg-[#1a202e] border border-[#2c3549] text-[11.5px] text-slate-200"
                >
                  {att.mime.startsWith("image/") && (
                    <img
                      src={att.url}
                      alt={att.filename}
                      className="w-7 h-7 rounded object-cover"
                    />
                  )}
                  <span className="max-w-[140px] truncate font-mono">{att.filename}</span>
                  <button
                    type="button"
                    onClick={() => setAttachments((p) => p.filter((x) => x.id !== att.id))}
                    className="text-slate-400 hover:text-rose-300 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            onPaste={(e) => {
              const items = Array.from(e.clipboardData?.items || []);
              const imgFiles = items
                .filter((i) => i.kind === "file")
                .map((i) => i.getAsFile())
                .filter((f): f is File => Boolean(f));
              if (imgFiles.length > 0) {
                e.preventDefault();
                void handleFiles(imgFiles);
              }
            }}
            onKeyDown={(e) => {
              if (mentionSuggestions.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setMentionIndex((i) => (i + 1) % mentionSuggestions.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setMentionIndex((i) => (i - 1 + mentionSuggestions.length) % mentionSuggestions.length);
                  return;
                }
                if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                  e.preventDefault();
                  const sel = mentionSuggestions[mentionIndex];
                  applyMention(sel.insert, sel.smartId);
                  return;
                }
              }
              if (e.key === "Escape" && !value.trim() && onOpenRewind && mentionSuggestions.length === 0 && slashSuggestions.length === 0) {
                const now = Date.now();
                if (now - lastEscTimeRef.current < 450) {
                  lastEscTimeRef.current = 0;
                  e.preventDefault();
                  onOpenRewind();
                  return;
                }
                lastEscTimeRef.current = now;
              }
              if (slashSuggestions.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSlashIndex((i) => (i + 1) % slashSuggestions.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSlashIndex((i) => (i - 1 + slashSuggestions.length) % slashSuggestions.length);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setSlashDismissedQuery(slashQuery);
                  return;
                }
                if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                  e.preventDefault();
                  applySlash(slashSuggestions[slashIndex]);
                  return;
                }
              }
              if (
                e.key === "ArrowUp" &&
                !value &&
                queuedPrompts.length > 0 &&
                !editingQueuedId &&
                (onUpdateQueued || onEditQueued)
              ) {
                e.preventDefault();
                startInlineEdit(queuedPrompts[queuedPrompts.length - 1]);
                return;
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                const isInterruptShortcut = isBusy && (e.metaKey || e.ctrlKey);
                void triggerSend(isInterruptShortcut ? "interrupt" : "default");
              }
            }}
            placeholder={
              isBusy && onQueuePrompt
                ? `Agent is working… Enter to queue (editable until sent) · ${formatShortcut("mod+Enter")} to interrupt & send now`
                : "Ask OpenCode anything... Type @ for files, / for templates, paste or drop screenshots"
            }
            className="w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[14px] text-slate-100 placeholder:text-slate-500 focus:outline-none leading-relaxed"
          />

          <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1 min-w-0">
            <div className="flex items-center gap-1 min-w-0 flex-1 overflow-hidden">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,.pdf,.txt,.md,.json,.py,.ts,.tsx,.js,.rs,.cs,.log"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) void handleFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Attach image or file"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] transition-colors cursor-pointer shrink-0"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              {onOpenPromptLibrary && (
                <button
                  type="button"
                  onClick={() => onOpenPromptLibrary()}
                  title="Prompt Library (type / in composer)"
                  className="p-1.5 rounded-lg text-slate-400 hover:text-violet-200 hover:bg-violet-500/12 transition-colors cursor-pointer shrink-0"
                >
                  <BookText className="w-4 h-4" />
                </button>
              )}
              {voice.state === "recording" ? (
                <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-xl bg-rose-500/15 border border-rose-400/40 text-rose-200 text-[11px] font-mono shrink-0">
                  <span
                    className="w-2 h-2 rounded-full bg-rose-400 animate-pulse"
                    style={{ transform: `scale(${1 + voice.level * 0.55})` }}
                  />
                  <span>
                    {Math.floor(voice.elapsedSec / 60)}:
                    {String(voice.elapsedSec % 60).padStart(2, "0")}
                  </span>
                  <button
                    type="button"
                    onClick={() => voice.stop()}
                    title="Stop and transcribe"
                    className="px-1.5 py-0.2 rounded bg-rose-500 hover:bg-rose-400 text-white text-[10px] font-sans font-medium cursor-pointer"
                  >
                    Done
                  </button>
                  <button
                    type="button"
                    onClick={() => voice.cancel()}
                    title="Cancel recording (Esc)"
                    className="p-0.5 rounded hover:bg-white/10 text-rose-300 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : voice.state === "transcribing" ? (
                <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-xl bg-[#1a2234] border border-[#2f3d5d] text-[#9cb9ff] text-[11px] shrink-0">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Transcribing…</span>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => voice.toggle()}
                  title={
                    voice.status?.available
                      ? `Voice input (${voice.status.modelName || "Whisper"}) — click to dictate or hold ${formatShortcut("alt+Space")}`
                      : voice.status?.reason || "Voice input (local Whisper)"
                  }
                  className={`p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 ${
                    voice.status && !voice.status.available
                      ? "text-slate-600 hover:text-slate-400"
                      : "text-slate-400 hover:text-rose-200 hover:bg-rose-500/12"
                  }`}
                >
                  <Mic className="w-4 h-4" />
                </button>
              )}
              <span
                title={`@ skills & files · / templates · ${modelLabel}`}
                className="text-[11px] font-mono text-slate-500 truncate hidden @[260px]:inline pl-0.5"
              >
                @ files · / templates · {modelLabel}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isBusy ? (
                <>
                  {hasDraft && onInterruptAndSend && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => void triggerSend("interrupt")}
                      title={`Interrupt current step cleanly and send immediately (${formatShortcut("mod+Enter")})`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/35 text-amber-200 text-[11.5px] font-medium transition-colors cursor-pointer"
                    >
                      <Zap className="w-3.5 h-3.5 fill-current" />
                      <span className="hidden @[360px]:inline">Send now</span>
                    </button>
                  )}
                  {(onQueuePrompt || hasDraft) && (
                    <button
                      type="button"
                      disabled={disabled || !hasDraft}
                      onClick={() => void triggerSend("default")}
                      title="Add to editable queue (Enter) — edit or cancel until sent, runs automatically when idle"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#5b8cff] hover:bg-[#4b7df0] disabled:bg-[#1e2433] disabled:text-slate-500 text-white text-[12px] font-medium transition-colors cursor-pointer"
                    >
                      <ListPlus className="w-3.5 h-3.5" />
                      <span>Queue</span>
                      {hasDraft && <CornerDownLeft className="w-3 h-3 opacity-75" />}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onAbort}
                    title="Stop generation (Esc)"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 text-[12px] font-medium transition-colors cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    Stop
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  disabled={disabled || !hasDraft}
                  onClick={() => void triggerSend()}
                  title="Send message (Enter · Shift+Enter for new line)"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#5b8cff] hover:bg-[#4b7df0] disabled:bg-[#1e2433] disabled:text-slate-500 text-white text-[12.5px] font-medium transition-colors cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  Send
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
