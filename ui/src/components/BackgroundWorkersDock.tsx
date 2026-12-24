import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Square } from "lucide-react";
import type { SubagentLiveStats } from "../lib/types";
import type { RunningBackgroundTask } from "../lib/subagentTelemetry";

/**
 * Minimal pinned dock for background subagents. The full SubagentSwarmCard stays
 * inline in the chat where the task was dispatched; this dock is only a compact,
 * always-visible status strip: one line per running worker + stop button.
 */

function formatElapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return `${m}m ${String(s % 60).padStart(2, "0")}s`;
}

function activityOf(live?: SubagentLiveStats): string {
  if (!live) return "starting…";
  if (live.activeTool?.name) return live.activeTool.name;
  switch (live.phase) {
    case "thinking":
      return "thinking";
    case "writing":
      return "writing";
    case "preparing-tool":
      return "preparing tool";
    case "waiting":
      return "waiting for model";
    default:
      return live.toolCount > 0 ? `${live.toolCount} tools` : "working";
  }
}

const AGENT_TONE: Record<string, string> = {
  coder: "text-emerald-300",
  "senior-coder": "text-cyan-300",
  "local-coder": "text-emerald-300",
  tester: "text-amber-300",
  reviewer: "text-fuchsia-300",
  architect: "text-violet-300",
  explore: "text-sky-300",
  researcher: "text-sky-300",
  general: "text-slate-300",
};

export const BackgroundWorkersDock: React.FC<{
  tasks: RunningBackgroundTask[];
  subagentLiveById?: Record<string, SubagentLiveStats>;
  onAbortSubagent?: (childSessionId: string, reason?: string) => void;
  children?: React.ReactNode;
}> = ({ tasks, subagentLiveById, onAbortSubagent, children }) => {
  const [now, setNow] = useState(() => Date.now());
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  if (tasks.length === 0) return null;

  return (
    <div className="sticky bottom-2 z-10 mt-4 rounded-xl border border-[#1f2a3d] bg-[#0b101c]/95 backdrop-blur shadow-[0_4px_18px_rgba(0,0,0,0.35)] text-[11.5px]">
      <button
        type="button"
        onClick={() => setCollapsed((v) => !v)}
        className="w-full flex items-center gap-2 px-3 py-1.5 text-slate-300 hover:text-white cursor-pointer"
        title={collapsed ? "Show background workers" : "Collapse"}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse shrink-0" />
        <span className="font-medium">Background workers</span>
        <span className="font-mono text-slate-500">{tasks.length} running</span>
        <span className="flex-1" />
        {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
      </button>

      {!collapsed && (
        <div className="px-2 pb-1.5 space-y-0.5">
          {tasks.map((t) => {
            const live = t.childSessionId ? subagentLiveById?.[t.childSessionId] : undefined;
            const tone = AGENT_TONE[t.subagentType] || "text-slate-300";
            return (
              <div
                key={t.partId}
                className="flex items-center gap-2 px-1.5 py-1 rounded-lg hover:bg-white/[0.03]"
              >
                <span className={`font-mono shrink-0 ${tone}`}>{t.subagentType || "agent"}</span>
                <span className="min-w-0 flex-1 truncate text-slate-200" title={t.description}>
                  {t.description}
                </span>
                <span className="hidden sm:inline max-w-[160px] truncate font-mono text-slate-500">
                  {activityOf(live)}
                </span>
                <span className="font-mono tabular-nums text-slate-400 shrink-0 w-[58px] text-right">
                  {t.startMs ? formatElapsed(now - t.startMs) : ""}
                </span>
                {onAbortSubagent && t.childSessionId && (
                  <button
                    type="button"
                    onClick={() => onAbortSubagent(t.childSessionId!)}
                    title="Stop this worker"
                    className="p-1 rounded-md text-slate-500 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer shrink-0"
                  >
                    <Square className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {children}
    </div>
  );
};
