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
            className={`rounded-xl border p-3.5 shadow-lg shadow-black/30 transition-colors ${
              isReviewing
                ? "border-[#5b8cff]/45 bg-[#5b8cff]/[0.06]"
                : "border-amber-500/40 bg-amber-500/[0.06]"
            }`}
          >
            <div className="flex items-start gap-2.5">
              {isReviewing ? (
                <Bot className="w-4 h-4 text-[#7aa2ff] mt-0.5 shrink-0" />
              ) : (
                <ShieldAlert className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
              )}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`text-[13px] font-semibold ${
                      isReviewing ? "text-slate-100" : "text-amber-100"
                    }`}
                  >
                    {isReviewing
                      ? "Auto-Review Subagent"
                      : isEscalated
                        ? "Escalated for Approval"
                        : "Permission Required"}
                  </span>
                  <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                    {perm.permission}
                  </span>
                  {sourceLabels?.[perm.sessionID] && (
                    <span
                      className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-[#5b8cff]/12 text-[#9cb9ff] border border-[#5b8cff]/30 max-w-[320px] truncate"
                      title={`Requested by subagent ${sourceLabels[perm.sessionID]}`}
                    >
                      <Bot className="w-3 h-3 shrink-0" />
                      {sourceLabels[perm.sessionID]}
                    </span>
                  )}
                  {isReviewing && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] px-2 py-0.5 rounded-full bg-[#5b8cff]/15 text-[#9cb9ff] border border-[#5b8cff]/30">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Reviewing command…
                    </span>
                  )}
                  {isEscalated && review?.risk && (
                    <span
                      className={`text-[10.5px] font-mono uppercase px-1.5 py-0.5 rounded border ${
                        review.risk === "high"
                          ? "bg-rose-500/15 text-rose-300 border-rose-500/35"
                          : review.risk === "medium"
                            ? "bg-amber-500/15 text-amber-300 border-amber-500/35"
                            : "bg-slate-500/15 text-slate-300 border-slate-500/35"
                      }`}
                    >
                      {review.risk} risk
                    </span>
                  )}
                </div>
                {isEscalated && review?.reason && (
                  <div className="mt-2 flex items-start gap-2 rounded-lg bg-[#111521] border border-amber-500/25 px-2.5 py-1.5 text-[12px] text-amber-100/95">
                    <Bot className="w-3.5 h-3.5 text-amber-300 mt-0.5 shrink-0" />
                    <span className="break-words">{review.reason}</span>
                  </div>
                )}
                {perm.patterns.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {perm.patterns.map((p, idx) => (
                      <div
                        key={idx}
                        className="font-mono text-[11.5px] text-slate-200 bg-[#0d1017] border border-[#242a38] rounded px-2.5 py-1 break-all"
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
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#5b8cff] hover:bg-[#4a7bf0] text-white transition-colors cursor-pointer disabled:opacity-50"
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
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 transition-colors cursor-pointer disabled:opacity-50"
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
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-200 border border-indigo-500/35 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <BookmarkCheck className="w-3.5 h-3.5" />
                        Remember <span className="font-mono text-[10.5px]">{suggested}</span>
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
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 transition-colors cursor-pointer disabled:opacity-50"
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
            className="rounded-xl border border-[#5b8cff]/40 bg-[#5b8cff]/[0.06] p-3.5 shadow-lg shadow-black/30"
          >
            <div className="flex items-start gap-2.5">
              <HelpCircle className="w-4 h-4 text-[#7aa2ff] mt-0.5 shrink-0" />
              <div className="flex-1 space-y-3">
                {qReq.questions.map((q, qIdx) => {
                  const selected = drafts[qIdx] || [];
                  return (
                    <div key={qIdx} className="space-y-1.5">
                      <div className="text-[11px] uppercase tracking-wider text-[#7aa2ff] font-semibold">
                        {q.header}
                      </div>
                      <div className="text-[13px] text-slate-100">{q.question}</div>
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
                                  ? "bg-[#5b8cff]/25 border-[#5b8cff] text-white"
                                  : "bg-[#121620] border-[#262d3d] text-slate-300 hover:border-slate-500"
                              }`}
                            >
                              <div className="font-medium">{opt.label}</div>
                              {opt.description && (
                                <div className="text-[11px] text-slate-400">{opt.description}</div>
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
                          className="mt-1 w-full bg-[#0d1017] border border-[#242a38] rounded-lg px-2.5 py-1.5 text-[12px] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-[#5b8cff]"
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
                    className="px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#5b8cff] hover:bg-[#4a7bf0] text-white cursor-pointer"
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
                    className="px-3 py-1.5 rounded-lg text-[12px] text-slate-400 hover:text-slate-200 bg-[#151923] border border-[#252b3a] cursor-pointer"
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
