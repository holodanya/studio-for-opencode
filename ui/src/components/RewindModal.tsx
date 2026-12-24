import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { History, RotateCcw, GitFork, FileCode2, X, Undo2 } from "lucide-react";
import { CheckpointEntry } from "../lib/harnessHelpers";

export type RewindScope = "both" | "chat-only" | "code-only";

interface RewindModalProps {
  open: boolean;
  checkpoints: CheckpointEntry[];
  hasReverted: boolean;
  onClose: () => void;
  onRewind: (checkpoint: CheckpointEntry, scope: RewindScope) => Promise<void>;
  onUnrevert?: () => Promise<void>;
}

export const RewindModal: React.FC<RewindModalProps> = ({
  open,
  checkpoints,
  hasReverted,
  onClose,
  onRewind,
  onUnrevert,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scope, setScope] = useState<RewindScope>("both");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (checkpoints.length > 0) {
      setSelectedId(checkpoints[checkpoints.length - 1].messageId);
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, checkpoints, onClose]);

  if (!open) return null;

  const selected = checkpoints.find((c) => c.messageId === selectedId) || checkpoints[checkpoints.length - 1] || null;

  const handleConfirm = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      await onRewind(selected, scope);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[9999] bg-black/70 flex items-center justify-center p-4"
    >
      <div className="w-[620px] max-w-[95vw] max-h-[82vh] rounded-2xl border border-line-strong bg-panel shadow-2xl flex flex-col overflow-hidden">
        <div className="px-4 py-3 border-b border-line flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-accent-bright" />
            <span className="text-[13.5px] font-semibold text-zinc-100">
              Checkpoint Rewind
            </span>
            <span className="text-meta font-mono px-1.5 py-0.5 rounded bg-white/[0.06] text-ink-2">
              Esc × 2
            </span>
          </div>
          <div className="flex items-center gap-2">
            {hasReverted && onUnrevert && (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await onUnrevert();
                    onClose();
                  } finally {
                    setBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] bg-white/[0.04] text-ok border border-line-medium hover:bg-white/[0.04] cursor-pointer"
              >
                <Undo2 className="w-3 h-3" />
                Redo Last Revert
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg text-ink-2 hover:text-white hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 flex-1 overflow-y-auto space-y-3">
          {checkpoints.length === 0 ? (
            <div className="text-center py-10 text-[12.5px] text-ink-2">
              No checkpoints in this session yet.
            </div>
          ) : (
            <>
              <div className="space-y-1.5 max-h-[260px] overflow-y-auto pr-1">
                {[...checkpoints].reverse().map((cp) => {
                  const isSel = selected?.messageId === cp.messageId;
                  return (
                    <button
                      key={cp.messageId}
                      type="button"
                      onClick={() => setSelectedId(cp.messageId)}
                      className={`w-full text-left px-3 py-2 rounded-xl border transition-colors cursor-pointer ${
                        isSel
                          ? "bg-elevated border-accent/25 text-white"
                          : "bg-surface border-line-medium text-zinc-300 hover:border-line-strong"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-meta font-mono text-accent-pale">
                          Turn #{cp.turnIndex}
                        </span>
                        <span className="text-meta text-ink-3">
                          {cp.createdAt ? new Date(cp.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}
                        </span>
                      </div>
                      <div className="text-[12px] truncate mt-0.5">{cp.promptPreview}</div>
                      {cp.filesEdited.length > 0 && (
                        <div className="flex items-center gap-1 flex-wrap mt-1.5">
                          <FileCode2 className="w-3 h-3 text-ink-3 shrink-0" />
                          <span className="text-meta font-mono text-ink-3">
                            {cp.filesEdited.length} file{cp.filesEdited.length > 1 ? "s" : ""}:{" "}
                            {cp.filesEdited.slice(0, 3).map((f) => f.split(/[\\/]/).pop()).join(", ")}
                            {cp.filesEdited.length > 3 ? ` +${cp.filesEdited.length - 3}` : ""}
                          </span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="pt-2 border-t border-line">
                <div className="text-meta font-medium text-ink-2 mb-2">Rewind Scope</div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      {
                        id: "both",
                        label: "Code + Chat",
                        desc: "Restore files & chat state",
                        icon: <RotateCcw className="w-3.5 h-3.5" />,
                      },
                      {
                        id: "chat-only",
                        label: "Chat Only (Fork)",
                        desc: "Keep files, branch chat here",
                        icon: <GitFork className="w-3.5 h-3.5" />,
                      },
                      {
                        id: "code-only",
                        label: "Code + Keep Draft",
                        desc: "Revert files & refill prompt",
                        icon: <FileCode2 className="w-3.5 h-3.5" />,
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setScope(opt.id)}
                      className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        scope === opt.id
                          ? "bg-accent/10 border-accent/25 text-white"
                          : "bg-surface border-line-medium text-zinc-300 hover:border-line-strong"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-[12px] font-medium">
                        {opt.icon}
                        <span>{opt.label}</span>
                      </div>
                      <div className="text-meta text-ink-2 mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="px-4 py-3 border-t border-line flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg text-[12px] text-zinc-300 hover:bg-white/[0.06] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!selected || busy}
            onClick={() => void handleConfirm()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-[12px] font-medium bg-accent hover:bg-accent-hover text-accent-fg cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {busy ? "Rewinding…" : `Rewind to Turn #${selected?.turnIndex ?? ""}`}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
