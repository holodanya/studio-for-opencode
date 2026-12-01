import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  FlaskConical,
  Globe,
  Layers,
  Loader2,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Terminal,
  XCircle,
  Zap,
} from "lucide-react";
import type {
  OcAgent,
  OcMessageBundle,
  OcToolPart,
  SubagentLiveStats,
} from "../lib/types";
import {
  extractSubagentMeta,
  formatShortModelName,
  formatSubagentLiveActivity,
  getQuotaTierBadge,
  getSubagentRoleVisual,
  parseTaskOutput,
  SubagentRoleVisual,
} from "../lib/subagentTelemetry";
import { evaluateSubagentHealth, type WatchdogMode } from "../lib/subagentWatchdog";
import { MarkdownView } from "./MarkdownView";
import { ToolCard } from "./ToolCard";

function RoleIcon({
  kind,
  className = "w-3 h-3",
}: {
  kind: SubagentRoleVisual["icon"];
  className?: string;
}) {
  switch (kind) {
    case "search":
      return <Search className={className} />;
    case "globe":
      return <Globe className={className} />;
    case "code":
      return <Code2 className={className} />;
    case "brain":
      return <Brain className={className} />;
    case "shield":
      return <ShieldCheck className={className} />;
    case "flask":
      return <FlaskConical className={className} />;
    case "zap":
      return <Zap className={className} />;
    default:
      return <Bot className={className} />;
  }
}

