import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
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
  FileText,
  Zap,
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
  buildContinueInterruptedPrompt,
  buildContinueOrphanUserPrompt,
  buildInterruptedSummaryMap,
  ContinuePromptPayload,
  formatInterruptedSummaryMeta,
  InterruptedTurnSummary,
  isAbortedError,
  isStudioContinueMessage,
} from "../lib/abortedResume";
import { estimateMessageHeight, messageHasActiveSubagents } from "../lib/chatVirtual";
import {
  AutoReviewUiState,
  OcAgent,
  OcMessageBundle,
  OcMessageInfo,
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
  BackgroundTaskNotice,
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
 * High-refresh-rate (60Hz / 120Hz / 280Hz) silky streaming renderer:
 * - Frame-rate-independent velocity easing works accurately down to 1ms frames.
 * - Coalesces React/Markdown commits to ~60Hz (16ms) so scrolling, hover, and
 *   typing stay locked at native 120/280 FPS without re-parsing Markdown 280x/s.
 */
const STREAM_COMMIT_INTERVAL_MS = 16;

const SmoothStreamingMarkdown: React.FC<{ text: string; isStreaming: boolean }> = React.memo(
  ({ text, isStreaming }) => {
    const [displayed, setDisplayed] = useState(text);
    const displayedFloatRef = useRef(text.length);
    const targetRef = useRef(text);
    const streamingRef = useRef(isStreaming);
    const rafRef = useRef<number>(0);
    const lastFrameRef = useRef<number>(0);
    const lastCommitRef = useRef<number>(0);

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
          ? Math.min(0.05, Math.max(0.001, (ts - lastFrameRef.current) / 1000))
          : 1 / 60;
        lastFrameRef.current = ts;

        // Smooth proportional velocity: calm ~95 chars/s for gentle trickle,
        // accelerating fluidly proportional to backlog so large bursts glide seamlessly.
        const charsPerSec = Math.max(95, Math.min(1800, 70 + remaining * 7.5));
        const nextFloat = Math.min(target.length, cur + charsPerSec * dtSec);
        const prevInt = Math.floor(cur);
        const nextInt = Math.ceil(nextFloat);
        displayedFloatRef.current = nextFloat;

        const caughtUp = nextInt >= target.length;
        if (
          nextInt !== prevInt &&
          (caughtUp || ts - lastCommitRef.current >= STREAM_COMMIT_INTERVAL_MS)
        ) {
          lastCommitRef.current = ts;
          setDisplayed(target.slice(0, nextInt));
        }

        if (!caughtUp && streamingRef.current) {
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
  }
);

SmoothStreamingMarkdown.displayName = "SmoothStreamingMarkdown";

const ReasoningBlock: React.FC<{
  part: OcReasoningPart;
  isStreaming: boolean;
  providerID?: string;
}> = React.memo(({ part, isStreaming, providerID }) => {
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

  const lastLinePreview = useMemo(() => {
    const trimmed = part.text.trim();
    if (!trimmed) return "";
    const lastNl = trimmed.lastIndexOf("\n");
    return (lastNl === -1 ? trimmed : trimmed.slice(lastNl + 1)).trim();
  }, [part.text]);

  return (
    <div className="my-1 border-l border-line-medium">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="group w-full flex items-center gap-2 pl-3 pr-1 py-1 text-left transition-colors cursor-pointer"
      >
        <Brain
          className={`w-3.5 h-3.5 shrink-0 ${
            activeThinking ? "text-ink animate-pulse" : "text-ink-4"
          }`}
        />

        <div className="min-w-0 flex-1 flex items-center gap-2">
          <span
            className={`text-[12px] shrink-0 tabular-nums ${
              activeThinking ? "text-ink" : "text-ink-3 group-hover:text-ink-2"
            }`}
          >
            {activeThinking
              ? `Thinking${liveSec ? ` · ${liveSec}s` : "..."}`
              : finalSec
                ? `Thought ${finalSec}s`
                : "Thought"}
          </span>
          {!open && lastLinePreview && (
            <span className="text-[12px] text-ink-4 truncate">{lastLinePreview}</span>
          )}
        </div>

        {!isSummaryOnly && (
          <span
            title="Estimated tokens in visible reasoning text"
            className="font-mono text-meta tabular-nums text-ink-4 shrink-0"
          >
            ~{Math.max(1, Math.round(part.text.length / 4))} tok
          </span>
        )}

        {open ? (
          <ChevronDown className="w-3 h-3 text-ink-4 shrink-0" />
        ) : (
          <ChevronRight className="w-3 h-3 text-ink-4 shrink-0" />
        )}
      </button>

      {open && (
        <div className="pl-3 pr-2 pt-1 pb-2 text-[12.5px] leading-relaxed text-ink-3 whitespace-pre-wrap max-h-80 overflow-y-auto">
          {part.text}
        </div>
      )}
    </div>
  );
});

ReasoningBlock.displayName = "ReasoningBlock";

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
}> = React.memo(({ bundle, isStreaming, isLocalProvider, prominent = false }) => {
  const m = useMemo(
    () => (isStreaming ? null : computeTurnMetrics(bundle)),
    [bundle, isStreaming]
  );

  if (isStreaming || !m) return null;
  const { info } = bundle;
  const tok = info.tokens;
  const completed = info.time?.completed;
  if (!tok && !completed) return null;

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
          className="inline-flex items-center gap-1 text-ok"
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
            className="inline-flex items-center gap-1 text-ink-2"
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
          className="inline-flex items-center gap-1 text-ink-2"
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
        <span className="inline-flex items-center gap-1 text-ink-2">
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
        <span className="inline-flex items-center gap-0.5 text-accent-bright">
          <ArrowUp className="w-3 h-3 text-accent-bright" />
          {formatNum(m.inputTokens)} in
        </span>
      ),
    });
  }
  if (m.outputTokens > 0) {
    items.push({
      key: "out",
      node: (
        <span className="inline-flex items-center gap-0.5 text-accent-bright">
          <ArrowDown className="w-3 h-3 text-accent-bright" />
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
          className="inline-flex items-center gap-1 text-ink-2"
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
          className="inline-flex items-center gap-0.5 text-cache"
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
      node: <span className="text-cost">${info.cost.toFixed(4)}</span>,
    });
  } else if (isLocalProvider) {
    items.push({
      key: "local",
      node: <span className="text-ink-2">Local GPU</span>,
    });
  }
  if (info.finish && info.finish !== "stop" && info.finish !== "tool-calls") {
    items.push({
      key: "finish",
      node: <span className="text-warn">{info.finish}</span>,
    });
  }

  if (items.length === 0) return null;

  return (
    <div
      className={`flex flex-wrap items-center gap-x-3.5 gap-y-1 text-meta font-mono tabular-nums [&>span]:whitespace-nowrap ${
        prominent ? "mt-3 pt-2 border-t border-line" : "mt-1"
      }`}
    >
      {items.map((item) => (
        <React.Fragment key={item.key}>{item.node}</React.Fragment>
      ))}
    </div>
  );
});

