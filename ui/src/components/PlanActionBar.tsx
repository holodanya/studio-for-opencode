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
      <div className="mb-2 rounded-xl border border-line-medium bg-surface px-3 py-2 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <Shield className="w-3.5 h-3.5 text-zinc-200 shrink-0" />
          <span className="text-[12px] font-medium text-zinc-100 truncate">
            Plan ready — review &amp; execute in Orchestrator
          </span>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap shrink-0">
          <button
            type="button"
            disabled={busy || submitting !== null}
            onClick={openEditor}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-medium bg-surface hover:bg-elevated text-zinc-200 border border-line-strong cursor-pointer disabled:opacity-50"
          >
            <Edit3 className="w-3 h-3" />
            Edit Plan
          </button>
          <button
            type="button"
            disabled={busy || submitting !== null}
            onClick={() => void runSame(planText)}
            title="Switch to Orchestrator and execute in the current session"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-medium bg-accent hover:bg-accent-hover text-accent-fg cursor-pointer disabled:opacity-50"
          >
            <Play className="w-3 h-3" />
            {submitting === "same" ? "Starting…" : "Approve & Execute"}
          </button>
          <button
            type="button"
            disabled={busy || submitting !== null}
            onClick={() => void runClean(planText)}
            title="Start a brand-new session with ONLY this approved plan to save 40–70% context"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-medium bg-white/[0.04] hover:bg-white/[0.04] text-ink-2 border border-line-medium cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-3 h-3" />
            {submitting === "clean" ? "Launching…" : "Clean Context & Execute"}
          </button>
          <button
            type="button"
            onClick={onExitPlanMode}
            title="Switch back to Orchestrator (Shift+Tab)"
            className="p-1 rounded-lg text-ink-2 hover:text-white hover:bg-white/[0.06] cursor-pointer"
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
          className="fixed inset-0 z-[9998] bg-black/60 flex items-center justify-center p-4"
        >
          <div className="w-[720px] max-w-[94vw] max-h-[84vh] rounded-2xl border border-line-medium bg-panel shadow-2xl flex flex-col overflow-hidden">
            <div className="px-4 py-3 border-b border-line flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-zinc-200" />
                <span className="text-[13.5px] font-semibold text-zinc-100">
                  Edit Implementation Plan
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="p-1 rounded-lg text-ink-2 hover:text-white hover:bg-white/[0.06] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 flex-1 overflow-hidden flex flex-col">
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                rows={16}
                className="w-full flex-1 resize-none rounded-xl bg-canvas border border-line-medium p-3 font-mono text-[12px] text-zinc-200 focus:outline-none focus:border-line-medium leading-relaxed"
              />
            </div>
            <div className="px-4 py-3 border-t border-line flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditing(false)}
                className="px-3 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-white/[0.06] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting !== null || !draft.trim()}
                onClick={() => void runSame(draft)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-accent hover:bg-accent-hover text-accent-fg cursor-pointer disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                Execute Edited Plan
              </button>
              <button
                type="button"
                disabled={submitting !== null || !draft.trim()}
                onClick={() => void runClean(draft)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-white/[0.04] hover:bg-white/[0.04] text-ink-2 border border-line-medium cursor-pointer disabled:opacity-50"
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
