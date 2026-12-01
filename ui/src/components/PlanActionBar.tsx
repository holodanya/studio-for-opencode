import React, { useState } from "react";
import { Check, Edit3, Play, Sparkles, X, Shield } from "lucide-react";

interface PlanActionBarProps {
  planText: string;
  busy: boolean;
  onApproveExecute: (planText: string) => Promise<void>;
  onCleanContextExecute: (planText: string) => Promise<void>;
  onExitPlanMode: () => void;
}

export const PlanActionBar: React.FC<PlanActionBarProps> = ({
  planText,
  busy,
  onApproveExecute,
  onCleanContextExecute,
  onExitPlanMode,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(planText);
  const [submitting, setSubmitting] = useState<"same" | "clean" | null>(null);

  const openEditor = () => {
    setDraft(planText);
    setEditing(true);
  };

  const runSame = async (text: string) => {
    setSubmitting("same");
    try {
      await onApproveExecute(text);
      setEditing(false);
    } finally {
      setSubmitting(null);
    }
  };

  const runClean = async (text: string) => {
    setSubmitting("clean");
    try {
      await onCleanContextExecute(text);
      setEditing(false);
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <>
      <div className="mb-2 rounded-xl border border-indigo-500/35 bg-indigo-500/[0.08] px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <Shield className="w-3.5 h-3.5 text-indigo-300 shrink-0" />
          <span className="text-[12px] font-medium text-indigo-100 truncate">
            Plan ready — review &amp; execute in Orchestrator
          </span>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          <button
            type="button"
            disabled={busy || submitting !== null}
            onClick={openEditor}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-medium bg-[#141926] hover:bg-[#1c2334] text-slate-200 border border-[#2a3347] cursor-pointer disabled:opacity-50"
          >
            <Edit3 className="w-3 h-3" />
            Edit Plan
          </button>
          <button
            type="button"
            disabled={busy || submitting !== null}
            onClick={() => void runSame(planText)}
            title="Switch to Orchestrator and execute in the current session"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-medium bg-[#5b8cff] hover:bg-[#4a7bf0] text-white cursor-pointer disabled:opacity-50"
          >
            <Play className="w-3 h-3" />
            {submitting === "same" ? "Starting…" : "Approve & Execute"}
          </button>
          <button
            type="button"
            disabled={busy || submitting !== null}
            onClick={() => void runClean(planText)}
            title="Start a brand-new session with ONLY this approved plan to save 40–70% context"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-medium bg-emerald-600/25 hover:bg-emerald-600/35 text-emerald-200 border border-emerald-500/40 cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-3 h-3" />
            {submitting === "clean" ? "Launching…" : "Clean Context & Execute"}
          </button>
          <button
            type="button"
            onClick={onExitPlanMode}
            title="Switch back to Orchestrator (Shift+Tab)"
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {editing && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setEditing(false);
          }}
          className="fixed inset-0 z-[9998] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="w-[720px] max-w-[94vw] max-h-[84vh] rounded-2xl border border-[#2a3348] bg-[#10131b] shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1f2534] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-indigo-300" />
                <span className="text-[13.5px] font-semibold text-slate-100">
                  Edit Implementation Plan
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex-1 overflow-hidden flex flex-col">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={16}
                className="w-full flex-1 resize-none rounded-xl bg-[#0a0d13] border border-[#252d3e] p-3 font-mono text-[12px] text-slate-200 focus:outline-none focus:border-indigo-500/60 leading-relaxed"
              />
            </div>
            <div className="px-4 py-3 border-t border-[#1f2534] flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-3 py-1.5 rounded-lg text-[12px] text-slate-300 hover:bg-white/[0.06] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting !== null || !draft.trim()}
                onClick={() => void runSame(draft)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#5b8cff] hover:bg-[#4a7bf0] text-white cursor-pointer disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                Execute Edited Plan
              </button>
              <button
                type="button"
                disabled={submitting !== null || !draft.trim()}
                onClick={() => void runClean(draft)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-emerald-600/25 hover:bg-emerald-600/35 text-emerald-200 border border-emerald-500/40 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Clean Context &amp; Execute
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
