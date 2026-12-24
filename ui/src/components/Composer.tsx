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
    <div className="@container shrink-0 px-3.5 @[540px]:px-7 pb-3.5 @[540px]:pb-4 pt-2 bg-canvas">
      <div className="studio-chat-column mx-auto relative">
        {aboveComposer}
        {isPlanMode && (
          <div className="mb-1.5 inline-flex items-center gap-1.5 text-meta text-ink-3">
            <Shield className="w-3 h-3" />
            <span>Plan Mode (Read-Only) · Shift+Tab to switch to Orchestrator</span>
          </div>
        )}
        {/* @ Mention popover */}
        {mentionSuggestions.length > 0 && (
          <div className="absolute bottom-full left-0 mb-2 w-full max-w-md rounded-2xl border border-line-medium bg-surface shadow-xl overflow-hidden z-40">
            <div className="px-3 py-1.5 border-b border-line text-meta text-ink-3">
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
                      ? "bg-accent/10 text-white"
                      : "hover:bg-white/[0.04] text-zinc-200"
                  }`}
                >
                  {item.kind === "smart" ? (
                    item.smartId === "terminal" ? (
                      <TerminalIcon className="w-3.5 h-3.5 text-ink-3 shrink-0" />
                    ) : item.smartId === "diff" ? (
                      <GitCompare className="w-3.5 h-3.5 text-ink-3 shrink-0" />
                    ) : item.smartId === "errors" ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-ink-3 shrink-0" />
                    ) : (
                      <Shield className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                    )
                  ) : item.kind === "skill" ? (
                    <Sparkles className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                  ) : (
                    <FileCode2 className="w-3.5 h-3.5 text-zinc-300 shrink-0" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="font-mono text-[12px] truncate">
                      {item.kind === "smart" ? `@${item.label}` : item.label}
                    </div>
                    <div className="text-meta text-ink-3 truncate">{item.sub}</div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* / Prompt Templates popover */}
        {mentionSuggestions.length === 0 && slashSuggestions.length > 0 && (
          <div className="absolute bottom-full left-0 mb-2 w-full max-w-lg rounded-2xl border border-line-medium bg-surface shadow-xl overflow-hidden z-40">
            <div className="px-3 py-1.5 border-b border-line flex items-center justify-between text-meta text-ink-3 font-medium">
              <span>Prompt Templates</span>
              {onOpenPromptLibrary && (
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onOpenPromptLibrary();
                  }}
                  className="normal-case font-medium text-ink-2 hover:text-white cursor-pointer"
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
                      ? "bg-accent/10 text-white"
                      : "hover:bg-white/[0.04] text-zinc-200"
                  }`}
                >
                  <BookText className="w-3.5 h-3.5 text-zinc-200 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[11.5px] text-zinc-200 shrink-0">
                        /{tpl.slug}
                      </span>
                      <span className="text-[12px] font-medium truncate">{tpl.title}</span>
                      <span className="text-caption px-1.5 py-0.2 rounded bg-white/[0.05] text-ink-2 shrink-0 ml-auto">
                        {tpl.category}
                      </span>
                    </div>
                    {tpl.description && (
                      <div className="text-meta text-ink-3 truncate mt-0.5">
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
          <div className="mb-2 rounded-xl border border-line-medium bg-surface overflow-hidden animate-msg-reveal">
            <div className="px-3 py-1.5 bg-surface border-b border-line-medium flex items-center justify-between gap-2 text-meta">
              <div className="flex items-center gap-1.5 text-zinc-300 min-w-0">
                <Clock className="w-3 h-3 text-ink-3 shrink-0" />
                <span className="font-medium">
                  Queued ({queuedPrompts.length})
                </span>
                <span className="text-ink-3 truncate hidden @[360px]:inline">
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
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-line-medium text-ink-2 hover:bg-elevated hover:text-ink text-meta font-medium cursor-pointer shrink-0"
                >
                  <Play className="w-2.5 h-2.5 fill-current" />
                  Resume
                </button>
              )}
            </div>
            <div className="divide-y divide-line max-h-52 overflow-y-auto">
              {queuedPrompts.map((item, idx) => {
                const isEditingThis = editingQueuedId === item.id;
                return (
                  <div
                    key={item.id}
                    className={`px-3 py-2 text-[12px] ${
                      isEditingThis ? "bg-elevated" : "hover:bg-white/[0.025]"
                    }`}
                  >
                    {isEditingThis ? (
                      <div className="space-y-2">
                        <div className="flex items-start gap-2">
                          <span className="font-mono text-caption px-1.5 py-0.5 rounded bg-elevated text-ink-2 shrink-0 mt-1">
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
                            className="flex-1 resize-none rounded-lg bg-canvas border border-line-strong px-2.5 py-1.5 text-[12.5px] text-zinc-100 focus:outline-none leading-relaxed"
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2 pl-8">
                          <span className="text-meta text-ink-3">
                            Enter to save · Shift+Enter new line · Esc to cancel
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={cancelInlineEdit}
                              className="px-2 py-0.5 rounded-md text-meta text-ink-2 hover:text-zinc-200 hover:bg-white/[0.06] cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={commitInlineEdit}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md bg-accent hover:bg-accent-hover text-accent-fg text-meta font-medium cursor-pointer"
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
                          <span className="font-mono text-caption px-1.5 py-0.5 rounded bg-elevated text-ink-2 shrink-0 mt-0.5">
                            #{idx + 1}
                          </span>
                          <span className="text-zinc-200 group-hover:text-white whitespace-pre-wrap break-words line-clamp-3 leading-snug flex-1">
                            {item.text || `${item.attachments.length} attachment(s)`}
                          </span>
                          {item.attachments.length > 0 && item.text && (
                            <span className="text-caption font-mono text-ink-3 shrink-0 mt-0.5">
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
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.04] hover:bg-white/[0.04] border border-line-medium text-ink-2 text-meta font-medium cursor-pointer transition-colors"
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
                              className="p-1 rounded-md text-ink-2 hover:text-white hover:bg-white/[0.07] cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                          )}
                          {onRemoveQueued && (
                            <button
                              type="button"
                              title="Remove from queue"
                              onClick={() => onRemoveQueued(item.id)}
                              className="p-1 rounded-md text-ink-2 hover:text-err hover:bg-white/[0.04] cursor-pointer"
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
          className={`rounded-2xl border bg-surface transition-colors ${
            isComposerDragOver
              ? "border-accent border-dashed"
              : "border-line-medium focus-within:border-line-strong"
          }`}
        >
          {dropNotice && (
            <div className="mx-3.5 mt-2.5 px-2.5 py-1 rounded-lg bg-white/[0.04] border border-line-medium text-ink-2 text-meta flex items-center justify-between gap-2">
              <span className="truncate">{dropNotice}</span>
              <button
                type="button"
                onClick={() => setDropNotice(null)}
                className="text-ink-3 hover:text-ink cursor-pointer shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {isComposerDragOver && (
            <div className="mx-3.5 mt-2.5 px-3 py-1.5 rounded-lg border border-dashed border-line-strong text-ink-2 text-[11.5px] flex items-center gap-2 pointer-events-none">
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
                  className="relative group flex items-center gap-2 pr-2 pl-1.5 py-1 rounded-lg bg-elevated border border-line-strong text-[11.5px] text-zinc-200"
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
                    className="text-ink-2 hover:text-err cursor-pointer"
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
            className="w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[14px] text-ink placeholder:text-ink-4 focus:outline-none leading-[1.6]"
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
                className="tb-icon"
              >
                <Paperclip className="w-4 h-4" />
              </button>
              {onOpenPromptLibrary && (
                <button
                  type="button"
                  onClick={() => onOpenPromptLibrary()}
                  title="Prompt Library (type / in composer)"
                  className="tb-icon"
                >
                  <BookText className="w-4 h-4" />
                </button>
              )}
              {voice.state === "recording" ? (
                <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-xl bg-white/[0.04] border border-line-medium text-ink-2 text-meta font-mono shrink-0">
                  <span
                    className="w-2 h-2 rounded-full bg-err animate-pulse"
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
                    className="px-1.5 rounded bg-err text-canvas text-meta font-sans font-medium cursor-pointer"
                  >
                    Done
                  </button>
                  <button
                    type="button"
                    onClick={() => voice.cancel()}
                    title="Cancel recording (Esc)"
                    className="p-0.5 rounded hover:bg-white/10 text-err cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ) : voice.state === "transcribing" ? (
                <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-xl bg-elevated border border-line-strong text-ink-2 text-meta shrink-0">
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
                      ? "text-ink-4 hover:text-ink-2"
                      : "text-ink-2 hover:text-ink-2 hover:bg-white/[0.04]"
                  }`}
                >
                  <Mic className="w-4 h-4" />
                </button>
              )}
              <span
                title={`@ skills & files · / templates · ${modelLabel}`}
                className="text-meta font-mono text-ink-3 truncate hidden @[260px]:inline pl-0.5"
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
                      className="btn-secondary"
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
                      className="btn-primary disabled:bg-elevated disabled:text-ink-4 disabled:opacity-100"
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
                    className="btn-secondary"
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
                  className="btn-primary disabled:bg-elevated disabled:text-ink-4 disabled:opacity-100"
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
