import React, { useState } from "react";
import { CheckCircle2, Circle, ChevronDown, ChevronUp, Loader2, ListChecks } from "lucide-react";
import { OcTodoItem } from "../lib/types";
import { summarizeTodos } from "../lib/harnessHelpers";

interface TodoTrackerBarProps {
  todos: OcTodoItem[];
}

export const TodoTrackerBar: React.FC<TodoTrackerBarProps> = ({ todos }) => {
  const [expanded, setExpanded] = useState(false);
  const summary = summarizeTodos(todos);
  if (summary.total === 0) return null;

  return (
    <div className="mb-2 rounded-xl border border-[#242c3e] bg-[#121621]/95 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full px-3 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-white/[0.03] cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          <ListChecks className="w-3.5 h-3.5 text-[#7aa2ff] shrink-0" />
          <span className="font-mono text-[11px] text-[#9cb9ff] shrink-0">
            {summary.completed}/{summary.total}
          </span>
          <span className="text-[11.5px] text-slate-200 truncate">
            {summary.inProgress
              ? summary.inProgress.content
              : summary.completed === summary.total
                ? "All tasks completed"
                : "Task checklist"}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <div className="w-16 h-1.5 rounded-full bg-[#1e2536] overflow-hidden">
            <div
              className="h-full bg-emerald-400 transition-all duration-300"
              style={{ width: `${summary.pct}%` }}
            />
          </div>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="px-3 pb-2.5 pt-1 border-t border-[#1d2332] space-y-1 max-h-[180px] overflow-y-auto">
          {todos.map((item, idx) => {
            const done = item.status === "completed";
            const active = item.status === "in_progress";
            const cancelled = item.status === "cancelled";
            return (
              <div
                key={item.id || idx}
                className={`flex items-start gap-2 text-[11.5px] ${
                  done
                    ? "text-slate-500 line-through"
                    : cancelled
                      ? "text-slate-600 line-through"
                      : active
                        ? "text-slate-100 font-medium"
                        : "text-slate-300"
                }`}
              >
                {done ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 mt-0.5 shrink-0" />
                ) : active ? (
                  <Loader2 className="w-3.5 h-3.5 text-[#7aa2ff] animate-spin mt-0.5 shrink-0" />
                ) : (
                  <Circle className="w-3.5 h-3.5 text-slate-500 mt-0.5 shrink-0" />
                )}
                <span className="leading-snug">{item.content}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
