import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Brain,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  GitFork,
  RotateCcw,
  Sparkles,
  AlertTriangle,
  Cpu,
  ShieldCheck,
  Layers,
  Zap,
  FileText,
  Gauge,
  Clock,
  ArrowDown,
  ArrowUp,
  Minimize2,
  Loader2,
  CheckCircle2,
  Search,
  ChevronUp,
  X,
  Play,
  PauseCircle,
  Wrench,
} from "lucide-react";
import { searchChatMessages } from "../lib/chatExport";
import {
  computeTurnMetrics,
  formatCompactDurationSec,
  isShortReasoningSummary,
} from "../lib/turnMetrics";
import type { WatchdogMode } from "../lib/subagentWatchdog";
import {
  analyzeInterruptedTurn,
  buildContinueInterruptedPrompt,
  buildContinueOrphanUserPrompt,
  ContinuePromptPayload,
  formatInterruptedSummaryMeta,
  isAbortedError,
  isStudioContinueMessage,
} from "../lib/abortedResume";
import {
  AutoReviewUiState,
  OcAgent,
  OcMessageBundle,
  OcPart,
  OcPermissionRequest,
  OcQuestionRequest,
  OcReasoningPart,
  OcToolPart,
  ProjectInfo,
  SelectedModel,
  SessionStatus,
  SubagentLiveStats,
} from "../lib/types";
import {
  collectBackgroundTaskResults,
  collectChildSessionLabels,
  collectRunningBackgroundTasks,
  getBackgroundNoticesFromBundle,
  groupTurnParts,
  resolveBackgroundTaskParts,
} from "../lib/subagentTelemetry";
import { MarkdownView } from "./MarkdownView";
import { ToolCard } from "./ToolCard";
import { SubagentSwarmCard } from "./SubagentSwarmCard";
import { BackgroundWorkersDock } from "./BackgroundWorkersDock";
import { PermissionBanner } from "./PermissionBanner";
import { TargetPicker, TargetPickerProps } from "./TargetPicker";

/**
 * Claude-Code-grade silky streaming renderer:
 * Keeps a single persistent 60fps requestAnimationFrame loop (never torn down
 * on SSE delta arrival) with frame-rate-independent velocity easing so bursty
 * chunks from cloud or local models glide like liquid ink.
 */
