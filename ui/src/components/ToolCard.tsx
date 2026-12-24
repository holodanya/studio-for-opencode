import React, { useEffect, useState } from "react";
import {
  Terminal,
  FileCode2,
  Pencil,
  Search,
  Wrench,
  Check,
  XCircle,
  Loader2,
  ChevronRight,
  ChevronDown,
  Sparkles,
} from "lucide-react";
import { OcToolPart } from "../lib/types";
import { formatCompactDurationSec } from "../lib/turnMetrics";

function getToolSummary(part: OcToolPart): string {
  const state = part.state;
  if ("title" in state && state.title) return state.title;
  const input = state.input || {};
  if (typeof input.command === "string") return input.command;
  if (typeof input.filePath === "string") return input.filePath;
  if (typeof input.path === "string") return input.path;
  if (typeof input.pattern === "string") return input.pattern;
  if (typeof input.query === "string") return input.query;
  if (typeof input.url === "string") return input.url;
  const keys = Object.keys(input);
  if (keys.length === 0) return "";
  const firstVal = input[keys[0]];
  return typeof firstVal === "string"
    ? firstVal.slice(0, 90)
    : JSON.stringify(firstVal).slice(0, 90);
}

function getToolIcon(tool: string): React.ReactNode {
  const t = tool.toLowerCase();
  if (t.includes("bash") || t.includes("shell") || t.includes("exec")) {
    return <Terminal className="w-3.5 h-3.5 text-amber-300/85 shrink-0" />;
  }
  if (t.includes("read") || t.includes("view") || t.includes("file")) {
    return <FileCode2 className="w-3.5 h-3.5 text-sky-300/85 shrink-0" />;
  }
  if (t.includes("edit") || t.includes("write") || t.includes("patch")) {
    return <Pencil className="w-3.5 h-3.5 text-emerald-300/85 shrink-0" />;
  }
  if (t.includes("grep") || t.includes("glob") || t.includes("search") || t.includes("find")) {
    return <Search className="w-3.5 h-3.5 text-indigo-300/85 shrink-0" />;
  }
  if (t.startsWith("ctx_") || t.includes("context")) {
    return <Sparkles className="w-3.5 h-3.5 text-violet-300/85 shrink-0" />;
  }
  return <Wrench className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
}

function formatDuration(start?: number, end?: number): string | null {
  if (!start || !end || end < start) return null;
  const sMs = start > 1e12 ? start : start * 1000;
  const eMs = end > 1e12 ? end : end * 1000;
  return formatCompactDurationSec((eMs - sMs) / 1000);
}