ResponseStatsFooter.displayName = "ResponseStatsFooter";

const PromptProcessingPill: React.FC<{ startTime?: number }> = React.memo(({ startTime }) => {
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
    <div className="inline-flex items-center gap-2 text-[12.5px] text-ink-2">
      <span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse" />
      <span>Working</span>
      <span className="font-mono text-meta tabular-nums text-ink-4">{elapsed}s</span>
    </div>
  );
});

PromptProcessingPill.displayName = "PromptProcessingPill";

const CompactingBanner: React.FC<{
  fromTokens?: number;
  willAutoResume?: boolean;
  startTime?: number;
}> = React.memo(({ fromTokens = 0, willAutoResume = false, startTime }) => {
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
    <div className="my-4 rounded-xl border border-line px-3.5 py-3 animate-msg-reveal">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <Loader2 className="w-3.5 h-3.5 mt-0.5 text-ink-2 animate-spin shrink-0" />
          <div className="min-w-0">
            <div className="flex items-baseline gap-2 text-[12.5px] font-medium text-ink">
              <span>Compacting context</span>
              {fromTokens > 0 && (
                <span className="font-mono font-normal text-meta text-ink-3 tabular-nums">
                  {formatNum(fromTokens)} tok
                </span>
              )}
            </div>
            <div className="text-[12px] text-ink-3">
              {willAutoResume
                ? "The agent resumes on its own when the summary is ready."
                : "History is being summarised so the context stays small."}
            </div>
          </div>
        </div>
        <span className="font-mono text-meta text-ink-3 tabular-nums shrink-0">{elapsed}s</span>
      </div>
      <div className="mt-3 h-px bg-line overflow-hidden">
        <div className="h-full w-2/5 bg-accent animate-pulse" />
      </div>
    </div>
  );
});

CompactingBanner.displayName = "CompactingBanner";

