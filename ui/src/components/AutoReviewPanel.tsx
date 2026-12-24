import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  Trash2,
  Sparkles,
  Shield,
} from "lucide-react";
import { getStudioApi } from "../lib/api";
import {
  AutoReviewDecision,
  AutoReviewLogEntry,
  AutoReviewRejectMode,
  MachineTarget,
  OcProviderCatalog,
  SelectedModel,
} from "../lib/types";

interface AutoReviewPanelProps {
  machine: MachineTarget;
  catalog: OcProviderCatalog | null;
  reviewerModel: SelectedModel | null;
  onChangeReviewerModel: (model: SelectedModel | null) => Promise<void>;
  rejectMode?: AutoReviewRejectMode;
  onChangeRejectMode?: (mode: AutoReviewRejectMode) => Promise<void>;
  logEntries: AutoReviewLogEntry[];
  onRefreshLog: () => Promise<void>;
  onClearLog: () => Promise<void>;
}

const FAST_MODEL_RE = /(flash|fast|mini|haiku|nano|lite|small|turbo|8b|9b|12b|14b)/i;

function formatRelTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return new Date(ts).toLocaleDateString();
}

export const AutoReviewPanel: React.FC<AutoReviewPanelProps> = ({
  machine,
  catalog,
  reviewerModel,
  onChangeReviewerModel,
  rejectMode = "auto-reject",
  onChangeRejectMode,
  logEntries,
  onRefreshLog,
  onClearLog,
}) => {
  const [filter, setFilter] = useState<"all" | AutoReviewDecision>("all");
  const [savingModel, setSavingModel] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    void onRefreshLog();
  }, [machine, onRefreshLog]);

  // Build sorted list of connected models, putting fast/flash models in a Recommended group first
  const { fastOptions, otherOptions } = useMemo(() => {
    const fast: Array<{ key: string; label: string; providerID: string; modelID: string }> = [];
    const other: Array<{ key: string; label: string; providerID: string; modelID: string }> = [];
    if (!catalog) return { fastOptions: fast, otherOptions: other };
    const connectedSet = new Set(catalog.connected || []);
    for (const prov of catalog.all || []) {
      if (!connectedSet.has(prov.id)) continue;
      for (const [mid, m] of Object.entries(prov.models || {})) {
        const key = `${prov.id}/${mid}`;
        const displayName = m?.name && m.name !== mid ? `${m.name} (${prov.name})` : `${mid} (${prov.name})`;
        const item = { key, label: displayName, providerID: prov.id, modelID: mid };
        if (FAST_MODEL_RE.test(mid) || FAST_MODEL_RE.test(m?.name || "")) {
          fast.push(item);
        } else {
          other.push(item);
        }
      }
    }
    fast.sort((a, b) => a.label.localeCompare(b.label));
    other.sort((a, b) => a.label.localeCompare(b.label));
    return { fastOptions: fast, otherOptions: other };
  }, [catalog]);

  const currentKey = reviewerModel
    ? `${reviewerModel.providerID}/${reviewerModel.modelID}`
    : "__auto__";

  const handleModelSelect = useCallback(
    async (value: string) => {
      setSavingModel(true);
      try {
        if (value === "__auto__") {
          await onChangeReviewerModel(null);
        } else {
          const slash = value.indexOf("/");
          if (slash > 0) {
            await onChangeReviewerModel({
              providerID: value.slice(0, slash),
              modelID: value.slice(slash + 1),
            });
          }
        }
      } finally {
        setSavingModel(false);
      }
    },
    [onChangeReviewerModel]
  );

  const filteredEntries = useMemo(() => {
    if (filter === "all") return logEntries;
    return logEntries.filter((e) => e.decision === filter);
  }, [logEntries, filter]);

  const counts = useMemo(() => {
    let approve = 0;
    let ask = 0;
    let reject = 0;
    for (const e of logEntries) {
      if (e.decision === "approve") approve++;
      else if (e.decision === "ask") ask++;
      else if (e.decision === "reject") reject++;
    }
    return { approve, ask, reject };
  }, [logEntries]);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden text-zinc-200">
      {/* Dedicated Fast Reviewer Model selector */}
      <div className="p-3 border-b border-line bg-panel/80 space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-zinc-200">
            <Bot className="w-3.5 h-3.5 text-accent-bright" />
            <span>Reviewer Subagent Model</span>
          </div>
          <span className="text-caption font-mono text-ink-3">
            {savingModel ? "Saving…" : reviewerModel ? "Dedicated" : "Auto"}
          </span>
        </div>

        <select
          value={currentKey}
          disabled={savingModel}
          onChange={(e) => void handleModelSelect(e.target.value)}
          className="w-full px-2.5 py-1.5 rounded-xl bg-canvas border border-line-strong text-[11.5px] text-zinc-100 focus:outline-none focus:border-accent cursor-pointer"
        >
          <option value="__auto__">Auto — use active chat model</option>
          {reviewerModel &&
            !fastOptions.some((o) => o.key === currentKey) &&
            !otherOptions.some((o) => o.key === currentKey) && (
              <option value={currentKey}>{currentKey}</option>
            )}
          {fastOptions.length > 0 && (
            <optgroup label="Fast models (recommended)">
              {fastOptions.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          )}
          {otherOptions.length > 0 && (
            <optgroup label="All Connected Models">
              {otherOptions.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <p className="text-meta text-ink-3 leading-snug">
          Pick a fast flash model (e.g. Gemini Flash / DeepSeek Flash) so Auto-Review answers in ~1–2s even while your main chat runs a heavy model.
        </p>

        {/* Reject policy toggle: autonomous auto-reject vs manual pause */}
        {onChangeRejectMode && (
          <div className="pt-1.5 border-t border-line space-y-1.5">
            <div className="flex items-center justify-between text-meta">
              <span className="text-zinc-300 font-medium">When not approved</span>
              <span className="font-mono text-caption text-ink-3">
                {rejectMode === "auto-reject" ? "Autonomous" : "Manual pause"}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-canvas border border-line-medium text-meta">
              <button
                type="button"
                disabled={savingModel}
                onClick={async () => {
                  if (rejectMode === "auto-reject") return;
                  setSavingModel(true);
                  try {
                    await onChangeRejectMode("auto-reject");
                  } finally {
                    setSavingModel(false);
                  }
                }}
                className={`px-2 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                  rejectMode === "auto-reject"
                    ? "bg-active text-accent-pale border border-accent/25"
                    : "text-ink-2 hover:text-zinc-200"
                }`}
              >
                Auto-Cancel &amp; Continue
              </button>
              <button
                type="button"
                disabled={savingModel}
                onClick={async () => {
                  if (rejectMode === "escalate") return;
                  setSavingModel(true);
                  try {
                    await onChangeRejectMode("escalate");
                  } finally {
                    setSavingModel(false);
                  }
                }}
                className={`px-2 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                  rejectMode === "escalate"
                    ? "bg-white/[0.04] text-ink-2 border border-line-medium"
                    : "text-ink-2 hover:text-zinc-200"
                }`}
              >
                Pause &amp; Ask Me
              </button>
            </div>
            <p className="text-caption text-ink-3 leading-snug">
              {rejectMode === "auto-reject"
                ? "Automatically rejects unapproved commands with the reviewer's reason so the agent adjusts and keeps working without blocking."
                : "Pauses the session and waits for your manual Allow / Deny decision when a command is escalated."}
            </p>
          </div>
        )}
      </div>

      {/* Filter bar + actions */}
      <div className="px-3 py-2 border-b border-line flex items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1 flex-wrap">
          {(
            [
              { id: "all", label: `All (${logEntries.length})` },
              { id: "approve", label: `OK (${counts.approve})` },
              { id: "ask", label: `Ask (${counts.ask})` },
              { id: "reject", label: `Block (${counts.reject})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-2 py-0.5 rounded-lg text-meta font-medium transition-colors cursor-pointer ${
                filter === tab.id
                  ? "bg-elevated text-white border border-line-strong"
                  : "text-ink-2 hover:text-zinc-200 hover:bg-white/[0.04] border border-transparent"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            title="Refresh log"
            onClick={async () => {
              setRefreshing(true);
              try {
                await onRefreshLog();
              } finally {
                setRefreshing(false);
              }
            }}
            className="p-1 rounded-lg text-ink-2 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
          </button>
          {logEntries.length > 0 && (
            <button
              type="button"
              title="Clear decision log"
              onClick={() => void onClearLog()}
              className="p-1 rounded-lg text-ink-2 hover:text-err hover:bg-white/[0.04] cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Decision Audit Log */}
      <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
        {filteredEntries.length === 0 ? (
          <div className="py-10 px-4 text-center space-y-2">
            <Sparkles className="w-6 h-6 text-ink-4 mx-auto" />
            <div className="text-[12px] text-ink-2 font-medium">
              {logEntries.length === 0 ? "No Auto-Review decisions yet" : "No matching entries"}
            </div>
            <div className="text-meta text-ink-3 leading-relaxed">
              When Trust Mode is set to <span className="text-accent-pale">Auto-Review</span>, every command and file edit checked by the subagent appears here.
            </div>
          </div>
        ) : (
          filteredEntries.map((entry) => {
            const isApprove = entry.decision === "approve";
            const isReject = entry.decision === "reject";
            return (
              <div
                key={entry.id}
                className={`rounded-xl border p-2.5 space-y-1.5 ${
                  isApprove
                    ? "bg-white/[0.04] border-line-medium"
                    : isReject
                      ? "bg-white/[0.04] border-line-medium"
                      : "bg-white/[0.04] border-line-medium"
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="inline-flex items-center gap-1.5 min-w-0">
                    {isApprove ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-ok shrink-0" />
                    ) : isReject ? (
                      <XCircle className="w-3.5 h-3.5 text-err shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3.5 h-3.5 text-warn shrink-0" />
                    )}
                    <span className="text-meta font-medium text-zinc-200">
                      {isApprove ? "Approved" : isReject ? "Blocked" : "Escalated"}
                    </span>
                    <span className="font-mono text-caption px-1.5 py-0.2 rounded bg-canvas border border-line-medium text-zinc-300">
                      {entry.permission}
                    </span>
                  </div>
                  <span className="text-caption font-mono text-ink-3 shrink-0">
                    {formatRelTime(entry.timestamp)}
                  </span>
                </div>

                {entry.patterns.length > 0 && (
                  <div className="font-mono text-meta text-zinc-200 bg-canvas border border-line-medium rounded-lg px-2 py-1 break-all">
                    {entry.patterns[0]}
                  </div>
                )}

                <div className="text-[11.5px] text-zinc-300 leading-snug break-words">
                  {entry.reason}
                </div>

                <div className="flex items-center justify-between gap-2 text-caption font-mono text-ink-3 pt-0.5">
                  <span className="truncate inline-flex items-center gap-1">
                    {entry.source === "policy" ? (
                      <>
                        <Shield className="w-2.5 h-2.5 text-ink-3" />
                        hard-policy
                      </>
                    ) : (
                      entry.model || entry.source
                    )}
                  </span>
                  <span className="shrink-0">
                    {entry.risk} · {entry.durationMs < 1000 ? `${entry.durationMs}ms` : `${(entry.durationMs / 1000).toFixed(1)}s`}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

// Re-export helper for settings modal reuse
export async function saveAutoReviewModelForMachine(
  machine: MachineTarget,
  model: SelectedModel | null
): Promise<SelectedModel | null> {
  const res = await getStudioApi(machine).saveAutoReviewConfig({ model });
  return res.model;
}