export const ToolCard: React.FC<{
  part: OcToolPart;
  /** True when the parent assistant turn has already finished (or session is idle). */
  turnCompleted?: boolean;
  /** True when the parent assistant turn terminated with an error/abort. */
  turnAborted?: boolean;
}> = ({ part, turnCompleted = false, turnAborted = false }) => {
  const [open, setOpen] = useState(part.state.status === "error");
  const [liveSec, setLiveSec] = useState<number | null>(null);
  const { state } = part;
  const summary = getToolSummary(part);
  const icon = getToolIcon(part.tool);

  const duration =
    state.status === "completed" || state.status === "error"
      ? formatDuration(state.time?.start, state.time?.end)
      : null;

  const isPendingArgs = state.status === "pending" && !turnCompleted;
  const isExecuting = state.status === "running" && !turnCompleted;
  const rawRunning = state.status === "running" || state.status === "pending";
  const isRunning = isPendingArgs || isExecuting;
  const isSettledAborted = rawRunning && turnCompleted && turnAborted;
  const isSettledDone = rawRunning && turnCompleted && !turnAborted;
  const isError = state.status === "error";

  const execStart = state.status === "running" ? state.time?.start : undefined;
  useEffect(() => {
    if (!isExecuting || !execStart) {
      setLiveSec(null);
      return;
    }
    const startMs = execStart > 1e12 ? execStart : execStart * 1000;
    const tick = () => setLiveSec(Math.max(0, (Date.now() - startMs) / 1000));
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [isExecuting, execStart]);

  return (
    <div
      className={`my-1 rounded-xl border transition-all duration-200 overflow-hidden ${
        isError
          ? "border-rose-500/35 bg-rose-950/15"
          : isPendingArgs
            ? "border-violet-400/35 bg-[#151424]/85 shadow-[0_0_16px_rgba(167,139,250,0.08)]"
            : isExecuting
              ? "border-[#5b8cff]/40 bg-[#121726]/90 shadow-[0_0_18px_rgba(91,140,255,0.08)]"
              : "border-white/[0.06] bg-[#10131b]/70 hover:border-white/[0.12] hover:bg-[#121621]/85"
      }`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-left transition-colors cursor-pointer"
      >
        {icon}

        <div className="min-w-0 flex-1 flex items-center gap-2">
          <span
            className={`font-mono text-[11.5px] font-medium shrink-0 ${
              isRunning ? "text-slate-100" : isError ? "text-rose-200" : "text-slate-300"
            }`}
          >
            {part.tool}
          </span>
          {summary && (
            <span className="font-mono text-[11px] text-slate-500 truncate">{summary}</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 ml-auto shrink-0">
          {isPendingArgs ? (
            <span
              title="Model is still generating tool arguments"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-violet-500/15 text-[10px] font-medium text-violet-200"
            >
              <Loader2 className="w-2.5 h-2.5 animate-spin" />
              Writing…
            </span>
          ) : isExecuting ? (
            <span
              title="Tool is currently executing"
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#5b8cff]/15 text-[10px] font-medium font-mono tabular-nums text-[#9cb9ff]"
            >
              <Loader2 className="w-2.5 h-2.5 animate-spin" />
              Running{liveSec !== null && liveSec >= 0.5 ? ` · ${formatCompactDurationSec(liveSec)}` : ""}
            </span>
          ) : isSettledAborted ? (
            <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-amber-400/80">
              <XCircle className="w-3 h-3" />
              Stopped
            </span>
          ) : state.status === "completed" || isSettledDone ? (
            <span className="inline-flex items-center gap-1 text-[10.5px] font-mono tabular-nums text-emerald-400/75">
              <Check className="w-3 h-3" />
              {duration || "ok"}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[10.5px] font-mono tabular-nums text-rose-400">
              <XCircle className="w-3 h-3" />
              Error{duration ? ` · ${duration}` : ""}
            </span>
          )}
          {open ? (
            <ChevronDown className="w-3 h-3 text-slate-600" />
          ) : (
            <ChevronRight className="w-3 h-3 text-slate-600" />
          )}
        </div>
      </button>

      {open && (
        <div className="border-t border-white/[0.06] px-3 py-2.5 space-y-2 text-[12px] bg-[#0b0e14]/75">
          {state.input && Object.keys(state.input).length > 0 && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1 px-0.5">
                Arguments
              </div>
              <pre className="font-mono text-[11px] text-slate-300 bg-[#090b10] border border-white/[0.05] rounded-lg p-2.5 overflow-x-auto max-h-52 whitespace-pre-wrap break-all">
                {JSON.stringify(state.input, null, 2)}
              </pre>
            </div>
          )}

          {state.status === "completed" && state.output && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1 px-0.5">
                Output
              </div>
              <pre className="font-mono text-[11px] text-slate-300 bg-[#090b10] border border-white/[0.05] rounded-lg p-2.5 overflow-x-auto max-h-72 whitespace-pre-wrap break-words">
                {state.output.length > 6000
                  ? state.output.slice(0, 6000) +
                    `\n... [${state.output.length - 6000} chars truncated]`
                  : state.output}
              </pre>
            </div>
          )}

          {state.status === "error" && (
            <div>
              <div className="text-[10px] uppercase tracking-wider text-rose-400 font-semibold mb-1 px-0.5">
                Error
              </div>
              <pre className="font-mono text-[11px] text-rose-300 bg-rose-950/30 border border-rose-500/25 rounded-lg p-2.5 overflow-x-auto whitespace-pre-wrap break-words">
                {state.error}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
