import React, { useState } from "react";
import { ShieldAlert, HelpCircle, Check, ShieldCheck, X, Bot, Loader2, BookmarkCheck } from "lucide-react";
import { AutoReviewUiState, OcPermissionRequest, OcQuestionRequest } from "../lib/types";
import { suggestClientPermissionPattern } from "../lib/harnessHelpers";

interface PermissionBannerProps {
  permissions: OcPermissionRequest[];
  reviewStates?: Record<string, AutoReviewUiState>;
  questions: OcQuestionRequest[];
  onReplyPermission: (id: string, reply: "once" | "always" | "reject", message?: string) => Promise<void>;
  onSaveProjectAllowRule?: (perm: OcPermissionRequest, pattern: string) => Promise<void>;
  onReplyQuestion: (id: string, answers: string[][]) => Promise<void>;
  onRejectQuestion: (id: string) => Promise<void>;
  /** childSessionId -> "agent: description" for requests raised by subagents. */
  sourceLabels?: Record<string, string>;
}

export const PermissionBanner: React.FC<PermissionBannerProps> = ({
  permissions,
  reviewStates,
  questions,
  onReplyPermission,
  onSaveProjectAllowRule,
  onReplyQuestion,
  onRejectQuestion,
  sourceLabels,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [questionDrafts, setQuestionDrafts] = useState<Record<string, Record<number, string[]>>>({});
  const [customText, setCustomText] = useState<Record<string, string>>({});

  if (permissions.length === 0 && questions.length === 0) return null;

  return (
    <div className="space-y-2.5 my-3">
      {permissions.map((perm) => {
        const review = reviewStates?.[perm.id];
        const isReviewing = review?.status === "reviewing";
        const isEscalated = review?.status === "escalated";
        return (
          <div
            key={perm.id}
            className={`rounded-xl border p-3.5 transition-colors ${
              isReviewing
                ? "border-accent/25 bg-accent/[0.06]"
                : "border-line-medium bg-white/[0.04]"
            }`}
          >
            <div className="flex items-start gap-2.5">
              {isReviewing ? (
                <Bot className="w-4 h-4 text-ink-2 mt-0.5 shrink-0" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-warn mt-0.5 shrink-0" />
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`text-[13px] font-semibold ${
                      isReviewing ? "text-zinc-100" : "text-ink"
                    }`}
                  >
                    {isReviewing
                      ? "Auto-Review Subagent"
                      : isEscalated
                        ? "Escalated for Approval"
                        : "Permission Required"}
                  </span>
                  <span className="font-mono text-meta px-1.5 py-0.5 rounded bg-white/[0.04] text-warn border border-line-medium">
                    {perm.permission}
                  </span>
                  {sourceLabels?.[perm.sessionID] && (
                    <span
                      className="inline-flex items-center gap-1 text-meta px-2 py-0.5 rounded-md bg-accent/10 text-accent-pale border border-accent/25 max-w-[320px] truncate"
                      title={`Requested by subagent ${sourceLabels[perm.sessionID]}`}
                    >
                      <Bot className="w-3 h-3 shrink-0" />
                      {sourceLabels[perm.sessionID]}
                    </span>
                  )}
                  {isReviewing && (
                    <span className="inline-flex items-center gap-1.5 text-meta px-2 py-0.5 rounded-md bg-accent/10 text-accent-pale border border-accent/25">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Reviewing command…
                    </span>
                  )}
                  {isEscalated && review?.risk && (
                    <span
                      className={`text-meta font-mono px-1.5 py-0.5 rounded border ${
                        review.risk === "high"
                          ? "bg-white/[0.04] text-err border-line-medium"
                          : review.risk === "medium"
                            ? "bg-white/[0.04] text-warn border-line-medium"
                            : "bg-zinc-500/15 text-zinc-300 border-line-medium"
                      }`}
                    >
                      {review.risk} risk
                    </span>
                  )}
                </div>
                {isEscalated && review?.reason && (
                  <div className="mt-2 flex items-start gap-2 rounded-lg bg-surface border border-line-medium px-2.5 py-1.5 text-[12px] text-ink">
                    <Bot className="w-3.5 h-3.5 text-ink-3 mt-0.5 shrink-0" />
                    <span className="break-words">{review.reason}</span>
                  </div>
                )}
                {perm.patterns.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {perm.patterns.map((p, idx) => (
                      <div
                        key={idx}
                        className="font-mono text-[11.5px] text-zinc-200 bg-panel border border-line-medium rounded px-2.5 py-1 break-all"
                      >
                        {p}
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex items-center gap-2 mt-3 flex-wrap">
                  <button
                    type="button"
                    disabled={busyId === perm.id}
                    onClick={async () => {
                      setBusyId(perm.id);
                      try {
                        await onReplyPermission(perm.id, "once");
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-accent hover:bg-accent-hover text-accent-fg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Allow Once
                  </button>
                  <button
                    type="button"
                    disabled={busyId === perm.id}
                    onClick={async () => {
                      setBusyId(perm.id);
                      try {
                        // "Always" must survive new sessions/subagents: the engine's own
                        // approval is session-scoped, so also persist a project allow rule
                        // (Studio auto-replies future matching requests from any subagent).
                        if (onSaveProjectAllowRule && perm.patterns.length > 0) {
                          await onSaveProjectAllowRule(
                            perm,
                            suggestClientPermissionPattern(perm.permission, perm.patterns)
                          );
                        }
                        await onReplyPermission(perm.id, "always");
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    title={
                      onSaveProjectAllowRule && perm.patterns.length > 0
                        ? `Allow now and remember for this project (all sessions & subagents): ${perm.permission}(${suggestClientPermissionPattern(perm.permission, perm.patterns)})`
                        : "Allow for this session"
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-white/[0.04] hover:bg-white/[0.04] text-ok border border-line-medium transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Always Allow
                  </button>
                  {onSaveProjectAllowRule && perm.patterns.length > 0 && (() => {
                    const suggested = suggestClientPermissionPattern(perm.permission, perm.patterns);
                    return (
                      <button
                        type="button"
                        disabled={busyId === perm.id}
                        title={`Save permanent project rule: allow ${perm.permission}(${suggested})`}
                        onClick={async () => {
                          setBusyId(perm.id);
                          try {
                            await onSaveProjectAllowRule(perm, suggested);
                            await onReplyPermission(perm.id, "once");
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium bg-zinc-400/15 hover:bg-zinc-400/25 text-zinc-200 border border-line-medium transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <BookmarkCheck className="w-3.5 h-3.5" />
                        Remember <span className="font-mono text-meta">{suggested}</span>
                      </button>
                    );
                  })()}
                  <button
                    type="button"
                    disabled={busyId === perm.id}
                    onClick={async () => {
                      setBusyId(perm.id);
                      try {
                        await onReplyPermission(perm.id, "reject");
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-white/[0.04] hover:bg-white/[0.04] text-err border border-line-medium transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <X className="w-3.5 h-3.5" />
                    Reject
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}

      {questions.map((qReq) => {
        const drafts = questionDrafts[qReq.id] || {};
        return (
          <div
            key={qReq.id}
            className="rounded-xl border border-line-strong bg-surface p-3.5"
          >
            <div className="flex items-start gap-2.5">
              <HelpCircle className="w-4 h-4 text-ink-2 mt-0.5 shrink-0" />
              <div className="flex-1 space-y-3">
                {qReq.questions.map((q, qIdx) => {
                  const selected = drafts[qIdx] || [];
                  return (
                    <div key={qIdx} className="space-y-1.5">
                      <div className="text-meta text-ink-3">
                        {q.header}
                      </div>
                      <div className="text-[13px] text-zinc-100">{q.question}</div>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {q.options.map((opt) => {
                          const active = selected.includes(opt.label);
                          return (
                            <button
                              key={opt.label}
                              type="button"
                              onClick={() => {
                                setQuestionDrafts((prev) => {
                                  const cur = prev[qReq.id]?.[qIdx] || [];
                                  const next = q.multiple
                                    ? active
                                      ? cur.filter((x) => x !== opt.label)
                                      : [...cur, opt.label]
                                    : [opt.label];
                                  return {
                                    ...prev,
                                    [qReq.id]: { ...(prev[qReq.id] || {}), [qIdx]: next },
                                  };
                                });
                              }}
                              className={`px-2.5 py-1.5 rounded-lg text-[12px] border text-left transition-colors cursor-pointer ${
                                active
                                  ? "bg-accent/10 border-accent text-white"
                                  : "bg-surface border-line-medium text-zinc-300 hover:border-line-medium"
                              }`}
                            >
                              <div className="font-medium">{opt.label}</div>
                              {opt.description && (
                                <div className="text-meta text-ink-2">{opt.description}</div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                      {q.custom !== false && (
                        <input
                          type="text"
                          value={customText[`${qReq.id}:${qIdx}`] || ""}
                          onChange={(e) =>
                            setCustomText((p) => ({
                              ...p,
                              [`${qReq.id}:${qIdx}`]: e.target.value,
                            }))
                          }
                          placeholder="Or type custom answer..."
                          className="mt-1 w-full bg-panel border border-line-medium rounded-lg px-2.5 py-1.5 text-[12px] text-zinc-200 placeholder:text-ink-3 focus:outline-none focus:border-accent"
                        />
                      )}
                    </div>
                  );
                })}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyId === qReq.id}
                    onClick={async () => {
                      setBusyId(qReq.id);
                      try {
                        const answers = qReq.questions.map((_, idx) => {
                          const picked = drafts[idx] || [];
                          const typed = (customText[`${qReq.id}:${idx}`] || "").trim();
                          return typed ? [...picked, typed] : picked.length ? picked : [""];
                        });
                        await onReplyQuestion(qReq.id, answers);
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg text-[12px] font-medium bg-accent hover:bg-accent-hover text-accent-fg cursor-pointer"
                  >
                    Submit Answer
                  </button>
                  <button
                    type="button"
                    disabled={busyId === qReq.id}
                    onClick={async () => {
                      setBusyId(qReq.id);
                      try {
                        await onRejectQuestion(qReq.id);
                      } finally {
                        setBusyId(null);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg text-[12px] text-ink-2 hover:text-zinc-200 bg-surface border border-line-medium cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
};