function formatDurationMs(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return null;
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatCompactTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

interface SubagentRowProps {
  part: OcToolPart;
  live?: SubagentLiveStats;
  agents?: OcAgent[];
  turnCompleted: boolean;
  turnAborted: boolean;
  standalone?: boolean;
  onLoadChildTrace?: (childSessionId: string) => Promise<OcMessageBundle[]>;
  onAbortSubagent?: (childSessionId: string, reason?: string) => void;
  watchdogMode?: WatchdogMode;
}

const SubagentRow: React.FC<SubagentRowProps> = ({
  part,
  live,
  agents,
  turnCompleted,
  turnAborted,
  standalone = false,
  onLoadChildTrace,
  onAbortSubagent,
  watchdogMode = "warn",
}) => {
  const { state } = part;
  const rawRunning = state.status === "running" || state.status === "pending";
  const isRunning = rawRunning && !turnCompleted;
  const isSettledAborted = rawRunning && turnCompleted && turnAborted;
  const isSettledDone = rawRunning && turnCompleted && !turnAborted;
  const isError = state.status === "error";

  const [expanded, setExpanded] = useState(isError);
  const [innerTab, setInnerTab] = useState<"summary" | "trace" | "prompt">("summary");
  const [traceMessages, setTraceMessages] = useState<OcMessageBundle[] | null>(null);
  const [traceLoading, setTraceLoading] = useState(false);
  const [traceError, setTraceError] = useState<string | null>(null);
  const [liveSec, setLiveSec] = useState<string | null>(null);
  const [watchdogNow, setWatchdogNow] = useState<number>(() => Date.now());
  const autoAbortedRef = useRef<string | null>(null);

  const meta = useMemo(
    () => extractSubagentMeta(part, live, agents),
    [part, live, agents]
  );
  const roleVis = useMemo(
    () => getSubagentRoleVisual(meta.subagentType),
    [meta.subagentType]
  );
  const quotaBadge = useMemo(
    () => getQuotaTierBadge(meta.providerID),
    [meta.providerID]
  );
  const shortModel = useMemo(
    () => formatShortModelName(meta.modelID),
    [meta.modelID]
  );

  const parsedOutput = useMemo(
    () => (state.status === "completed" ? parseTaskOutput(state.output) : null),
    [state]
  );

  const startMs =
    "time" in state && state.time?.start
      ? state.time.start > 1e12
        ? state.time.start
        : state.time.start * 1000
      : null;
  const endMs =
    (state.status === "completed" || state.status === "error") && state.time?.end
      ? state.time.end > 1e12
        ? state.time.end
        : state.time.end * 1000
      : null;

  useEffect(() => {
    if (!isRunning || !startMs) {
      setLiveSec(null);
      return;
    }
    let ticks = 0;
    const tick = () => {
      const now = Date.now();
      const s = Math.max(0.1, (now - startMs) / 1000);
      setLiveSec(`${s.toFixed(1)}s`);
      ticks++;
      if (ticks % 4 === 1) setWatchdogNow(now);
    };
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [isRunning, startMs]);

  const finalDuration =
    startMs && endMs && endMs >= startMs ? formatDurationMs(endMs - startMs) : null;

  const childSessionId = meta.childSessionId || parsedOutput?.taskId || null;

  const watchdogAlert = useMemo(() => {
    if (!isRunning || watchdogMode === "off") return null;
    return evaluateSubagentHealth({
      subagentType: meta.subagentType,
      startedAtMs: startMs,
      live,
      nowMs: watchdogNow,
    });
  }, [isRunning, watchdogMode, meta.subagentType, startMs, live, watchdogNow]);

  useEffect(() => {
    if (
      !isRunning ||
      watchdogMode !== "auto" ||
      !watchdogAlert?.autoAbort ||
      !childSessionId ||
      !onAbortSubagent
    ) {
      return;
    }
    if (autoAbortedRef.current === childSessionId) return;
    autoAbortedRef.current = childSessionId;
    onAbortSubagent(childSessionId, watchdogAlert.title);
  }, [isRunning, watchdogMode, watchdogAlert, childSessionId, onAbortSubagent]);

  const loadTrace = async () => {
    if (!childSessionId || !onLoadChildTrace) return;
    if (traceMessages !== null && !isRunning) return;
    setTraceLoading(true);
    setTraceError(null);
    try {
      const msgs = await onLoadChildTrace(childSessionId);
      setTraceMessages(msgs);
    } catch (err) {
      setTraceError(err instanceof Error ? err.message : "Failed to load subagent trace");
    } finally {
      setTraceLoading(false);
    }
  };

  useEffect(() => {
    if (expanded && innerTab === "trace") {
      void loadTrace();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, innerTab, childSessionId]);

  // Compute trace-backed stats if loaded, otherwise use live SSE telemetry
  const traceStats = useMemo(() => {
    if (!traceMessages) return null;
    let tools = 0;
    let tokens = 0;
    for (const m of traceMessages) {
      if (m.info.role === "assistant" && m.info.tokens) {
        tokens +=
          (m.info.tokens.input || 0) +
          (m.info.tokens.output || 0) +
          (m.info.tokens.reasoning || 0) +
          (m.info.tokens.cache?.read || 0);
      }
      for (const p of m.parts) {
        if (p.type === "tool") tools += 1;
      }
    }
    return { tools, tokens };
  }, [traceMessages]);

  const toolCount = traceStats?.tools ?? live?.toolCount ?? 0;
  const totalTokens = traceStats?.tokens ?? live?.totalTokens ?? 0;

  const liveActivity = useMemo(
    () => (isRunning ? formatSubagentLiveActivity(live, watchdogNow) : null),
    [isRunning, live, watchdogNow]
  );

  // Subtitle line: real-time phase when running (tool / thinking / writing / waiting), clean 1-line summary when completed
  const subtitleLine = isRunning
    ? liveActivity?.label || "Working in parallel…"
    : isError
      ? state.error.slice(0, 140)
      : parsedOutput?.previewLine || "";

  const runningSubtitleClass =
    liveActivity?.tone === "purple"
      ? "font-mono text-purple-300/90"
      : liveActivity?.tone === "emerald"
        ? "font-mono text-emerald-300/90"
        : liveActivity?.tone === "amber"
          ? "font-mono text-amber-300/85"
          : liveActivity?.tone === "blue"
            ? "font-mono text-[#9cb9ff]/90"
            : "font-mono text-slate-400/90";

  return (
    <div
      className={
        standalone
          ? `my-1.5 rounded-xl border transition-all duration-200 overflow-hidden ${
              isError
                ? "border-rose-500/35 bg-rose-950/15"
                : isRunning
                  ? "border-[#5b8cff]/45 bg-[#111728]/90 shadow-[0_0_20px_rgba(91,140,255,0.09)]"
                  : "border-white/[0.07] bg-[#10131c]/80 hover:border-white/[0.13]"
            }`
          : `border-t border-white/[0.05] first:border-t-0 transition-colors ${
              isError
                ? "bg-rose-950/15"
                : isRunning
                  ? "bg-[#131a2d]/65"
                  : "hover:bg-white/[0.02]"
            }`
      }
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3 py-2 text-left cursor-pointer transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          {/* Role pill */}
          <span
            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10.5px] font-semibold shrink-0 ${roleVis.badgeClass}`}
          >
            <RoleIcon kind={roleVis.icon} className="w-3 h-3 shrink-0" />
            <span>{roleVis.label}</span>
          </span>

          {/* Task title */}
          <span
            className={`text-[12px] font-medium truncate min-w-0 flex-1 ${
              isError
                ? "text-rose-200"
                : isRunning
                  ? "text-slate-100"
                  : "text-slate-200"
            }`}
          >
            {meta.description}
          </span>

          {/* Model + Quota badge */}
          {shortModel && (
            <span
              title={`${meta.providerID ? `${meta.providerID}/` : ""}${meta.modelID || ""}${
                quotaBadge ? ` · ${quotaBadge.label}` : ""
              }`}
              className="hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.07] font-mono text-[10px] text-slate-400 shrink-0 max-w-[165px] truncate"
            >
              {quotaBadge && (
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${quotaBadge.dotClass}`} />
              )}
              <span className="truncate">{shortModel}</span>
            </span>
          )}

          {/* Compact telemetry right cluster */}
          <div className="flex items-center gap-2 shrink-0 font-mono text-[10.5px] tabular-nums">
            {watchdogAlert && (
              <span
                title={watchdogAlert.detail}
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-sans font-medium ${
                  watchdogAlert.severity === "critical"
                    ? "bg-rose-500/15 border-rose-400/40 text-rose-200"
                    : "bg-amber-500/15 border-amber-400/40 text-amber-200"
                }`}
              >
                <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                <span className="max-w-[140px] truncate">{watchdogAlert.title}</span>
              </span>
            )}
            {toolCount > 0 && (
              <span className="hidden md:inline text-slate-500">
                {toolCount} {toolCount === 1 ? "tool" : "tools"}
              </span>
            )}
            {totalTokens > 0 && (
              <span className="hidden lg:inline text-slate-500">
                {formatCompactTokens(totalTokens)} tok
              </span>
            )}

            {isRunning ? (
              <span className="inline-flex items-center gap-1">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#5b8cff]/15 text-[10px] font-medium text-[#9cb9ff]">
                  <Loader2 className="w-2.5 h-2.5 animate-spin" />
                  <span>{liveSec || "run"}</span>
                </span>
                {childSessionId && onAbortSubagent && (
                  <span
                    role="button"
                    tabIndex={0}
                    title="Stop this subagent so orchestrator can recover/continue"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAbortSubagent(childSessionId);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        e.stopPropagation();
                        onAbortSubagent(childSessionId);
                      }
                    }}
                    className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-rose-500/15 hover:bg-rose-500/30 border border-rose-400/35 text-rose-300 transition-colors cursor-pointer"
                  >
                    <Square className="w-2.5 h-2.5 fill-current" />
                  </span>
                )}
              </span>
            ) : isSettledAborted ? (
              <span className="inline-flex items-center gap-1 text-amber-400/80">
                <XCircle className="w-3 h-3" />
                <span>Stopped</span>
              </span>
            ) : state.status === "completed" || isSettledDone ? (
              <span className="inline-flex items-center gap-1 text-emerald-400/80">
                <Check className="w-3 h-3" />
                <span>{finalDuration || "done"}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-rose-400">
                <XCircle className="w-3 h-3" />
                <span>Error</span>
              </span>
            )}

            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
            )}
          </div>
        </div>

        {/* Laconic 1-line live activity or result takeaway */}
        {!expanded && subtitleLine && (
          <div className="mt-1 pl-1 flex items-center gap-1.5 text-[11px] min-w-0">
            {isRunning && liveActivity?.streaming ? (
              <span
                title="Tokens actively streaming"
                className={`w-1.5 h-1.5 rounded-full animate-pulse shrink-0 ${
                  liveActivity.tone === "purple"
                    ? "bg-purple-400"
                    : liveActivity.tone === "emerald"
                      ? "bg-emerald-400"
                      : "bg-cyan-400"
                }`}
              />
            ) : (
              <span className="text-slate-600 select-none shrink-0">↳</span>
            )}
            <span
              className={`truncate ${
                isRunning
                  ? runningSubtitleClass
                  : isError
                    ? "text-rose-300/85"
                    : "text-slate-400/85"
              }`}
            >
              {subtitleLine}
            </span>
          </div>
        )}
      </button>

      {/* Expanded rich inspector */}
      {expanded && (
        <div className="border-t border-white/[0.06] bg-[#0a0d13]/85 px-3 py-2.5 space-y-2.5">
          {/* Metadata strip + micro-tabs */}
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap text-[10.5px] font-mono">
              {meta.modelID && (
                <span className="px-2 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.07] text-slate-300">
                  {meta.providerID ? `${meta.providerID}/` : ""}
                  {meta.modelID}
                </span>
              )}
              {quotaBadge && (
                <span
                  className={`px-2 py-0.5 rounded-md border text-[10px] font-sans font-medium ${quotaBadge.pillClass}`}
                >
                  {quotaBadge.label}
                </span>
              )}
              {toolCount > 0 && (
                <span className="text-slate-400">{toolCount} tools</span>
              )}
              {totalTokens > 0 && (
                <span className="text-slate-400">{formatCompactTokens(totalTokens)} tok</span>
              )}
              {finalDuration && (
                <span className="inline-flex items-center gap-1 text-slate-400">
                  <Clock className="w-2.5 h-2.5" />
                  {finalDuration}
                </span>
              )}
              {parsedOutput?.hitStepCap && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px]">
                  step cap reached
                </span>
              )}
            </div>

            <div className="flex items-center p-0.5 rounded-lg bg-[#0f131c] border border-white/[0.07] text-[10.5px]">
              <button
                type="button"
                onClick={() => setInnerTab("summary")}
                className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                  innerTab === "summary"
                    ? "bg-[#1e273a] text-white font-medium"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Summary
              </button>
              {childSessionId && onLoadChildTrace && (
                <button
                  type="button"
                  onClick={() => setInnerTab("trace")}
                  className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors inline-flex items-center gap-1 ${
                    innerTab === "trace"
                      ? "bg-[#1e273a] text-white font-medium"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Terminal className="w-2.5 h-2.5" />
                  <span>Trace{toolCount > 0 ? ` (${toolCount})` : ""}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setInnerTab("prompt")}
                className={`px-2 py-0.5 rounded-md cursor-pointer transition-colors ${
                  innerTab === "prompt"
                    ? "bg-[#1e273a] text-white font-medium"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Brief
              </button>
            </div>
          </div>

          {/* Tab content */}
          {innerTab === "summary" && (
            <div>
              {isError ? (
                <pre className="font-mono text-[11px] text-rose-300 bg-rose-950/30 border border-rose-500/25 rounded-lg p-2.5 overflow-x-auto whitespace-pre-wrap break-words">
                  {state.error}
                </pre>
              ) : parsedOutput?.cleanMarkdown ? (
                <div className="rounded-lg bg-[#0d1119] border border-white/[0.06] px-3 py-2.5 max-h-80 overflow-y-auto text-[12.5px]">
                  <MarkdownView text={parsedOutput.cleanMarkdown} />
                </div>
              ) : isRunning ? (
                <div className="rounded-lg bg-[#0d1119] border border-[#5b8cff]/20 px-3 py-2.5 flex items-center gap-2 text-[12px] text-slate-300">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#7aa2ff] shrink-0" />
                  <span className={`font-mono text-[11.5px] truncate ${runningSubtitleClass}`}>
                    {liveActivity?.label || "Subagent is running in parallel…"}
                  </span>
                </div>
              ) : (
                <div className="text-[11.5px] text-slate-500 italic">No output recorded.</div>
              )}
            </div>
          )}

          {innerTab === "trace" && (
            <div className="space-y-1.5 max-h-96 overflow-y-auto pr-0.5">
              {traceLoading && (
                <div className="flex items-center gap-2 text-[11.5px] text-slate-400 py-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#7aa2ff]" />
                  <span>Loading subagent execution trace…</span>
                </div>
              )}
              {traceError && (
                <div className="text-[11.5px] text-rose-300 bg-rose-950/30 border border-rose-500/25 rounded-lg px-2.5 py-1.5">
                  {traceError}
                </div>
              )}
              {!traceLoading && !traceError && traceMessages && (
                <>
                  {traceMessages
                    .filter((m) => m.info.role === "assistant")
                    .flatMap((m) =>
                      m.parts.map((p) => ({ msg: m, part: p }))
                    )
                    .filter(({ part: p }) => p.type === "tool" || p.type === "reasoning")
                    .map(({ msg, part: p }) => {
                      if (p.type === "tool") {
                        return (
                          <ToolCard
                            key={p.id}
                            part={p}
                            turnCompleted={!isRunning}
                            turnAborted={Boolean(msg.info.error)}
                          />
                        );
                      }
                      if (p.type === "reasoning" && p.text.trim()) {
                        return (
                          <div
                            key={p.id}
                            className="rounded-lg border border-violet-400/20 bg-violet-950/15 px-2.5 py-1.5 text-[11px] font-mono text-violet-200/80 whitespace-pre-wrap max-h-32 overflow-y-auto"
                          >
                            {p.text.trim().slice(0, 600)}
                            {p.text.length > 600 ? "…" : ""}
                          </div>
                        );
                      }
                      return null;
                    })}
                  {traceMessages.every(
                    (m) =>
                      m.info.role !== "assistant" ||
                      m.parts.every((p) => p.type !== "tool" && p.type !== "reasoning")
                  ) && (
                    <div className="text-[11.5px] text-slate-500 italic py-1">
                      Direct 1-step reply (no tool calls inside subagent).
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {innerTab === "prompt" && (
            <pre className="font-mono text-[11px] text-slate-300 bg-[#0d1119] border border-white/[0.06] rounded-lg p-2.5 overflow-x-auto max-h-64 whitespace-pre-wrap break-words">
              {meta.prompt || "(No prompt recorded)"}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};

export interface SubagentSwarmCardProps {
  parts: OcToolPart[];
  subagentLiveById?: Record<string, SubagentLiveStats>;
  agents?: OcAgent[];
  turnCompleted: boolean;
  turnAborted: boolean;
  onLoadChildTrace?: (childSessionId: string) => Promise<OcMessageBundle[]>;
  onAbortSubagent?: (childSessionId: string, reason?: string) => void;
  watchdogMode?: WatchdogMode;
  onCycleWatchdogMode?: () => void;
}

/**
 * Claude-Code-grade Parallel Subagent Orchestration Deck:
 * - Single `task` call -> sleek compact SubagentRow card.
 * - 2+ `task` calls in parallel -> unified Parallel Swarm Deck with live wave
 *   progress, quota tier pills, zero-token Watchdog guard, aggregated
 *   tools/tokens/wall-clock time, and 1-click drill-down into Summary, Trace, and Brief.
 */
export const SubagentSwarmCard: React.FC<SubagentSwarmCardProps> = ({
  parts,
  subagentLiveById,
  agents,
  turnCompleted,
  turnAborted,
  onLoadChildTrace,
  onAbortSubagent,
  watchdogMode = "warn",
  onCycleWatchdogMode,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  const stats = useMemo(() => {
    let running = 0;
    let completed = 0;
    let errored = 0;
    let totalTools = 0;
    let totalTokens = 0;
    let earliestStart = Infinity;
    let latestEnd = 0;
    const providerSet = new Set<string>();

    for (const part of parts) {
      const st = part.state;
      const rawRun = st.status === "running" || st.status === "pending";
      if (rawRun && !turnCompleted) running += 1;
      else if (st.status === "error") errored += 1;
      else completed += 1;

      const meta = extractSubagentMeta(part, undefined, agents);
      const live = meta.childSessionId ? subagentLiveById?.[meta.childSessionId] : undefined;
      const resolved = extractSubagentMeta(part, live, agents);
      if (resolved.providerID) providerSet.add(resolved.providerID);
      if (live) {
        totalTools += live.toolCount;
        totalTokens += live.totalTokens;
      }

      if ("time" in st && st.time?.start) {
        const s = st.time.start > 1e12 ? st.time.start : st.time.start * 1000;
        if (s < earliestStart) earliestStart = s;
      }
      if ((st.status === "completed" || st.status === "error") && st.time?.end) {
        const e = st.time.end > 1e12 ? st.time.end : st.time.end * 1000;
        if (e > latestEnd) latestEnd = e;
      }
    }

    const wallMs =
      earliestStart < Infinity && latestEnd > earliestStart ? latestEnd - earliestStart : null;

    return {
      running,
      completed,
      errored,
      totalTools,
      totalTokens,
      wallDuration: formatDurationMs(wallMs),
      providers: Array.from(providerSet),
    };
  }, [parts, subagentLiveById, agents, turnCompleted]);

  if (parts.length === 0) return null;

  // Single subagent -> crisp standalone card without extra wrapper chrome
  if (parts.length === 1) {
    const part = parts[0];
    const meta = extractSubagentMeta(part, undefined, agents);
    const live = meta.childSessionId ? subagentLiveById?.[meta.childSessionId] : undefined;
    return (
      <SubagentRow
        part={part}
        live={live}
        agents={agents}
        turnCompleted={turnCompleted}
        turnAborted={turnAborted}
        standalone
        onLoadChildTrace={onLoadChildTrace}
        onAbortSubagent={onAbortSubagent}
        watchdogMode={watchdogMode}
      />
    );
  }

  const anyRunning = stats.running > 0;
  const anyError = stats.errored > 0;

  return (
    <div
      className={`my-2 rounded-2xl border overflow-hidden transition-all duration-200 ${
        anyRunning
          ? "border-[#5b8cff]/40 bg-[#0f1422]/90 shadow-[0_0_24px_rgba(91,140,255,0.09)]"
          : anyError
            ? "border-amber-500/30 bg-[#12131c]/85"
            : "border-white/[0.08] bg-[#0f131c]/80"
      }`}
    >
      {/* Parallel Wave Header */}
      <button
        type="button"
        onClick={() => setCollapsed((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 bg-white/[0.02] hover:bg-white/[0.035] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {anyRunning ? (
            <Sparkles className="w-3.5 h-3.5 text-[#7aa2ff] animate-pulse shrink-0" />
          ) : (
            <Layers className="w-3.5 h-3.5 text-emerald-400/85 shrink-0" />
          )}

          <span className="text-[11.5px] font-semibold text-slate-200 truncate">
            {anyRunning
              ? `Parallel Subagents · ${stats.running}/${parts.length} running`
              : `${parts.length} Parallel Subagents`}
          </span>

          {/* Quota badges */}
          <div className="hidden sm:flex items-center gap-1">
            {stats.providers.slice(0, 2).map((pid) => {
              const badge = getQuotaTierBadge(pid);
              if (!badge) return null;
              return (
                <span
                  key={pid}
                  className={`px-1.5 py-0.5 rounded-md border text-[9.5px] font-medium ${badge.pillClass}`}
                >
                  {badge.label}
                </span>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 font-mono text-[10.5px] tabular-nums">
          {anyRunning && onCycleWatchdogMode && (
            <span
              role="button"
              tabIndex={0}
              title={`Subagent Watchdog (${watchdogMode}): detects coder read-loops, stuck tools, and silent stalls at 0 tokens. Click to cycle Auto → Warn → Off.`}
              onClick={(e) => {
                e.stopPropagation();
                onCycleWatchdogMode();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  onCycleWatchdogMode();
                }
              }}
              className={`hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[9.5px] font-sans font-medium transition-colors cursor-pointer ${
                watchdogMode === "auto"
                  ? "bg-emerald-500/12 border-emerald-400/30 text-emerald-300 hover:bg-emerald-500/20"
                  : watchdogMode === "warn"
                    ? "bg-amber-500/12 border-amber-400/30 text-amber-200 hover:bg-amber-500/20"
                    : "bg-white/[0.04] border-white/[0.08] text-slate-500 hover:text-slate-300"
              }`}
            >
              <ShieldAlert className="w-2.5 h-2.5" />
              Watchdog: {watchdogMode === "auto" ? "Auto" : watchdogMode === "warn" ? "Warn" : "Off"}
            </span>
          )}
          {stats.totalTools > 0 && (
            <span className="hidden md:inline text-slate-500">{stats.totalTools} tools</span>
          )}
          {stats.totalTokens > 0 && (
            <span className="hidden lg:inline text-slate-500">
              {formatCompactTokens(stats.totalTokens)} tok
            </span>
          )}
          {anyRunning ? (
            <span className="inline-flex items-center gap-1 text-[#9cb9ff]">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>{stats.completed}/{parts.length}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-emerald-400/85">
              <Check className="w-3 h-3" />
              <span>{stats.wallDuration || `${stats.completed}/${parts.length}`}</span>
            </span>
          )}
          {collapsed ? (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
          )}
        </div>
      </button>

      {/* Stacked Subagent Rows */}
      {!collapsed && (
        <div className="border-t border-white/[0.06]">
          {parts.map((part) => {
            const meta = extractSubagentMeta(part, undefined, agents);
            const live = meta.childSessionId ? subagentLiveById?.[meta.childSessionId] : undefined;
            return (
              <SubagentRow
                key={part.id}
                part={part}
                live={live}
                agents={agents}
                turnCompleted={turnCompleted}
                turnAborted={turnAborted}
                onLoadChildTrace={onLoadChildTrace}
                onAbortSubagent={onAbortSubagent}
                watchdogMode={watchdogMode}
              />
            );
          })}
        </div>
      )}
    </div>
  );
};