const SmoothStreamingMarkdown: React.FC<{ text: string; isStreaming: boolean }> = ({
  text,
  isStreaming,
}) => {
  const [displayed, setDisplayed] = useState(text);
  const displayedFloatRef = useRef(text.length);
  const targetRef = useRef(text);
  const streamingRef = useRef(isStreaming);
  const rafRef = useRef<number>(0);
  const lastFrameRef = useRef<number>(0);

  targetRef.current = text;
  streamingRef.current = isStreaming;

  useEffect(() => {
    if (!isStreaming) {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = 0;
      }
      displayedFloatRef.current = text.length;
      setDisplayed(text);
      return;
    }

    if (text.length < displayedFloatRef.current) {
      displayedFloatRef.current = text.length;
      setDisplayed(text);
    }

    const tick = (ts: number) => {
      const target = targetRef.current;
      const cur = displayedFloatRef.current;
      const remaining = target.length - cur;

      if (remaining <= 0) {
        rafRef.current = 0;
        lastFrameRef.current = 0;
        return;
      }

      const dtSec = lastFrameRef.current
        ? Math.min(0.05, Math.max(0.004, (ts - lastFrameRef.current) / 1000))
        : 1 / 60;
      lastFrameRef.current = ts;

      // Smooth proportional velocity: calm ~95 chars/s for gentle trickle,
      // accelerating fluidly proportional to backlog so large bursts glide seamlessly.
      const charsPerSec = Math.max(95, Math.min(1800, 70 + remaining * 7.5));
      const nextFloat = Math.min(target.length, cur + charsPerSec * dtSec);
      const prevInt = Math.floor(cur);
      const nextInt = Math.ceil(nextFloat);
      displayedFloatRef.current = nextFloat;

      if (nextInt !== prevInt) {
        setDisplayed(target.slice(0, nextInt));
      }

      if (nextInt < target.length && streamingRef.current) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = 0;
        lastFrameRef.current = 0;
      }
    };

    if (!rafRef.current && displayedFloatRef.current < text.length) {
      lastFrameRef.current = 0;
      rafRef.current = requestAnimationFrame(tick);
    }
  }, [text, isStreaming]);

  useEffect(() => {
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const stillCatchingUp = displayed.length < text.length;

  return (
    <div className="relative">
      <MarkdownView text={displayed} isStreaming={isStreaming || stillCatchingUp} />
    </div>
  );
};

const ReasoningBlock: React.FC<{
  part: OcReasoningPart;
  isStreaming: boolean;
  providerID?: string;
}> = ({ part, isStreaming, providerID }) => {
  const [open, setOpen] = useState(false);
  const [liveSec, setLiveSec] = useState<string | null>(null);
  const start = part.time?.start;
  const end = part.time?.end;
  const activeThinking = isStreaming && !end;

  useEffect(() => {
    if (!activeThinking || !start) return;
    const startMs = start > 1e12 ? start : start * 1000;
    const update = () => {
      const s = Math.max(0.1, (Date.now() - startMs) / 1000);
      setLiveSec(s.toFixed(1));
    };
    update();
    const id = setInterval(update, 200);
    return () => clearInterval(id);
  }, [activeThinking, start]);

  const finalSecNum =
    start && end && end > start
      ? ((end > 1e12 ? end : end * 1000) - (start > 1e12 ? start : start * 1000)) / 1000
      : null;
  const finalSec =
    finalSecNum !== null && finalSecNum >= 0.05 ? finalSecNum.toFixed(1) : null;
  const isSummaryOnly = isShortReasoningSummary(part.text, providerID);

  const lastLinePreview = part.text
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-1)[0];

  return (
    <div
      className={`my-1 rounded-xl border overflow-hidden transition-all duration-200 ${
        activeThinking
          ? "border-violet-400/35 bg-gradient-to-b from-[#191529]/85 to-[#12101e]/85 shadow-[0_0_20px_rgba(167,139,250,0.08)]"
          : "border-white/[0.06] bg-[#11101a]/60 hover:border-violet-400/25 hover:bg-[#141220]/75"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left transition-colors cursor-pointer"
      >
        <Brain
          className={`w-3.5 h-3.5 shrink-0 ${
            activeThinking ? "text-violet-300 animate-pulse" : "text-violet-400/70"
          }`}
        />

        <div className="min-w-0 flex-1 flex items-center gap-2">
          <span
            className={`text-[11.5px] font-medium shrink-0 ${
              activeThinking ? "text-violet-200" : "text-slate-300/90"
            }`}
          >
            {activeThinking
              ? `Thinking${liveSec ? ` · ${liveSec}s` : "..."}`
              : finalSec
                ? `Thought ${finalSec}s`
                : "Thought"}
          </span>
          {!open && lastLinePreview && (
            <span className="text-[11px] text-slate-500 truncate italic">
              {lastLinePreview}
            </span>
          )}
        </div>

        {!isSummaryOnly && (
          <span
            title="Estimated tokens in visible reasoning text"
            className="font-mono text-[10.5px] tabular-nums text-violet-300/60 shrink-0"
          >
            ~{Math.max(1, Math.round(part.text.length / 4))} tok
          </span>
        )}

        {open ? (
          <ChevronDown className="w-3 h-3 text-slate-600 shrink-0" />
        ) : (
          <ChevronRight className="w-3 h-3 text-slate-600 shrink-0" />
        )}
      </button>

      {open && (
        <div className="px-3.5 py-2.5 border-t border-white/[0.06] bg-[#0c0b13]/75 text-[12px] leading-relaxed text-slate-300/85 whitespace-pre-wrap font-mono max-h-80 overflow-y-auto">
          {part.text}
        </div>
      )}
    </div>
  );
};

function formatNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}K`;
  return n.toLocaleString();
}

const ResponseStatsFooter: React.FC<{
  bundle: OcMessageBundle;
  isStreaming: boolean;
  isLocalProvider: boolean;
  prominent?: boolean;
}> = ({ bundle, isStreaming, isLocalProvider, prominent = false }) => {
  if (isStreaming) return null;
  const { info } = bundle;
  const tok = info.tokens;
  const completed = info.time?.completed;
  if (!tok && !completed) return null;

  const m = computeTurnMetrics(bundle);
  const hasSignificantToolTime = m.toolWallSec >= 0.5;
  const items: Array<{ key: string; node: React.ReactNode }> = [];

  if (m.showTokPerSec && m.tokPerSec !== null) {
    items.push({
      key: "tps",
      node: (
        <span
          title={
            m.modelSec !== null
              ? `Model generation speed: ${m.outputTokens + m.reasoningTokens} tokens in ${formatCompactDurationSec(m.modelSec)} (excluding tool execution)`
              : "Model generation speed"
          }
          className="inline-flex items-center gap-1 text-emerald-400/90"
        >
          <Gauge className="w-3 h-3 opacity-80" />
          {m.tokPerSec.toFixed(1)} tok/s
        </span>
      ),
    });
  }

  if (hasSignificantToolTime) {
    if (m.modelSec !== null && m.modelSec >= 0.1) {
      items.push({
        key: "model-dur",
        node: (
          <span
            title={
              m.totalSec !== null
                ? `Model time: ${formatCompactDurationSec(m.modelSec)} · Total turn: ${formatCompactDurationSec(m.totalSec)}`
                : "Model generation time"
            }
            className="inline-flex items-center gap-1 text-slate-400"
          >
            <Clock className="w-3 h-3 opacity-70" />
            {formatCompactDurationSec(m.modelSec)} model
          </span>
        ),
      });
    }
    items.push({
      key: "tool-dur",
      node: (
        <span
          title={`Wall-clock tool/subagent execution time across ${m.toolCount} call${m.toolCount === 1 ? "" : "s"}`}
          className="inline-flex items-center gap-1 text-sky-300/80"
        >
          <Wrench className="w-3 h-3 opacity-75" />
          {formatCompactDurationSec(m.toolWallSec)} tools
        </span>
      ),
    });
  } else if (m.totalSec !== null) {
    items.push({
      key: "dur",
      node: (
        <span className="inline-flex items-center gap-1 text-slate-400">
          <Clock className="w-3 h-3 opacity-70" />
          {formatCompactDurationSec(m.totalSec)}
        </span>
      ),
    });
  }

  if (m.inputTokens > 0) {
    items.push({
      key: "in",
      node: (
        <span className="inline-flex items-center gap-0.5 text-slate-400">
          <ArrowUp className="w-3 h-3 text-sky-400/80" />
          {formatNum(m.inputTokens)} in
        </span>
      ),
    });
  }
  if (m.outputTokens > 0) {
    items.push({
      key: "out",
      node: (
        <span className="inline-flex items-center gap-0.5 text-slate-400">
          <ArrowDown className="w-3 h-3 text-[#7aa2ff]/85" />
          {formatNum(m.outputTokens)} out
        </span>
      ),
    });
  }
  if (m.reasoningTokens > 0) {
    items.push({
      key: "think",
      node: (
        <span
          title="Reasoning tokens billed by the model"
          className="inline-flex items-center gap-1 text-violet-300/85"
        >
          <Brain className="w-3 h-3 opacity-80" />
          {formatNum(m.reasoningTokens)} think
        </span>
      ),
    });
  }
  if (m.cacheReadTokens > 0) {
    items.push({
      key: "cache",
      node: (
        <span
          title={
            m.cacheHitPct !== null
              ? `${m.cacheHitPct}% prompt cache hit`
              : "Cached prompt tokens"
          }
          className="inline-flex items-center gap-0.5 text-amber-300/80"
        >
          <Zap className="w-3 h-3 opacity-80" />
          {formatNum(m.cacheReadTokens)} cached
          {m.cacheHitPct !== null && m.cacheHitPct >= 20 ? ` (${m.cacheHitPct}%)` : ""}
        </span>
      ),
    });
  }
  if (typeof info.cost === "number" && info.cost > 0) {
    items.push({
      key: "cost",
      node: <span className="text-slate-400">${info.cost.toFixed(4)}</span>,
    });
  } else if (isLocalProvider) {
    items.push({
      key: "local",
      node: <span className="text-slate-500">Local GPU</span>,
    });
  }
  if (info.finish && info.finish !== "stop" && info.finish !== "tool-calls") {
    items.push({
      key: "finish",
      node: <span className="text-amber-300/80">{info.finish}</span>,
    });
  }

  if (items.length === 0) return null;

  return (
    <div
      className={
        prominent
          ? "mt-2.5 inline-flex items-center flex-wrap gap-x-2 gap-y-1 px-2.5 py-1 rounded-lg bg-[#10131c]/80 border border-white/[0.06] text-[10.5px] font-mono tabular-nums"
          : "mt-1 flex items-center flex-wrap gap-x-2 gap-y-0.5 px-1 text-[10.5px] font-mono tabular-nums opacity-65 hover:opacity-100 transition-opacity"
      }
    >
      {items.map((item, i) => (
        <React.Fragment key={item.key}>
          {i > 0 && <span className="text-slate-700 select-none">·</span>}
          {item.node}
        </React.Fragment>
      ))}
    </div>
  );
};

const PromptProcessingPill: React.FC<{ startTime?: number }> = ({ startTime }) => {
  const [elapsed, setElapsed] = useState("0.0");

  useEffect(() => {
    const baseMs = startTime
      ? startTime > 1e12
        ? startTime
        : startTime * 1000
      : Date.now();
    const tick = () => {
      setElapsed(Math.max(0, (Date.now() - baseMs) / 1000).toFixed(1));
    };
    tick();
    const id = setInterval(tick, 150);
    return () => clearInterval(id);
  }, [startTime]);

  return (
    <div className="inline-flex items-center gap-2.5 text-[12.5px] text-slate-300 py-1.5 px-3.5 rounded-full bg-[#131826] border border-[#27324b]">
      <span className="relative flex h-2 w-2">
        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-400 opacity-75" />
        <span className="relative inline-flex rounded-full h-2 w-2 bg-sky-400" />
      </span>
      <span className="font-medium">Processing prompt...</span>
      <span className="font-mono text-[11px] text-slate-400">{elapsed}s</span>
    </div>
  );
};

const CompactingBanner: React.FC<{
  fromTokens?: number;
  willAutoResume?: boolean;
  startTime?: number;
}> = ({ fromTokens = 0, willAutoResume = false, startTime }) => {
  const [elapsed, setElapsed] = useState("0.0");

  useEffect(() => {
    const baseMs = startTime
      ? startTime > 1e12
        ? startTime
        : startTime * 1000
      : Date.now();
    const tick = () => {
      setElapsed(Math.max(0, (Date.now() - baseMs) / 1000).toFixed(1));
    };
    tick();
    const id = setInterval(tick, 150);
    return () => clearInterval(id);
  }, [startTime]);

  return (
    <div className="my-4 rounded-2xl border border-emerald-400/35 bg-gradient-to-r from-emerald-950/35 via-[#101925]/90 to-sky-950/25 px-4 py-3 shadow-[0_0_24px_rgba(16,185,129,0.09)] animate-msg-reveal">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center shrink-0">
            <Loader2 className="w-3.5 h-3.5 text-emerald-300 animate-spin" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[12.5px] font-semibold text-emerald-100">
              <span>Compacting conversation context…</span>
              {fromTokens > 0 && (
                <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-400/25 text-emerald-200 tabular-nums">
                  {formatNum(fromTokens)} tok
                </span>
              )}
            </div>
            <div className="text-[11px] text-emerald-200/70">
              {willAutoResume
                ? "Deep summary in progress — agent will automatically resume right after"
                : "Compressing history into a fresh summary so context stays fast and sharp"}
            </div>
          </div>
        </div>
        <span className="font-mono text-[11px] text-emerald-300/85 tabular-nums shrink-0">
          {elapsed}s
        </span>
      </div>
      <div className="mt-2.5 h-1 rounded-full bg-emerald-950/70 overflow-hidden">
        <div className="h-full w-2/5 rounded-full bg-gradient-to-r from-emerald-400/80 via-sky-400/90 to-emerald-400/80 animate-pulse" />
      </div>
    </div>
  );
};

const CompactionSummaryCard: React.FC<{
  bundle: OcMessageBundle;
  isStreaming: boolean;
  fromTokens?: number;
  willAutoResume?: boolean;
  onContinue?: () => void;
}> = ({ bundle, isStreaming, fromTokens = 0, willAutoResume = false, onContinue }) => {
  const [expanded, setExpanded] = useState(false);

  const summaryText = bundle.parts
    .filter((p): p is { type: "text"; text: string; id: string; sessionID: string; messageID: string } => p.type === "text" && !p.ignored)
    .map((p) => p.text)
    .join("\n\n")
    .trim();

  const tok = bundle.info.tokens;
  const inputSum = (tok?.input || 0) + (tok?.cache?.read || 0);
  const beforeTokens = fromTokens > 0 ? fromTokens : inputSum;
  const outTok = tok?.output ?? 0;
  const afterTokens: number =
    outTok > 0
      ? outTok
      : summaryText
        ? Math.max(100, Math.round(summaryText.length / 4))
        : 0;
  const savedPct =
    beforeTokens > 0 && afterTokens > 0 && beforeTokens > afterTokens
      ? Math.round(((beforeTokens - afterTokens) / beforeTokens) * 100)
      : null;

  const compactionError =
    bundle.info.error?.data?.message ||
    bundle.info.error?.message ||
    bundle.info.error?.name ||
    null;

  if (isStreaming) {
    return (
      <CompactingBanner
        fromTokens={beforeTokens}
        willAutoResume={willAutoResume}
        startTime={bundle.info.time?.created}
      />
    );
  }

  if (compactionError) {
    const rawBody = (bundle.info.error?.data as { responseBody?: string } | undefined)?.responseBody;
    const isAborted = isAbortedError(bundle.info.error);
    return (
      <div
        className={`my-5 rounded-2xl border overflow-hidden animate-msg-reveal ${
          isAborted
            ? "border-amber-500/35 bg-amber-950/20"
            : "border-rose-500/35 bg-rose-950/20"
        }`}
      >
        <div className="px-3.5 py-2.5 flex items-start gap-2.5">
          {isAborted ? (
            <PauseCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`text-[12px] font-semibold ${
                  isAborted ? "text-amber-200" : "text-rose-200"
                }`}
              >
                {isAborted ? "Context Compaction Aborted" : "Context Compaction Failed"}
              </span>
              {bundle.info.modelID && (
                <span
                  className={`font-mono text-[10px] ${
                    isAborted ? "text-amber-300/65" : "text-rose-300/65"
                  }`}
                >
                  {bundle.info.modelID}
                </span>
              )}
            </div>
            <div
              className={`text-[11.5px] break-words ${
                isAborted ? "text-amber-200/90" : "text-rose-200/90"
              }`}
            >
              {compactionError}
            </div>
            {rawBody && (
              <div className="font-mono text-[10.5px] text-rose-300/75 bg-rose-950/40 border border-rose-500/20 rounded-lg px-2.5 py-1.5 break-all max-h-24 overflow-y-auto">
                {rawBody}
              </div>
            )}
          </div>
          {onContinue && (
            <button
              type="button"
              onClick={onContinue}
              title="Continue interrupted work"
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#5b8cff]/18 hover:bg-[#5b8cff]/28 border border-[#5b8cff]/45 text-[12px] font-medium text-[#d7e5ff] transition-colors cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              Continue
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="my-5 rounded-2xl border border-emerald-500/25 bg-[#0e161b]/80 overflow-hidden animate-msg-reveal">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-emerald-500/[0.04] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-[12px] font-semibold text-emerald-200">
            Context Compacted
          </span>
          {beforeTokens > 0 && afterTokens > 0 ? (
            <span className="font-mono text-[10.5px] px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/25 text-emerald-300 tabular-nums">
              {formatNum(beforeTokens)} → ~{formatNum(afterTokens)}
              {savedPct !== null ? ` (−${savedPct}%)` : ""}
            </span>
          ) : afterTokens > 0 ? (
            <span className="font-mono text-[10.5px] px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-400/25 text-emerald-300 tabular-nums">
              ~{formatNum(afterTokens)} tok summary
            </span>
          ) : null}
          {bundle.info.modelID && (
            <span className="font-mono text-[10px] text-slate-500 truncate">
              {bundle.info.modelID}
            </span>
          )}
        </div>
        <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-400 hover:text-slate-200 shrink-0">
          <Minimize2 className="w-3 h-3" />
          <span>{expanded ? "Hide" : "Summary"}</span>
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
        </span>
      </button>

      {expanded && summaryText && (
        <div className="px-4 py-3 border-t border-emerald-500/15 bg-[#0b1015]/85 max-h-80 overflow-y-auto">
          <MarkdownView text={summaryText} />
        </div>
      )}
    </div>
  );
};

interface ChatStreamProps {
  messages: OcMessageBundle[];
  isLoading?: boolean;
  isBusy: boolean;
  isCompacting?: boolean;
  compactingFromTokens?: number;
  compactingAutoResume?: boolean;
  sessionStatus?: SessionStatus | null;
  activeMachineName: string;
  activeProject: ProjectInfo | null;
  selectedModel: SelectedModel | null;
  targetPicker?: Omit<TargetPickerProps, "variant" | "compact" | "hasMessages">;
  mcpCount: number;
  skillsCount: number;
  permissions: OcPermissionRequest[];
  permissionReviews?: Record<string, AutoReviewUiState>;
  questions: OcQuestionRequest[];
  onReplyPermission: (
    id: string,
    reply: "once" | "always" | "reject",
    message?: string
  ) => Promise<void>;
  onSaveProjectAllowRule?: (perm: OcPermissionRequest, pattern: string) => Promise<void>;
  onReplyQuestion: (id: string, answers: string[][]) => Promise<void>;
  onRejectQuestion: (id: string) => Promise<void>;
  onForkAt: (messageId: string) => void;
  onRevertTo: (messageId: string) => void;
  onQuickPrompt: (text: string) => void;
  onContinueInterrupted?: (payload: ContinuePromptPayload) => void;
  wasRecentlyAborted?: boolean;
  searchOpen?: boolean;
  onCloseSearch?: () => void;
  agents?: OcAgent[];
  subagentLiveById?: Record<string, SubagentLiveStats>;
  onLoadChildTrace?: (childSessionId: string) => Promise<OcMessageBundle[]>;
  onAbortSubagent?: (childSessionId: string, reason?: string) => void;
  watchdogMode?: WatchdogMode;
  onCycleWatchdogMode?: () => void;
}

const STARTER_PROMPTS = [
  {
    title: "Audit Project Architecture",
    desc: "Map files, entrypoints, dependencies, and top risks",
    prompt:
      "Inspect this project's architecture, key entrypoints, and test suite. Give me a crisp summary of the codebase and top 3 high-impact improvements.",
  },
  {
    title: "Run Tests & Diagnose Failures",
    desc: "Run the project's test suite and pinpoint root causes",
    prompt:
      "Run the project's test suite and typecheck. Report exact results and diagnose any warnings or failures.",
  },
  {
    title: "Review Recent Git Diff",
    desc: "Check staged/unstaged changes for bugs and edge cases",
    prompt:
      "Check `git status` and `git diff` in this project. Review the changes for bugs, security issues, and missing tests.",
  },
  {
    title: "Plan a New Feature",
    desc: "Design a clean step-by-step implementation spec first",
    prompt:
      "Let's plan a new feature before writing code. Ask me 2-3 targeted questions about requirements and constraints, then propose a concrete plan.",
  },
];

export const ChatStream: React.FC<ChatStreamProps> = ({
  messages,
  isLoading = false,
  isBusy,
  isCompacting = false,
  compactingFromTokens = 0,
  compactingAutoResume = false,
  sessionStatus,
  activeMachineName,
  activeProject,
  selectedModel,
  targetPicker,
  mcpCount,
  skillsCount,
  permissions,
  permissionReviews,
  questions,
  onReplyPermission,
  onSaveProjectAllowRule,
  onReplyQuestion,
  onRejectQuestion,
  onForkAt,
  onRevertTo,
  onQuickPrompt,
  onContinueInterrupted,
  wasRecentlyAborted = false,
  searchOpen = false,
  onCloseSearch,
  agents,
  subagentLiveById,
  onLoadChildTrace,
  onAbortSubagent,
  watchdogMode = "auto",
  onCycleWatchdogMode,
}) => {
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const stickToBottom = useRef(true);

  const matchedMsgIds = useMemo(
    () => (searchOpen ? searchChatMessages(messages, searchQuery) : []),
    [searchOpen, messages, searchQuery]
  );
  const matchedMsgSet = useMemo(() => new Set(matchedMsgIds), [matchedMsgIds]);
  // Background subagent completion notices (engine-injected synthetic user messages)
  const backgroundTaskResults = useMemo(() => collectBackgroundTaskResults(messages), [messages]);
  const runningBackgroundTasks = useMemo(
    () => collectRunningBackgroundTasks(messages, backgroundTaskResults),
    [messages, backgroundTaskResults]
  );
  const childSessionLabels = useMemo(() => collectChildSessionLabels(messages), [messages]);
  // Requests from still-running background workers live in the sticky dock (next to
  // the worker that is blocked); everything else stays in the regular banner.
  const { dockPermissions, mainPermissions, dockQuestions, mainQuestions } = useMemo(() => {
    const bgIds = new Set(
      runningBackgroundTasks.map((t) => t.childSessionId).filter((x): x is string => Boolean(x))
    );
    return {
      dockPermissions: permissions.filter((p) => bgIds.has(p.sessionID)),
      mainPermissions: permissions.filter((p) => !bgIds.has(p.sessionID)),
      dockQuestions: questions.filter((q) => bgIds.has(q.sessionID)),
      mainQuestions: questions.filter((q) => !bgIds.has(q.sessionID)),
    };
  }, [permissions, questions, runningBackgroundTasks]);
  const activeMatchId =
    matchedMsgIds.length > 0 ? matchedMsgIds[activeMatchIdx % matchedMsgIds.length] : null;

  useEffect(() => {
    if (searchOpen) {
      window.setTimeout(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }, 0);
    } else {
      setSearchQuery("");
      setActiveMatchIdx(0);
    }
  }, [searchOpen]);

  useEffect(() => {
    setActiveMatchIdx(0);
  }, [searchQuery]);

  useEffect(() => {
    if (!searchOpen || !activeMatchId) return;
    const target = contentRef.current?.querySelector<HTMLElement>(
      `[data-msg-id="${CSS.escape(activeMatchId)}"]`
    );
    if (target) {
      stickToBottom.current = false;
      target.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [searchOpen, activeMatchId]);

  const handleScroll = () => {
    const el = scrollerRef.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    stickToBottom.current = dist < 140;
  };

  useEffect(() => {
    if (stickToBottom.current) {
      bottomRef.current?.scrollIntoView({ behavior: isBusy ? "auto" : "smooth" });
    }
  }, [messages, permissions.length, questions.length, isBusy]);

  // Smoothly keep the latest streamed line in view as SmoothStreamingMarkdown expands at 60fps
  useEffect(() => {
    const contentEl = contentRef.current;
    const scrollEl = scrollerRef.current;
    if (!contentEl || !scrollEl || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => {
      if (stickToBottom.current) {
        scrollEl.scrollTop = scrollEl.scrollHeight;
      }
    });
    ro.observe(contentEl);
    return () => ro.disconnect();
  }, [messages.length > 0]);

  const extractCopyText = (parts: OcPart[]) =>
    parts
      .filter(
        (p): p is { type: "text"; text: string; id: string; sessionID: string; messageID: string } =>
          p.type === "text"
      )
      .map((p) => p.text)
      .join("\n\n");

  if (messages.length === 0 && isLoading) {
    return (
      <div className="@container studio-chat-canvas flex-1 min-w-0 flex items-center justify-center">
        <div className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-[#131722]/90 border border-[#232b3e] text-[12.5px] text-slate-300 shadow-lg">
          <Loader2 className="w-4 h-4 text-[#7aa2ff] animate-spin shrink-0" />
          <span>Loading chat…</span>
        </div>
      </div>
    );
  }

  if (messages.length === 0) {
    return (
      <div className="@container studio-chat-canvas flex-1 min-w-0 overflow-y-auto overflow-x-hidden px-4 @[540px]:px-6 py-8 @[540px]:py-10 flex flex-col items-center justify-center">
        <div className="max-w-2xl w-full min-w-0 space-y-6">
          <div className="space-y-3">
            {targetPicker ? (
              <TargetPicker {...targetPicker} variant="hero" hasMessages={false} />
            ) : (
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#151a26] border border-[#252f45] text-[11.5px] text-[#8ab0ff] font-mono max-w-full">
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {activeMachineName} · {activeProject ? activeProject.name : "General Chat"}
                </span>
              </div>
            )}
            <h1 className="text-xl @[520px]:text-2xl font-semibold tracking-tight text-slate-100 break-words">
              {activeProject ? `Working in ${activeProject.name}` : "What can I help you with?"}
            </h1>
            <p className="text-[13px] @[520px]:text-[13.5px] text-slate-400 leading-relaxed break-words">
              {activeProject
                ? `Agent runtime attached to ${activeProject.path} on ${activeMachineName} — ready for file edits, git diffs, and tool execution.`
                : `General chat on ${activeMachineName} (no folder attached) — switch device or pick any project folder above whenever you want file edits and git diffs.`}
            </p>
          </div>

          <div className="grid grid-cols-2 @[580px]:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-2xl bg-[#12151d] border border-[#1f2532] min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <Cpu className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> Model
              </div>
              <div className="mt-1 text-[12px] font-mono text-slate-200 truncate">
                {selectedModel?.modelID || "Not selected"}
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-[#12151d] border border-[#1f2532] min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <Layers className="w-3.5 h-3.5 text-[#7aa2ff] shrink-0" /> MCP &amp; Skills
              </div>
              <div className="mt-1 text-[12px] font-mono text-slate-200 truncate">
                {mcpCount} MCP · {skillsCount} Skills
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-[#12151d] border border-[#1f2532] min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" /> Optimization
              </div>
              <div className="mt-1 text-[12px] font-mono text-slate-200 truncate">
                Auto-Compact · Queue
              </div>
            </div>
            <div className="p-3 rounded-2xl bg-[#12151d] border border-[#1f2532] min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <ShieldCheck className="w-3.5 h-3.5 text-violet-400 shrink-0" /> Safety Guard
              </div>
              <div className="mt-1 text-[12px] font-mono text-slate-200 truncate">
                Active Boundaries
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 @[520px]:grid-cols-2 gap-2.5">
            {STARTER_PROMPTS.map((item) => (
              <button
                key={item.title}
                type="button"
                onClick={() => onQuickPrompt(item.prompt)}
                className="group text-left p-3.5 rounded-2xl bg-[#11141b] hover:bg-[#161b26] border border-[#1f2533] hover:border-[#323e57] transition-all cursor-pointer"
              >
                <div className="text-[13px] font-medium text-slate-100 group-hover:text-white">
                  {item.title}
                </div>
                <div className="mt-1 text-[12px] text-slate-400 leading-snug">{item.desc}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={scrollerRef}
      onScroll={handleScroll}
      className="@container studio-chat-canvas flex-1 min-w-0 overflow-y-auto overflow-x-hidden px-3.5 @[540px]:px-7 py-5 @[540px]:py-6 relative"
    >
      {searchOpen && (
        <div className="sticky top-0 z-30 mb-3 flex justify-end pointer-events-none">
          <div className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[#131724]/95 backdrop-blur-md border border-[#303b54] shadow-2xl shadow-black/70 max-w-sm w-full">
            <Search className="w-3.5 h-3.5 text-[#7aa2ff] shrink-0" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  onCloseSearch?.();
                } else if (e.key === "Enter" && matchedMsgIds.length > 0) {
                  e.preventDefault();
                  setActiveMatchIdx((i) =>
                    e.shiftKey
                      ? (i - 1 + matchedMsgIds.length) % matchedMsgIds.length
                      : (i + 1) % matchedMsgIds.length
                  );
                }
              }}
              placeholder="Find in chat…"
              className="flex-1 min-w-0 bg-transparent text-[12.5px] text-slate-100 placeholder:text-slate-500 focus:outline-none"
            />
            {searchQuery.trim() && (
              <span className="font-mono text-[10.5px] text-slate-400 shrink-0 px-1">
                {matchedMsgIds.length > 0
                  ? `${(activeMatchIdx % matchedMsgIds.length) + 1}/${matchedMsgIds.length}`
                  : "0/0"}
              </span>
            )}
            <button
              type="button"
              disabled={matchedMsgIds.length === 0}
              onClick={() =>
                setActiveMatchIdx(
                  (i) => (i - 1 + matchedMsgIds.length) % matchedMsgIds.length
                )
              }
              title="Previous match (Shift+Enter)"
              className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.07] disabled:opacity-35 cursor-pointer"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={matchedMsgIds.length === 0}
              onClick={() => setActiveMatchIdx((i) => (i + 1) % matchedMsgIds.length)}
              title="Next match (Enter)"
              className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.07] disabled:opacity-35 cursor-pointer"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onCloseSearch?.()}
              title="Close search (Esc)"
              className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.07] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
      <div ref={contentRef} className="studio-chat-column studio-chat-messages mx-auto min-w-0">
        {messages.map((bundle, idx) => {
          const prev = idx > 0 ? messages[idx - 1] : null;
          const isUser = bundle.info.role === "user";
          const isLast = idx === messages.length - 1;
          const streamingThisMsg =
            isLast && isBusy && !bundle.info.time?.completed && !bundle.info.error;
          const visibleParts = bundle.parts.filter(
            (p) =>
              p.type === "text" ||
              p.type === "reasoning" ||
              p.type === "tool" ||
              p.type === "file" ||
              p.type === "patch"
          );

          // Render synthetic compaction trigger cleanly (skip if next message is already the CompactionSummaryCard)
          const isCompactionTrigger =
            isUser &&
            visibleParts.length === 0 &&
            bundle.parts.some((p) => p.type === "compaction");
          if (isCompactionTrigger) {
            const nextBundle = idx < messages.length - 1 ? messages[idx + 1] : null;
            const nextIsSummary =
              nextBundle?.info.role === "assistant" &&
              (nextBundle.info.summary === true ||
                nextBundle.info.agent === "compaction" ||
                nextBundle.info.mode === "compaction");
            if (nextIsSummary) return null;
            return (
              <div key={bundle.info.id} className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-gradient-to-r from-transparent via-emerald-500/30 to-transparent" />
                <span className="text-[10.5px] font-mono text-emerald-400/80 tracking-wide uppercase">
                  Context Compacted
                </span>
                <div className="h-px flex-1 bg-gradient-to-r from-transparent via-emerald-500/30 to-transparent" />
              </div>
            );
          }

          const isSearchMatch = matchedMsgSet.has(bundle.info.id);
          const isActiveSearchMatch = activeMatchId === bundle.info.id;

          if (isUser) {
            const bgNotices = getBackgroundNoticesFromBundle(bundle);
            if (bgNotices) {
              return (
                <div
                  key={bundle.info.id}
                  data-msg-id={bundle.info.id}
                  className="my-3 flex flex-col items-center gap-1 animate-msg-reveal"
                >
                  {bgNotices.map((n) => (
                    <span
                      key={`${bundle.info.id}-${n.taskId}`}
                      title={n.taskId}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#131a2a]/90 border text-[10.5px] font-mono max-w-[90%] truncate ${
                        n.state === "error"
                          ? "border-rose-500/40 text-rose-300"
                          : "border-emerald-500/30 text-emerald-300/90"
                      }`}
                    >
                      {n.state === "error" ? "✕" : "↩"}{" "}
                      {n.summary || (n.state === "error" ? "Background task failed" : "Background task completed")}
                    </span>
                  ))}
                </div>
              );
            }
            if (isStudioContinueMessage(bundle)) {
              return (
                <div
                  key={bundle.info.id}
                  data-msg-id={bundle.info.id}
                  className="group my-4 flex items-center gap-3 animate-msg-reveal"
                >
                  <div className="h-px flex-1 bg-gradient-to-r from-transparent via-[#5b8cff]/30 to-transparent" />
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#131a2a]/90 border border-[#2a3958]/70 text-[10.5px] font-mono text-[#9cb9ff] shrink-0">
                    <Play className="w-2.5 h-2.5 fill-current" />
                    Continued interrupted work
                  </span>
                  <div className="h-px flex-1 bg-gradient-to-r from-transparent via-[#5b8cff]/30 to-transparent" />
                  <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                    <button
                      type="button"
                      title="Fork from here"
                      onClick={() => onForkAt(bundle.info.id)}
                      className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <GitFork className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title="Revert to before this message"
                      onClick={() => onRevertTo(bundle.info.id)}
                      className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-amber-300 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            }

            const hasNonSyntheticUserPart = visibleParts.some(
              (p) => p.type !== "text" || (!p.synthetic && !p.ignored)
            );
            const userRenderParts = hasNonSyntheticUserPart
              ? visibleParts.filter((p) => p.type !== "text" || (!p.synthetic && !p.ignored))
              : visibleParts;

            return (
              <div
                key={bundle.info.id}
                data-msg-id={bundle.info.id}
                className={`group flex justify-end animate-msg-reveal ${idx > 0 ? "mt-7" : ""}`}
              >
                <div
                  className={`max-w-[84%] rounded-2xl rounded-tr-md bg-[#171f31]/95 border px-4 py-2.5 shadow-[0_2px_12px_rgba(0,0,0,0.22)] transition-shadow ${
                    isActiveSearchMatch
                      ? "border-[#7aa2ff] ring-2 ring-[#5b8cff]/55"
                      : isSearchMatch
                        ? "border-amber-400/60 ring-1 ring-amber-400/35"
                        : "border-[#283652]/85"
                  }`}
                >
                  {userRenderParts.map((part) => {
                    if (part.type === "text") {
                      return (
                        <div
                          key={part.id}
                          className="text-[14px] leading-relaxed text-slate-100 whitespace-pre-wrap break-words"
                        >
                          {part.text}
                        </div>
                      );
                    }
                    if (part.type === "file") {
                      const isImg = typeof part.mime === "string" && part.mime.startsWith("image/");
                      return isImg ? (
                        <img
                          key={part.id}
                          src={String(part.url)}
                          alt={String(part.filename || "attachment")}
                          className="mt-2 max-h-56 rounded-xl border border-[#324264]"
                        />
                      ) : (
                        <div
                          key={part.id}
                          className="mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#111725] text-[11.5px] font-mono text-slate-300"
                        >
                          <FileText className="w-3.5 h-3.5 text-[#7aa2ff]" />
                          {String(part.filename || "file")}
                        </div>
                      );
                    }
                    return null;
                  })}
                  <div className="mt-1.5 flex items-center justify-end gap-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      type="button"
                      title="Fork from here"
                      onClick={() => onForkAt(bundle.info.id)}
                      className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <GitFork className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      title="Revert to before this message"
                      onClick={() => onRevertTo(bundle.info.id)}
                      className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-amber-300 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            );
          }

          // Assistant turn
          const isCompactionSummary =
            bundle.info.summary === true ||
            bundle.info.agent === "compaction" ||
            bundle.info.mode === "compaction";

          if (isCompactionSummary) {
            const canContinueCompaction = Boolean(
              bundle.info.error &&
                isLast &&
                !isBusy &&
                !isCompacting &&
                sessionStatus?.type !== "retry" &&
                onContinueInterrupted
            );
            return (
              <CompactionSummaryCard
                key={bundle.info.id}
                bundle={bundle}
                isStreaming={streamingThisMsg}
                fromTokens={isLast ? compactingFromTokens : 0}
                willAutoResume={isLast && compactingAutoResume}
                onContinue={
                  canContinueCompaction && onContinueInterrupted
                    ? () =>
                        onContinueInterrupted(
                          buildContinueInterruptedPrompt({
                            messageId: bundle.info.id,
                            kind: isAbortedError(bundle.info.error) ? "aborted" : "error",
                            errorText:
                              bundle.info.error?.data?.message ||
                              bundle.info.error?.message ||
                              bundle.info.error?.name ||
                              "Compaction interrupted",
                            completedTools: [],
                            editedFiles: [],
                            interruptedTools: [],
                            partialTextTail: "",
                            hasCompletedWork: true,
                            originalUserPromptPreview: "",
                            assistantAgent: bundle.info.agent,
                          })
                        )
                    : undefined
                }
              />
            );
          }
          const isContinuation =
            !isCompactionSummary &&
            prev?.info.role === "assistant" &&
            prev.info.summary !== true &&
            prev.info.agent !== "compaction" &&
            prev.info.modelID === bundle.info.modelID &&
            prev.info.agent === bundle.info.agent &&
            prev.info.variant === bundle.info.variant;
          const hasTextAnswer = visibleParts.some(
            (p) => p.type === "text" && !p.ignored && p.text.trim().length > 0
          );
          const isToolOnlyStep = !hasTextAnswer && !isCompactionSummary;
          const nextMsg = idx < messages.length - 1 ? messages[idx + 1] : null;
          const isEndOfAssistantRun = !nextMsg || nextMsg.info.role === "user";

          const errorMsg =
            bundle.info.error?.data?.message ||
            bundle.info.error?.message ||
            bundle.info.error?.name;
          const interruptedSummary = analyzeInterruptedTurn(messages, idx);
          const turnAbortedFlag = Boolean(
            bundle.info.error || interruptedSummary?.kind === "aborted"
          );
          const canContinueThisTurn = Boolean(
            interruptedSummary &&
              isLast &&
              !isBusy &&
              !isCompacting &&
              sessionStatus?.type !== "retry" &&
              onContinueInterrupted
          );
          const interruptedMeta = interruptedSummary
            ? formatInterruptedSummaryMeta(interruptedSummary)
            : "";

          return (
            <div
              key={bundle.info.id}
              data-msg-id={bundle.info.id}
              className={`group animate-msg-reveal rounded-xl transition-all ${
                isContinuation ? "mt-2" : idx > 0 ? "mt-6" : ""
              } ${
                isActiveSearchMatch
                  ? "ring-2 ring-[#5b8cff]/55 bg-[#5b8cff]/[0.06] px-2.5 py-2 -mx-2.5"
                  : isSearchMatch
                    ? "ring-1 ring-amber-400/40 bg-amber-400/[0.04] px-2.5 py-2 -mx-2.5"
                    : ""
              }`}
            >
              {!isContinuation && (
                <div className="flex items-center justify-between text-[11px] text-slate-500 px-0.5 mb-2">
                  <div className="flex items-center gap-1.5 font-mono">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#6f9bff]/80 shrink-0" />
                    <span className="text-slate-200 font-semibold">
                      {isCompactionSummary
                        ? "Context Summary"
                        : bundle.info.modelID || "Assistant"}
                    </span>
                    {bundle.info.agent && !isCompactionSummary && (
                      <>
                        <span className="text-slate-700">·</span>
                        <span className="text-slate-400">{bundle.info.agent}</span>
                      </>
                    )}
                    {bundle.info.variant && (
                      <>
                        <span className="text-slate-700">·</span>
                        <span className="text-violet-300/85">{bundle.info.variant}</span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      type="button"
                      title="Copy response"
                      onClick={() => {
                        const txt = extractCopyText(bundle.parts);
                        navigator.clipboard?.writeText(txt).then(() => {
                          setCopiedMsgId(bundle.info.id);
                          setTimeout(() => setCopiedMsgId(null), 1400);
                        });
                      }}
                      className="p-1 rounded-lg hover:bg-white/[0.06] text-slate-400 hover:text-white cursor-pointer"
                    >
                      {copiedMsgId === bundle.info.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      title="Fork session here"
                      onClick={() => onForkAt(bundle.info.id)}
                      className="p-1 rounded-lg hover:bg-white/[0.06] text-slate-400 hover:text-white cursor-pointer"
                    >
                      <GitFork className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              <div
                className={
                  isToolOnlyStep || (isContinuation && !hasTextAnswer)
                    ? "pl-3.5 ml-0.5 border-l-2 border-[#1d2538] space-y-1.5"
                    : "pl-0.5 space-y-2"
                }
              >
                {groupTurnParts(visibleParts).map((unit, uIdx, allUnits) => {
                  const isLastUnit = uIdx === allUnits.length - 1;
                  if (unit.kind === "subagent-group") {
                    const bg = resolveBackgroundTaskParts(unit.parts, backgroundTaskResults);
                    return (
                      <SubagentSwarmCard
                        key={unit.id}
                        parts={bg.parts}
                        subagentLiveById={subagentLiveById}
                        agents={agents}
                        turnCompleted={!streamingThisMsg && bg.backgroundRunning === 0}
                        turnAborted={turnAbortedFlag}
                        onLoadChildTrace={onLoadChildTrace}
                        onAbortSubagent={onAbortSubagent}
                        watchdogMode={watchdogMode}
                        onCycleWatchdogMode={onCycleWatchdogMode}
                      />
                    );
                  }
                  const part = unit.part;
                  if (part.type === "reasoning") {
                    return (
                      <ReasoningBlock
                        key={part.id}
                        part={part as OcReasoningPart}
                        isStreaming={streamingThisMsg}
                        providerID={bundle.info.providerID}
                      />
                    );
                  }
                  if (part.type === "tool") {
                    return (
                      <ToolCard
                        key={part.id}
                        part={part as OcToolPart}
                        turnCompleted={!streamingThisMsg}
                        turnAborted={turnAbortedFlag}
                      />
                    );
                  }
                  if (part.type === "text" && !part.ignored) {
                    return (
                      <div key={part.id} className={uIdx > 0 ? "pt-1.5" : ""}>
                        <SmoothStreamingMarkdown
                          text={part.text}
                          isStreaming={streamingThisMsg && isLastUnit}
                        />
                      </div>
                    );
                  }
                  if (part.type === "patch" && Array.isArray(part.files) && part.files.length > 0) {
                    return (
                      <div
                        key={part.id}
                        className="my-1 px-2.5 py-1 rounded-xl bg-emerald-950/15 border border-emerald-500/20 text-[11px] font-mono text-emerald-300/90"
                      >
                        Patched {part.files.length} file(s): {part.files.join(", ")}
                      </div>
                    );
                  }
                  return null;
                })}

                {interruptedSummary?.kind === "aborted" ? (
                  <div className="mt-2.5 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-amber-950/20 border border-amber-500/30 text-[12.5px] text-amber-100">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <PauseCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-amber-200">Aborted</span>
                          <span className="text-[12px] text-amber-200/80 break-words">
                            {interruptedSummary.errorText}
                          </span>
                        </div>
                        {interruptedMeta && (
                          <div className="font-mono text-[11px] text-amber-300/70 truncate">
                            {interruptedMeta}
                          </div>
                        )}
                      </div>
                    </div>
                    {canContinueThisTurn && onContinueInterrupted && (
                      <button
                        type="button"
                        onClick={() =>
                          onContinueInterrupted(
                            buildContinueInterruptedPrompt(interruptedSummary)
                          )
                        }
                        title="Continue seamlessly from where work was interrupted"
                        className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#5b8cff]/20 hover:bg-[#5b8cff]/30 border border-[#5b8cff]/45 text-[12px] font-medium text-[#d7e5ff] shadow-[0_2px_10px_rgba(91,140,255,0.16)] transition-colors cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                        Continue
                      </button>
                    )}
                  </div>
                ) : (
                  errorMsg && (
                    <div className="mt-2.5 flex items-center justify-between gap-3 p-3 rounded-xl bg-rose-950/30 border border-rose-500/35 text-[12.5px] text-rose-200">
                      <div className="flex items-start gap-2 min-w-0">
                        <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                        <div className="min-w-0 space-y-0.5">
                          <span className="break-words block">{errorMsg}</span>
                          {interruptedMeta && (
                            <span className="font-mono text-[11px] text-rose-300/70 block truncate">
                              {interruptedMeta}
                            </span>
                          )}
                        </div>
                      </div>
                      {canContinueThisTurn && interruptedSummary && onContinueInterrupted && (
                        <button
                          type="button"
                          onClick={() =>
                            onContinueInterrupted(
                              buildContinueInterruptedPrompt(interruptedSummary)
                            )
                          }
                          title={
                            interruptedSummary.hasCompletedWork
                              ? "Continue from where the error interrupted work"
                              : "Retry the interrupted request"
                          }
                          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#5b8cff]/18 hover:bg-[#5b8cff]/28 border border-[#5b8cff]/45 text-[12px] font-medium text-[#d7e5ff] transition-colors cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                          {interruptedSummary.hasCompletedWork ? "Continue" : "Retry"}
                        </button>
                      )}
                    </div>
                  )
                )}

                {streamingThisMsg && visibleParts.length === 0 && (
                  <PromptProcessingPill startTime={bundle.info.time?.created} />
                )}

                <div className="flex items-center justify-between gap-2">
                  <ResponseStatsFooter
                    bundle={bundle}
                    isStreaming={streamingThisMsg}
                    isLocalProvider={bundle.info.providerID === "lmstudio" || bundle.info.providerID === "local-vulkan"}
                    prominent={hasTextAnswer && isEndOfAssistantRun}
                  />
                  {isContinuation && hasTextAnswer && !streamingThisMsg && (
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity mt-2">
                      <button
                        type="button"
                        title="Copy response"
                        onClick={() => {
                          const txt = extractCopyText(bundle.parts);
                          navigator.clipboard?.writeText(txt).then(() => {
                            setCopiedMsgId(bundle.info.id);
                            setTimeout(() => setCopiedMsgId(null), 1400);
                          });
                        }}
                        className="p-1 rounded-lg hover:bg-white/[0.06] text-slate-400 hover:text-white cursor-pointer"
                      >
                        {copiedMsgId === bundle.info.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        title="Fork session here"
                        onClick={() => onForkAt(bundle.info.id)}
                        className="p-1 rounded-lg hover:bg-white/[0.06] text-slate-400 hover:text-white cursor-pointer"
                      >
                        <GitFork className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {isCompacting &&
          !(
            messages.length > 0 &&
            messages[messages.length - 1].info.role === "assistant" &&
            (messages[messages.length - 1].info.summary === true ||
              messages[messages.length - 1].info.agent === "compaction" ||
              messages[messages.length - 1].info.mode === "compaction") &&
            !messages[messages.length - 1].info.time?.completed
          ) && (
            <CompactingBanner
              fromTokens={compactingFromTokens}
              willAutoResume={compactingAutoResume}
            />
          )}

        {isBusy &&
          !isCompacting &&
          messages.length > 0 &&
          messages[messages.length - 1].info.role === "user" && (
            <div className="pl-0.5">
              <PromptProcessingPill startTime={messages[messages.length - 1].info.time?.created} />
            </div>
          )}

        {/* Live dock: still-running background subagents, rendered with the regular swarm deck.
            The orchestrator's own turn is over (session idle), so without it the chat looks frozen. */}
        {runningBackgroundTasks.length > 0 && (
          <BackgroundWorkersDock
            tasks={runningBackgroundTasks}
            subagentLiveById={subagentLiveById}
            onAbortSubagent={onAbortSubagent}
          >
            {(dockPermissions.length > 0 || dockQuestions.length > 0) && (
              <div className="px-2 pb-1">
                <PermissionBanner
                  permissions={dockPermissions}
                  reviewStates={permissionReviews}
                  questions={dockQuestions}
                  sourceLabels={childSessionLabels}
                  onReplyPermission={onReplyPermission}
                  onSaveProjectAllowRule={onSaveProjectAllowRule}
                  onReplyQuestion={onReplyQuestion}
                  onRejectQuestion={onRejectQuestion}
                />
              </div>
            )}
          </BackgroundWorkersDock>
        )}

        {!isBusy &&
          !isLoading &&
          !isCompacting &&
          sessionStatus?.type !== "retry" &&
          wasRecentlyAborted &&
          onContinueInterrupted &&
          messages.length > 0 &&
          messages[messages.length - 1].info.role === "user" &&
          !isStudioContinueMessage(messages[messages.length - 1]) && (
            <div className="mt-3 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-amber-950/20 border border-amber-500/30 text-[12.5px] text-amber-100 animate-msg-reveal">
              <div className="flex items-center gap-2.5 min-w-0">
                <PauseCircle className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="font-semibold text-amber-200">Aborted</span>
                <span className="text-[12px] text-amber-200/80 truncate">
                  Stopped before assistant response started.
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  onContinueInterrupted(
                    buildContinueOrphanUserPrompt(messages[messages.length - 1])
                  )
                }
                title="Continue interrupted request"
                className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#5b8cff]/20 hover:bg-[#5b8cff]/30 border border-[#5b8cff]/45 text-[12px] font-medium text-[#d7e5ff] shadow-[0_2px_10px_rgba(91,140,255,0.16)] transition-colors cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Continue
              </button>
            </div>
          )}

        <PermissionBanner
          permissions={mainPermissions}
          reviewStates={permissionReviews}
          questions={mainQuestions}
          sourceLabels={childSessionLabels}
          onReplyPermission={onReplyPermission}
          onSaveProjectAllowRule={onSaveProjectAllowRule}
          onReplyQuestion={onReplyQuestion}
          onRejectQuestion={onRejectQuestion}
        />

        {sessionStatus?.type === "retry" && (
          <div className="my-2 flex items-start gap-2.5 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 text-[12.5px] text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1 space-y-1">
              <div className="font-semibold text-amber-100">
                Retrying request (attempt {sessionStatus.attempt})
              </div>
              <div className="font-mono text-[11.5px] text-amber-200/90 break-words">
                {sessionStatus.message}
              </div>
            </div>
          </div>
        )}

        <div ref={bottomRef} className="h-4" />
      </div>
    </div>
  );
};