const CompactionSummaryCard: React.FC<{
  bundle: OcMessageBundle;
  isStreaming: boolean;
  fromTokens?: number;
  willAutoResume?: boolean;
  onContinue?: () => void;
}> = React.memo(({ bundle, isStreaming, fromTokens = 0, willAutoResume = false, onContinue }) => {
  const [expanded, setExpanded] = useState(false);

  const summaryText = useMemo(
    () =>
      bundle.parts
        .filter(
          (p): p is { type: "text"; text: string; id: string; sessionID: string; messageID: string } =>
            p.type === "text" && !p.ignored
        )
        .map((p) => p.text)
        .join("\n\n")
        .trim(),
    [bundle.parts]
  );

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
      <div className="rounded-2xl border border-line-medium overflow-hidden">
        <div className="px-3.5 py-2.5 flex items-start gap-2.5">
          {isAborted ? (
            <PauseCircle className="w-4 h-4 text-warn shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-err shrink-0 mt-0.5" />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[12px] font-semibold text-ink-2">
                {isAborted ? "Compaction stopped" : "Compaction failed"}
              </span>
              {bundle.info.modelID && (
                <span className="font-mono text-caption text-ink-3">{bundle.info.modelID}</span>
              )}
            </div>
            <div className="text-[11.5px] break-words text-ink-2">{compactionError}</div>
            {rawBody && (
              <div className="font-mono text-meta text-ink-3 border border-line-medium rounded-lg px-2.5 py-1.5 break-all max-h-24 overflow-y-auto">
                {rawBody}
              </div>
            )}
          </div>
          {onContinue && (
            <button
              type="button"
              onClick={onContinue}
              title="Continue interrupted work"
              className="btn-primary !h-7"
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
    <div className="rounded-2xl border border-line-medium bg-surface/80 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-white/[0.04] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <CheckCircle2 className="w-4 h-4 text-ok shrink-0" />
          <span className="text-[12px] font-medium text-ink">Context compacted</span>
          {beforeTokens > 0 && afterTokens > 0 ? (
            <span className="font-mono text-meta px-2 py-0.5 rounded-md bg-white/[0.04] border border-line-medium text-ok tabular-nums">
              {formatNum(beforeTokens)} → ~{formatNum(afterTokens)}
              {savedPct !== null ? ` (−${savedPct}%)` : ""}
            </span>
          ) : afterTokens > 0 ? (
            <span className="font-mono text-meta px-2 py-0.5 rounded-md bg-white/[0.04] border border-line-medium text-ok tabular-nums">
              ~{formatNum(afterTokens)} tok summary
            </span>
          ) : null}
          {bundle.info.modelID && (
            <span className="font-mono text-caption text-ink-3 truncate">
              {bundle.info.modelID}
            </span>
          )}
        </div>
        <span className="inline-flex items-center gap-1 text-meta font-mono text-ink-2 hover:text-zinc-200 shrink-0">
          <Minimize2 className="w-3 h-3" />
          <span>{expanded ? "Hide" : "Summary"}</span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5" />
          )}
        </span>
      </button>

      {expanded && summaryText && (
        <div className="px-4 py-3 border-t border-line-medium bg-panel/85 max-h-80 overflow-y-auto">
          <MarkdownView text={summaryText} />
        </div>
      )}
    </div>
  );
});

CompactionSummaryCard.displayName = "CompactionSummaryCard";

function extractCopyText(parts: OcPart[]): string {
  return parts
    .filter(
      (p): p is { type: "text"; text: string; id: string; sessionID: string; messageID: string } =>
        p.type === "text"
    )
    .map((p) => p.text)
    .join("\n\n");
}

function isCompactionAssistantInfo(info?: OcMessageInfo | null): boolean {
  if (!info || info.role !== "assistant") return false;
  return info.summary === true || info.agent === "compaction" || info.mode === "compaction";
}

interface ChatMessageRowProps {
  bundle: OcMessageBundle;
  isFirst: boolean;
  isLast: boolean;
  isContinuation: boolean;
  isEndOfAssistantRun: boolean;
  nextIsCompactionSummary: boolean;
  streamingThisMsg: boolean;
  shouldAnimate: boolean;
  isSearchMatch: boolean;
  isActiveSearchMatch: boolean;
  isCopied: boolean;
  compactingFromTokens: number;
  compactingAutoResume: boolean;
  canContinueCompaction: boolean;
  canContinueThisTurn: boolean;
  interruptedSummary?: InterruptedTurnSummary;
  backgroundTaskResults?: Record<string, BackgroundTaskNotice>;
  subagentLiveById?: Record<string, SubagentLiveStats>;
  agents?: OcAgent[];
  watchdogMode: WatchdogMode;
  onCopyMsg: (msgId: string, parts: OcPart[]) => void;
  onForkAt: (messageId: string) => void;
  onRevertTo: (messageId: string) => void;
  onContinueInterrupted?: (payload: ContinuePromptPayload) => void;
  onLoadChildTrace?: (childSessionId: string) => Promise<OcMessageBundle[]>;
  onAbortSubagent?: (childSessionId: string, reason?: string) => void;
  onCycleWatchdogMode?: () => void;
}

const ChatMessageRow: React.FC<ChatMessageRowProps> = React.memo(
  ({
    bundle,
    isFirst,
    isContinuation,
    isEndOfAssistantRun,
    nextIsCompactionSummary,
    streamingThisMsg,
    shouldAnimate,
    isSearchMatch,
    isActiveSearchMatch,
    isCopied,
    compactingFromTokens,
    compactingAutoResume,
    canContinueCompaction,
    canContinueThisTurn,
    interruptedSummary,
    backgroundTaskResults,
    subagentLiveById,
    agents,
    watchdogMode,
    onCopyMsg,
    onForkAt,
    onRevertTo,
    onContinueInterrupted,
    onLoadChildTrace,
    onAbortSubagent,
    onCycleWatchdogMode,
  }) => {
    const isUser = bundle.info.role === "user";

    const visibleParts = useMemo(
      () =>
        bundle.parts.filter(
          (p) =>
            p.type === "text" ||
            p.type === "reasoning" ||
            p.type === "tool" ||
            p.type === "file" ||
            p.type === "patch"
        ),
      [bundle.parts]
    );

    const groupedUnits = useMemo(
      () => (isUser ? [] : groupTurnParts(visibleParts)),
      [isUser, visibleParts]
    );

    const revealCls = shouldAnimate ? "animate-msg-reveal" : "";

    // Synthetic compaction trigger
    if (
      isUser &&
      visibleParts.length === 0 &&
      bundle.parts.some((p) => p.type === "compaction")
    ) {
      if (nextIsCompactionSummary) return null;
      return (
        <div className={`${isFirst ? "" : "pt-5"} pb-2 flex items-center gap-3`}>
          <div className="h-px flex-1 bg-line" />
          <span className="text-meta text-ink-3">Context compacted</span>
          <div className="h-px flex-1 bg-line" />
        </div>
      );
    }

    if (isUser) {
      const bgNotices = getBackgroundNoticesFromBundle(bundle);
      if (bgNotices) {
        return (
          <div
            data-msg-id={bundle.info.id}
            className={`${isFirst ? "" : "pt-3"} pb-1 flex flex-col items-center gap-1 ${revealCls}`}
          >
            {bgNotices.map((n) => (
              <span
                key={`${bundle.info.id}-${n.taskId}`}
                title={n.taskId}
                className="inline-flex items-center gap-2 text-[11.5px] text-ink-3 max-w-[90%] truncate"
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    n.state === "error" ? "bg-err" : "bg-ok"
                  }`}
                />
                {n.summary ||
                  (n.state === "error" ? "Background task failed" : "Background task completed")}
              </span>
            ))}
          </div>
        );
      }

      if (isStudioContinueMessage(bundle)) {
        return (
          <div
            data-msg-id={bundle.info.id}
            className={`group ${isFirst ? "" : "pt-4"} pb-1 flex items-center gap-3 ${revealCls}`}
          >
            <div className="h-px flex-1 bg-line" />
            <span className="inline-flex items-center gap-1.5 text-meta text-ink-3 shrink-0">
              <Play className="w-2.5 h-2.5 fill-current" />
              Continued interrupted work
            </span>
            <div className="h-px flex-1 bg-line" />
            <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
              <button
                type="button"
                title="Fork from here"
                onClick={() => onForkAt(bundle.info.id)}
                className="p-1 rounded hover:bg-white/10 text-ink-2 hover:text-white cursor-pointer"
              >
                <GitFork className="w-3 h-3" />
              </button>
              <button
                type="button"
                title="Revert to before this message"
                onClick={() => onRevertTo(bundle.info.id)}
                className="p-1 rounded hover:bg-white/10 text-ink-2 hover:text-white cursor-pointer"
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
          data-msg-id={bundle.info.id}
          className={`group flex justify-end pb-2 ${revealCls} ${isFirst ? "" : "pt-7"}`}
        >
          <div
            className={`relative max-w-[84%] rounded-2xl bg-elevated border px-3.5 py-2.5 transition-colors ${
              isActiveSearchMatch
                ? "border-accent"
                : isSearchMatch
                  ? "border-line-strong"
                  : "border-transparent"
            }`}
          >
            {userRenderParts.map((part) => {
              if (part.type === "text") {
                return (
                  <div
                    key={part.id}
                    className="text-[14px] leading-[1.6] text-ink whitespace-pre-wrap break-words"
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
                    decoding="async"
                    className="mt-2 max-h-56 rounded-xl border border-line-strong"
                  />
                ) : (
                  <div
                    key={part.id}
                    className="mt-1.5 inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border border-line-medium text-[11.5px] font-mono text-ink-2"
                  >
                    <FileText className="w-3.5 h-3.5 text-ink-3" />
                    {String(part.filename || "file")}
                  </div>
                );
              }
              return null;
            })}
            <div className="absolute -bottom-6 right-1 flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
              <button
                type="button"
                title="Fork from here"
                onClick={() => onForkAt(bundle.info.id)}
                className="p-1 rounded hover:bg-white/10 text-ink-2 hover:text-white cursor-pointer"
              >
                <GitFork className="w-3 h-3" />
              </button>
              <button
                type="button"
                title="Revert to before this message"
                onClick={() => onRevertTo(bundle.info.id)}
                className="p-1 rounded hover:bg-white/10 text-ink-2 hover:text-white cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
      );
    }

    // Assistant compaction summary
    const isCompactionSummary = isCompactionAssistantInfo(bundle.info);
    if (isCompactionSummary) {
      return (
        <div data-msg-id={bundle.info.id} className={`${isFirst ? "" : "pt-5"} pb-2 ${revealCls}`}>
          <CompactionSummaryCard
            bundle={bundle}
            isStreaming={streamingThisMsg}
            fromTokens={compactingFromTokens}
            willAutoResume={compactingAutoResume}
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
        </div>
      );
    }

    const hasTextAnswer = visibleParts.some(
      (p) => p.type === "text" && !p.ignored && p.text.trim().length > 0
    );
    const isToolOnlyStep = !hasTextAnswer;

    const errorMsg =
      bundle.info.error?.data?.message ||
      bundle.info.error?.message ||
      bundle.info.error?.name;
    const turnAbortedFlag = Boolean(
      bundle.info.error || interruptedSummary?.kind === "aborted"
    );
    const interruptedMeta = interruptedSummary
      ? formatInterruptedSummaryMeta(interruptedSummary)
      : "";

    return (
      <div
        data-msg-id={bundle.info.id}
        className={`group ${revealCls} ${
          isFirst ? "" : isContinuation ? "pt-2" : "pt-6"
        }`}
      >
        <div
          className={`rounded-xl transition-[background-color,box-shadow] ${
            isActiveSearchMatch
              ? "ring-1 ring-accent/25 bg-white/[0.04] px-2.5 py-2 -mx-2.5"
              : isSearchMatch
                ? "ring-1 ring-line-medium px-2.5 py-2 -mx-2.5"
                : ""
          }`}
        >
          {!isContinuation && (
            <div className="flex items-center justify-between h-5 text-meta text-ink-4 mb-1.5">
              <div className="flex items-center gap-2 font-mono">
                <span className="text-ink-2">{bundle.info.modelID || "Assistant"}</span>
                {bundle.info.agent && <span className="text-ink-4">{bundle.info.agent}</span>}
                {bundle.info.variant && <span className="text-ink-4">{bundle.info.variant}</span>}
              </div>

              <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                <button
                  type="button"
                  title="Copy response"
                  onClick={() => onCopyMsg(bundle.info.id, bundle.parts)}
                  className="p-1 rounded-lg hover:bg-white/[0.06] text-ink-2 hover:text-white cursor-pointer"
                >
                  {isCopied ? (
                    <Check className="w-3.5 h-3.5 text-ink" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  title="Fork session here"
                  onClick={() => onForkAt(bundle.info.id)}
                  className="p-1 rounded-lg hover:bg-white/[0.06] text-ink-2 hover:text-white cursor-pointer"
                >
                  <GitFork className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          <div
            className={
              isToolOnlyStep || (isContinuation && !hasTextAnswer)
                ? "pl-3.5 ml-0.5 border-l-2 border-line space-y-1.5"
                : "pl-0.5 space-y-2"
            }
          >
            {groupedUnits.map((unit, uIdx) => {
              const isLastUnit = uIdx === groupedUnits.length - 1;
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
                    className="my-1 px-2.5 py-1 rounded-xl border border-line-medium text-meta font-mono text-ink-3"
                  >
                    Patched {part.files.length} file(s): {part.files.join(", ")}
                  </div>
                );
              }
              return null;
            })}

            {interruptedSummary?.kind === "aborted" ? (
              <div className="mt-2.5 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-line-medium text-[12.5px] text-ink">
                <div className="flex items-start gap-2.5 min-w-0">
                  <PauseCircle className="w-4 h-4 text-warn shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-ink">Stopped</span>
                      <span className="text-[12px] text-ink-2 break-words">
                        {interruptedSummary.errorText}
                      </span>
                    </div>
                    {interruptedMeta && (
                      <div className="font-mono text-meta text-ink-4 truncate">
                        {interruptedMeta}
                      </div>
                    )}
                  </div>
                </div>
                {canContinueThisTurn && onContinueInterrupted && (
                  <button
                    type="button"
                    onClick={() =>
                      onContinueInterrupted(buildContinueInterruptedPrompt(interruptedSummary))
                    }
                    title="Continue seamlessly from where work was interrupted"
                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-accent/10 hover:bg-accent/15 border border-accent/25 text-[12px] font-medium text-accent-pale transition-colors cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Continue
                  </button>
                )}
              </div>
            ) : (
              errorMsg && (
                <div className="mt-2.5 flex items-center justify-between gap-3 p-3 rounded-xl border border-line-medium text-[12.5px] text-ink-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-err shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-0.5">
                      <span className="break-words block">{errorMsg}</span>
                      {interruptedMeta && (
                        <span className="font-mono text-meta text-ink-3 block truncate">
                          {interruptedMeta}
                        </span>
                      )}
                    </div>
                  </div>
                  {canContinueThisTurn && interruptedSummary && onContinueInterrupted && (
                    <button
                      type="button"
                      onClick={() =>
                        onContinueInterrupted(buildContinueInterruptedPrompt(interruptedSummary))
                      }
                      title={
                        interruptedSummary.hasCompletedWork
                          ? "Continue from where the error interrupted work"
                          : "Retry the interrupted request"
                      }
                      className="btn-primary !h-7"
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
                isLocalProvider={
                  bundle.info.providerID === "lmstudio" ||
                  bundle.info.providerID === "local-vulkan"
                }
                prominent={hasTextAnswer && isEndOfAssistantRun}
              />
              {isContinuation && hasTextAnswer && !streamingThisMsg && (
                <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity mt-2">
                  <button
                    type="button"
                    title="Copy response"
                    onClick={() => onCopyMsg(bundle.info.id, bundle.parts)}
                    className="p-1 rounded-lg hover:bg-white/[0.06] text-ink-2 hover:text-white cursor-pointer"
                  >
                    {isCopied ? (
                      <Check className="w-3.5 h-3.5 text-ink" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    title="Fork session here"
                    onClick={() => onForkAt(bundle.info.id)}
                    className="p-1 rounded-lg hover:bg-white/[0.06] text-ink-2 hover:text-white cursor-pointer"
                  >
                    <GitFork className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }
);

ChatMessageRow.displayName = "ChatMessageRow";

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
    title: "Audit the architecture",
    desc: "Map files, entrypoints, dependencies and the top risks.",
    prompt:
      "Inspect this project's architecture, key entrypoints, and test suite. Give me a crisp summary of the codebase and top 3 high-impact improvements.",
  },
  {
    title: "Run tests and diagnose failures",
    desc: "Run the test suite and typecheck, then pinpoint root causes.",
    prompt:
      "Run the project's test suite and typecheck. Report exact results and diagnose any warnings or failures.",
  },
  {
    title: "Review the current diff",
    desc: "Check staged and unstaged changes for bugs and edge cases.",
    prompt:
      "Check `git status` and `git diff` in this project. Review the changes for bugs, security issues, and missing tests.",
  },
  {
    title: "Plan a new feature",
    desc: "Answer a few questions, get a step-by-step plan before any code.",
    prompt:
      "Let's plan a new feature before writing code. Ask me 2-3 targeted questions about requirements and constraints, then propose a concrete plan.",
  },
];

export const ChatStream: React.FC<ChatStreamProps> = React.memo(
  ({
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
    const scrollerRef = useRef<HTMLDivElement>(null);
    const tailRef = useRef<HTMLDivElement>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
    const [searchQuery, setSearchQuery] = useState("");
    const [activeMatchIdx, setActiveMatchIdx] = useState(0);
    const stickToBottom = useRef(true);
    const scrollRafRef = useRef<number>(0);
    const autoScrollRafRef = useRef<number>(0);
    const lastTotalSizeRef = useRef<number>(-1);

    // Track which message IDs arrived live in the current session so only genuinely
    // new messages animate in (never bulk-animating 200 historical messages on chat
    // switch or when virtualized rows remount while scrolling at 120Hz/280Hz).
    const sessionKey = messages[0]?.info.sessionID || messages[0]?.info.id || "";
    const prevSessionKeyRef = useRef(sessionKey);
    const knownMsgIdsRef = useRef<Set<string>>(new Set());
    const liveAnimatedIdsRef = useRef<Set<string>>(new Set());

    if (prevSessionKeyRef.current !== sessionKey) {
      prevSessionKeyRef.current = sessionKey;
      knownMsgIdsRef.current = new Set(messages.map((m) => m.info.id));
      liveAnimatedIdsRef.current = new Set();
      stickToBottom.current = true;
      lastTotalSizeRef.current = -1;
    } else if (knownMsgIdsRef.current.size === 0 && messages.length > 0) {
      knownMsgIdsRef.current = new Set(messages.map((m) => m.info.id));
    } else if (messages.length > knownMsgIdsRef.current.size) {
      const added = messages.length - knownMsgIdsRef.current.size;
      // Only animate incremental live arrivals (1-3 messages), not bulk reloads
      for (const m of messages) {
        if (!knownMsgIdsRef.current.has(m.info.id)) {
          knownMsgIdsRef.current.add(m.info.id);
          if (added <= 3) {
            liveAnimatedIdsRef.current.add(m.info.id);
          }
        }
      }
    }

    const matchedMsgIds = useMemo(
      () => (searchOpen ? searchChatMessages(messages, searchQuery) : []),
      [searchOpen, messages, searchQuery]
    );
    const matchedMsgSet = useMemo(() => new Set(matchedMsgIds), [matchedMsgIds]);

    const interruptedSummaryMap = useMemo(
      () => buildInterruptedSummaryMap(messages),
      [messages]
    );

    const backgroundTaskResults = useMemo(
      () => collectBackgroundTaskResults(messages),
      [messages]
    );
    const runningBackgroundTasks = useMemo(
      () => collectRunningBackgroundTasks(messages, backgroundTaskResults),
      [messages, backgroundTaskResults]
    );
    const runningBackgroundPartIds = useMemo(
      () => new Set(runningBackgroundTasks.map((task) => task.partId)),
      [runningBackgroundTasks]
    );
    const childSessionLabels = useMemo(
      () => collectChildSessionLabels(messages),
      [messages]
    );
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

    const messagesRef = useRef(messages);
    messagesRef.current = messages;

    const schedulePinToBottom = useCallback(() => {
      if (!stickToBottom.current) return;
      if (autoScrollRafRef.current) return;
      autoScrollRafRef.current = requestAnimationFrame(() => {
        autoScrollRafRef.current = 0;
        const el = scrollerRef.current;
        if (!el || !stickToBottom.current) return;
        el.scrollTop = el.scrollHeight;
      });
    }, []);

    const virtualizer = useVirtualizer({
      count: messages.length,
      getScrollElement: () => scrollerRef.current,
      estimateSize: (index) => estimateMessageHeight(messagesRef.current[index]),
      getItemKey: (index) => messagesRef.current[index]?.info.id ?? index,
      overscan: 8,
      useFlushSync: false,
      directDomUpdates: true,
      directDomUpdatesMode: "transform",
      onChange: (instance) => {
        const nextTotal = instance.getTotalSize();
        if (nextTotal !== lastTotalSizeRef.current) {
          lastTotalSizeRef.current = nextTotal;
          if (stickToBottom.current) {
            schedulePinToBottom();
          }
        }
      },
    });

    // Keep upward scroll position anchored when newly mounted messages above the
    // viewport finish measuring their true DOM height; never interfere while pinned
    // to bottom during live streaming.
    virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) => {
      if (stickToBottom.current) return false;
      return item.start < (instance.scrollOffset ?? 0);
    };

    const virtualItems = virtualizer.getVirtualItems();

    // Pin to bottom cleanly when switching chats or new content/banners arrive
    const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null;
    useEffect(() => {
      if (stickToBottom.current) {
        schedulePinToBottom();
      }
    }, [
      sessionKey,
      messages.length,
      lastMessage,
      permissions.length,
      questions.length,
      isBusy,
      isCompacting,
      schedulePinToBottom,
    ]);

    // Also observe tail area (permissions / retry / background dock) without layout-thrashing
    useEffect(() => {
      const tailEl = tailRef.current;
      if (!tailEl || typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(() => {
        if (stickToBottom.current) {
          schedulePinToBottom();
        }
      });
      ro.observe(tailEl);
      return () => ro.disconnect();
    }, [messages.length > 0, schedulePinToBottom]);

    // Cleanup pending RAF handles on unmount
    useEffect(() => {
      return () => {
        if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
        if (autoScrollRafRef.current) cancelAnimationFrame(autoScrollRafRef.current);
      };
    }, []);

    // Passive wheel intent: scrolling upward immediately releases pin-to-bottom so
    // streaming never fights the user on 120Hz/280Hz mice or trackpads.
    useEffect(() => {
      const el = scrollerRef.current;
      if (!el) return;
      const onWheel = (e: WheelEvent) => {
        if (e.deltaY < -2) {
          stickToBottom.current = false;
        }
      };
      el.addEventListener("wheel", onWheel, { passive: true });
      return () => el.removeEventListener("wheel", onWheel);
    }, [messages.length > 0]);

    // RAF-throttled scroll position check (never runs synchronous layout reads at 280Hz)
    const handleScroll = useCallback(() => {
      if (scrollRafRef.current) return;
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = 0;
        const el = scrollerRef.current;
        if (!el) return;
        const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
        stickToBottom.current = dist < 120;
      });
    }, []);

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

    // Scroll to Find-in-Chat match even if it is currently virtualized off-screen
    useEffect(() => {
      if (!searchOpen || !activeMatchId) return;
      const matchIdx = messagesRef.current.findIndex((m) => m.info.id === activeMatchId);
      if (matchIdx !== -1) {
        stickToBottom.current = false;
        virtualizer.scrollToIndex(matchIdx, { align: "center", behavior: "smooth" });
      }
    }, [searchOpen, activeMatchId, virtualizer]);

    const handleCopyMsg = useCallback((msgId: string, parts: OcPart[]) => {
      const txt = extractCopyText(parts);
      navigator.clipboard?.writeText(txt).then(() => {
        setCopiedMsgId(msgId);
        window.setTimeout(() => {
          setCopiedMsgId((cur) => (cur === msgId ? null : cur));
        }, 1400);
      });
    }, []);

    if (messages.length === 0 && isLoading) {
      return (
        <div className="@container studio-chat-canvas flex-1 min-w-0 flex items-center justify-center">
          <div className="inline-flex items-center gap-2 text-[12.5px] text-ink-3">
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span>Loading chat…</span>
          </div>
        </div>
      );
    }

    if (messages.length === 0) {
      return (
        <div className="@container studio-chat-canvas flex-1 min-w-0 overflow-y-auto overflow-x-hidden px-4 @[540px]:px-6 py-8 @[540px]:py-10 flex flex-col items-center justify-center">
          <div className="max-w-2xl w-full min-w-0 space-y-7">
            <div className="space-y-2">
              {targetPicker ? (
                <TargetPicker {...targetPicker} variant="hero" hasMessages={false} />
              ) : (
                <div className="inline-flex items-center gap-2 text-[12px] text-ink-3 font-mono max-w-full">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {activeMachineName} · {activeProject ? activeProject.name : "General Chat"}
                  </span>
                </div>
              )}
              <h1 className="pt-3 text-[26px] @[520px]:text-[32px] leading-[1.1] font-semibold tracking-[-0.03em] text-ink break-words">
                {activeProject ? activeProject.name : "New chat"}
              </h1>
              {activeProject ? (
                <p className="font-mono text-[12px] text-ink-3 break-all">
                  {activeProject.path}
                  {activeProject.branch ? (
                    <span className="text-ink-4"> on {activeProject.branch}</span>
                  ) : null}
                </p>
              ) : (
                <p className="text-[13px] text-ink-3 leading-relaxed max-w-[60ch]">
                  No folder is attached on {activeMachineName}. Pick a project above to let the
                  agent edit files and read git diffs.
                </p>
              )}
            </div>

            <dl className="flex flex-wrap gap-x-8 gap-y-2 border-y border-line py-3 text-[12px]">
              <div className="flex items-baseline gap-2 min-w-0">
                <dt className="text-ink-3 shrink-0">Model</dt>
                <dd className="font-mono text-ink truncate">
                  {selectedModel?.modelID || "not selected"}
                </dd>
              </div>
              <div className="flex items-baseline gap-2">
                <dt className="text-ink-3">MCP servers</dt>
                <dd className="font-mono tabular-nums text-ink">{mcpCount}</dd>
              </div>
              <div className="flex items-baseline gap-2">
                <dt className="text-ink-3">Skills</dt>
                <dd className="font-mono tabular-nums text-ink">{skillsCount}</dd>
              </div>
            </dl>

            <div>
              <div className="pb-1 text-meta text-ink-3">Start with</div>
              <div className="border-t border-line">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    onClick={() => onQuickPrompt(item.prompt)}
                    className="group w-full grid grid-cols-1 @[560px]:grid-cols-[minmax(0,220px)_1fr] gap-x-6 gap-y-0.5 items-baseline text-left py-2.5 border-b border-line hover:bg-white/[0.03] transition-colors cursor-pointer -mx-2 px-2 w-[calc(100%+1rem)] rounded-md"
                  >
                    <span className="text-[13px] font-medium text-ink-2 group-hover:text-ink">
                      {item.title}
                    </span>
                    <span className="text-[12.5px] text-ink-3 group-hover:text-ink-2">
                      {item.desc}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      );
    }

    const hasBgResults = Object.keys(backgroundTaskResults).length > 0;

    return (
      <div
        ref={scrollerRef}
        onScroll={handleScroll}
        className="@container studio-chat-canvas studio-virtual-scroller flex-1 min-w-0 overflow-y-auto overflow-x-hidden px-3.5 @[540px]:px-7 py-5 @[540px]:py-6 relative"
      >
        {searchOpen && (
          <div className="sticky top-0 z-30 mb-3 flex justify-end pointer-events-none">
            <div className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface/95 border border-line-strong shadow-2xl max-w-sm w-full">
              <Search className="w-3.5 h-3.5 text-ink-3 shrink-0" />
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
                className="flex-1 min-w-0 bg-transparent text-[12.5px] text-zinc-100 placeholder:text-ink-3 focus:outline-none"
              />
              {searchQuery.trim() && (
                <span className="font-mono text-meta text-ink-2 shrink-0 px-1">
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
                className="p-1 rounded-md text-ink-2 hover:text-white hover:bg-white/[0.07] disabled:opacity-35 cursor-pointer"
              >
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={matchedMsgIds.length === 0}
                onClick={() => setActiveMatchIdx((i) => (i + 1) % matchedMsgIds.length)}
                title="Next match (Enter)"
                className="p-1 rounded-md text-ink-2 hover:text-white hover:bg-white/[0.07] disabled:opacity-35 cursor-pointer"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onCloseSearch?.()}
                title="Close search (Esc)"
                className="p-1 rounded-md text-ink-2 hover:text-white hover:bg-white/[0.07] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        <div className="studio-chat-column mx-auto min-w-0">
          {/* Virtualized message track: directDomUpdates owns container height and
              row translate3d transforms directly on the DOM so 120Hz/280Hz scrolling
              within the overscan window triggers ZERO React re-renders. */}
          <div
            ref={virtualizer.containerRef}
            style={{
              width: "100%",
              position: "relative",
            }}
          >
            {virtualItems.map((vItem) => {
              const idx = vItem.index;
              const bundle = messages[idx];
              if (!bundle) return null;

              const prev = idx > 0 ? messages[idx - 1] : null;
              const next = idx < messages.length - 1 ? messages[idx + 1] : null;
              const isLast = idx === messages.length - 1;
              const streamingThisMsg =
                isLast && isBusy && !bundle.info.time?.completed && !bundle.info.error;

              const isCompactionSummary = isCompactionAssistantInfo(bundle.info);
              const isContinuation =
                bundle.info.role === "assistant" &&
                !isCompactionSummary &&
                prev?.info.role === "assistant" &&
                !isCompactionAssistantInfo(prev.info) &&
                prev.info.modelID === bundle.info.modelID &&
                prev.info.agent === bundle.info.agent &&
                prev.info.variant === bundle.info.variant;

              const isEndOfAssistantRun = !next || next.info.role === "user";
              const nextIsCompactionSummary = isCompactionAssistantInfo(next?.info);

              const interruptedSummary = interruptedSummaryMap.get(bundle.info.id);
              const canContinueThisTurn = Boolean(
                interruptedSummary &&
                  isLast &&
                  !isBusy &&
                  !isCompacting &&
                  sessionStatus?.type !== "retry" &&
                  onContinueInterrupted
              );
              const canContinueCompaction = Boolean(
                isCompactionSummary &&
                  bundle.info.error &&
                  isLast &&
                  !isBusy &&
                  !isCompacting &&
                  sessionStatus?.type !== "retry" &&
                  onContinueInterrupted
              );

              const needsLiveSubagents = messageHasActiveSubagents(
                bundle,
                streamingThisMsg,
                runningBackgroundPartIds
              );

              return (
                <div
                  key={vItem.key}
                  data-index={idx}
                  ref={virtualizer.measureElement}
                  className="studio-virtual-row"
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    width: "100%",
                  }}
                >
                  <ChatMessageRow
                    bundle={bundle}
                    isFirst={idx === 0}
                    isLast={isLast}
                    isContinuation={isContinuation}
                    isEndOfAssistantRun={isEndOfAssistantRun}
                    nextIsCompactionSummary={nextIsCompactionSummary}
                    streamingThisMsg={streamingThisMsg}
                    shouldAnimate={liveAnimatedIdsRef.current.has(bundle.info.id)}
                    isSearchMatch={matchedMsgSet.has(bundle.info.id)}
                    isActiveSearchMatch={activeMatchId === bundle.info.id}
                    isCopied={copiedMsgId === bundle.info.id}
                    compactingFromTokens={isLast ? compactingFromTokens : 0}
                    compactingAutoResume={isLast && compactingAutoResume}
                    canContinueCompaction={canContinueCompaction}
                    canContinueThisTurn={canContinueThisTurn}
                    interruptedSummary={interruptedSummary}
                    backgroundTaskResults={hasBgResults ? backgroundTaskResults : undefined}
                    subagentLiveById={needsLiveSubagents ? subagentLiveById : undefined}
                    agents={agents}
                    watchdogMode={watchdogMode}
                    onCopyMsg={handleCopyMsg}
                    onForkAt={onForkAt}
                    onRevertTo={onRevertTo}
                    onContinueInterrupted={onContinueInterrupted}
                    onLoadChildTrace={onLoadChildTrace}
                    onAbortSubagent={onAbortSubagent}
                    onCycleWatchdogMode={onCycleWatchdogMode}
                  />
                </div>
              );
            })}
          </div>

          {/* Live tail controls below the virtualized message list */}
          <div ref={tailRef} className="min-w-0">
            {isCompacting &&
              !(
                lastMessage &&
                isCompactionAssistantInfo(lastMessage.info) &&
                !lastMessage.info.time?.completed
              ) && (
                <CompactingBanner
                  fromTokens={compactingFromTokens}
                  willAutoResume={compactingAutoResume}
                />
              )}

            {isBusy && !isCompacting && lastMessage && lastMessage.info.role === "user" && (
              <div className="pt-4 pl-0.5">
                <PromptProcessingPill startTime={lastMessage.info.time?.created} />
              </div>
            )}

            {runningBackgroundTasks.length > 0 && (
              <div className="pt-4">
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
              </div>
            )}

            {!isBusy &&
              !isLoading &&
              !isCompacting &&
              sessionStatus?.type !== "retry" &&
              wasRecentlyAborted &&
              onContinueInterrupted &&
              lastMessage &&
              lastMessage.info.role === "user" &&
              !isStudioContinueMessage(lastMessage) && (
                <div className="mt-4 flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border border-line-medium text-[12.5px] text-ink animate-msg-reveal">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <PauseCircle className="w-4 h-4 text-warn shrink-0" />
                    <span className="font-medium text-ink">Stopped</span>
                    <span className="text-[12px] text-ink-2 truncate">
                      Stopped before assistant response started.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onContinueInterrupted(buildContinueOrphanUserPrompt(lastMessage))
                    }
                    title="Continue interrupted request"
                    className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-accent/10 hover:bg-accent/15 border border-accent/25 text-[12px] font-medium text-accent-pale transition-colors cursor-pointer"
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
              <div className="mt-3 flex items-start gap-2.5 p-3.5 rounded-2xl bg-white/[0.04] border border-line-medium text-[12.5px] text-ink-2">
                <AlertTriangle className="w-4 h-4 text-warn shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="font-semibold text-ink">
                    Retrying request (attempt {sessionStatus.attempt})
                  </div>
                  <div className="font-mono text-[11.5px] text-ink-2 break-words">
                    {sessionStatus.message}
                  </div>
                </div>
              </div>
            )}

            <div className="h-4" />
          </div>
        </div>
      </div>
    );
  }
);

ChatStream.displayName = "ChatStream";
