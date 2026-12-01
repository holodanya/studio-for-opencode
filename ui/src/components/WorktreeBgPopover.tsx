import React, { useCallback, useEffect, useState } from "react";
import {
  GitBranch,
  Plus,
  GitMerge,
  Trash2,
  FolderOpen,
  Play,
  Square,
  Loader2,
  CheckCircle2,
  XCircle,
  Layers,
  MessageSquarePlus,
  RefreshCw,
} from "lucide-react";
import { BackgroundTaskSummary, MachineTarget, WorktreeInfo } from "../lib/types";
import { getStudioApi } from "../lib/api";

interface WorktreePopoverProps {
  machine: MachineTarget;
  projectPath: string | null;
  onOpenWorktreeDir: (worktreePath: string, label: string) => void;
}

export const WorktreePopover: React.FC<WorktreePopoverProps> = ({
  machine,
  projectPath,
  onOpenWorktreeDir,
}) => {
  const [open, setOpen] = useState(false);
  const [isGit, setIsGit] = useState(false);
  const [worktrees, setWorktrees] = useState<WorktreeInfo[]>([]);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!projectPath) {
      setIsGit(false);
      setWorktrees([]);
      return;
    }
    try {
      const res = await getStudioApi(machine).listWorktrees(projectPath);
      setIsGit(res.isGit);
      setWorktrees(res.worktrees || []);
    } catch {
      setIsGit(false);
    }
  }, [machine, projectPath]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!projectPath || !isGit) return null;

  const managedCount = worktrees.filter((w) => w.isManaged).length;
  const activeWt = worktrees.find(
    (w) => w.path.replace(/\\/g, "/").toLowerCase() === projectPath.replace(/\\/g, "/").toLowerCase()
  );

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          void load();
        }}
        title="Isolated Git Worktrees — run parallel tasks in isolated branches"
        className={`inline-flex items-center gap-1 px-2 py-1 rounded-xl text-[11px] font-mono border transition-colors cursor-pointer ${
          activeWt?.isManaged
            ? "bg-emerald-500/15 text-emerald-200 border-emerald-500/40"
            : "bg-[#141821] text-slate-300 hover:text-white border-[#242a38]"
        }`}
      >
        <GitBranch className="w-3.5 h-3.5 text-[#7aa2ff] shrink-0" />
        <span className="max-w-[84px] truncate">{activeWt?.branch || "git"}</span>
        {managedCount > 0 && (
          <span className="px-1 rounded bg-[#5b8cff]/20 text-[#9cb9ff] text-[9.5px]">
            +{managedCount}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-[9990]" onClick={() => setOpen(false)} />
          <div className="fixed top-12 right-4 z-[9991] w-[360px] max-w-[92vw] rounded-2xl border border-[#273046] bg-[#10141d] shadow-2xl p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-100">
                <GitBranch className="w-4 h-4 text-[#7aa2ff]" />
                Git Worktrees
              </div>
              <button
                type="button"
                onClick={() => void load()}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex gap-1.5">
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="New worktree name (e.g. auth-refactor)"
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0a0d14] border border-[#242d40] text-[11.5px] text-slate-200"
              />
              <button
                type="button"
                disabled={busy || !name.trim()}
                onClick={async () => {
                  setBusy(true);
                  setMsg(null);
                  try {
                    const res = await getStudioApi(machine).createWorktree({
                      directory: projectPath,
                      name: name.trim(),
                    });
                    setName("");
                    await load();
                    onOpenWorktreeDir(res.worktree.path, res.worktree.branch);
                    setOpen(false);
                  } catch (e) {
                    setMsg(e instanceof Error ? e.message : "Failed to create worktree");
                  } finally {
                    setBusy(false);
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium bg-[#5b8cff] hover:bg-[#4a7bf0] text-white cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Create
              </button>
            </div>

            {msg && (
              <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200">
                {msg}
              </div>
            )}

            <div className="space-y-1.5 max-h-[260px] overflow-y-auto">
              {worktrees.map((w) => (
                <div
                  key={w.path}
                  className="p-2 rounded-xl bg-[#141925] border border-[#222a3d] space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="font-mono text-[11.5px] text-slate-100 truncate">
                        {w.branch}
                      </span>
                      {w.isMain && (
                        <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-white/[0.08] text-slate-300">
                          main
                        </span>
                      )}
                      {w.dirtyCount > 0 && (
                        <span className="text-[9.5px] font-mono px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                          {w.dirtyCount} dirty
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-slate-500">{w.head}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onOpenWorktreeDir(w.path, w.branch);
                        setOpen(false);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1d2638] hover:bg-[#26324a] text-[11px] text-slate-200 cursor-pointer"
                    >
                      <FolderOpen className="w-3 h-3" />
                      Open
                    </button>
                    {!w.isMain && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            setMsg(null);
                            try {
                              const m = await getStudioApi(machine).mergeWorktree(w.path, true);
                              setMsg(m.summary);
                              await load();
                            } catch (e) {
                              setMsg(e instanceof Error ? e.message : "Merge failed");
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-[11px] text-emerald-300 cursor-pointer"
                        >
                          <GitMerge className="w-3 h-3" />
                          Merge
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            setMsg(null);
                            try {
                              await getStudioApi(machine).removeWorktree(w.path, {
                                force: true,
                                deleteBranch: true,
                              });
                              await load();
                            } catch (e) {
                              setMsg(e instanceof Error ? e.message : "Remove failed");
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-[11px] text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                          Discard
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

interface BackgroundTasksPopoverProps {
  machine: MachineTarget;
  projectPath: string | null;
  onSendOutputToChat: (text: string) => void;
}

export const BackgroundTasksPopover: React.FC<BackgroundTasksPopoverProps> = ({
  machine,
  projectPath,
  onSendOutputToChat,
}) => {
  const [open, setOpen] = useState(false);
  const [tasks, setTasks] = useState<BackgroundTaskSummary[]>([]);
  const [cmd, setCmd] = useState("");
  const [selectedLog, setSelectedLog] = useState<{ id: string; label: string; output: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await getStudioApi(machine).listBgTasks();
      setTasks(res.tasks || []);
    } catch {
      // ignore
    }
  }, [machine]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), open ? 2000 : 8000);
    return () => clearInterval(timer);
  }, [load, open]);

  const runningCount = tasks.filter((t) => t.status === "running").length;

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          void load();
        }}
        title="Background tasks (run tests/builds/watchers asynchronously)"
        className={`inline-flex items-center gap-1 px-2 py-1 rounded-xl text-[11px] border transition-colors cursor-pointer ${
          runningCount > 0
            ? "bg-[#5b8cff]/15 text-[#9cb9ff] border-[#5b8cff]/40"
            : "bg-[#141821] text-slate-400 hover:text-white border-[#242a38]"
        }`}
      >
        {runningCount > 0 ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        ) : (
          <Layers className="w-3.5 h-3.5 shrink-0" />
        )}
        <span className="hidden @[1100px]:inline">BG</span>
        {tasks.length > 0 && (
          <span className="font-mono text-[10px]">
            {runningCount > 0 ? `${runningCount}` : `${tasks.length}`}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-[9990]" onClick={() => setOpen(false)} />
          <div className="fixed top-12 right-4 z-[9991] w-[420px] max-w-[94vw] rounded-2xl border border-[#273046] bg-[#10141d] shadow-2xl p-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-100">
                <Layers className="w-4 h-4 text-[#7aa2ff]" />
                Background Tasks
              </div>
              <button
                type="button"
                onClick={() => void load()}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex gap-1.5">
              <input
                value={cmd}
                onChange={(e) => setCmd(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && cmd.trim()) {
                    e.preventDefault();
                    void (async () => {
                      setErr(null);
                      try {
                        await getStudioApi(machine).startBgTask({
                          command: cmd.trim(),
                          cwd: projectPath || undefined,
                        });
                        setCmd("");
                        await load();
                      } catch (ex) {
                        setErr(ex instanceof Error ? ex.message : "Failed to start task");
                      }
                    })();
                  }
                }}
                placeholder="Run in background (e.g. npm test, pytest)…"
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0a0d14] border border-[#242d40] text-[11.5px] font-mono text-slate-200"
              />
              <button
                type="button"
                disabled={!cmd.trim()}
                onClick={async () => {
                  setErr(null);
                  try {
                    await getStudioApi(machine).startBgTask({
                      command: cmd.trim(),
                      cwd: projectPath || undefined,
                    });
                    setCmd("");
                    await load();
                  } catch (ex) {
                    setErr(ex instanceof Error ? ex.message : "Failed to start task");
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium bg-[#5b8cff] hover:bg-[#4a7bf0] text-white cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3 h-3" />
                Run
              </button>
            </div>

            {err && (
              <div className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-[11px] text-rose-200">
                {err}
              </div>
            )}

            <div className="space-y-1.5 max-h-[240px] overflow-y-auto">
              {tasks.length === 0 ? (
                <div className="text-[11.5px] text-slate-500 text-center py-4">
                  No background tasks yet.
                </div>
              ) : (
                tasks.map((t) => (
                  <div
                    key={t.id}
                    className="p-2 rounded-xl bg-[#141925] border border-[#222a3d] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {t.status === "running" ? (
                          <Loader2 className="w-3.5 h-3.5 text-[#7aa2ff] animate-spin shrink-0" />
                        ) : t.status === "completed" ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        )}
                        <span className="font-mono text-[11.5px] text-slate-100 truncate">
                          {t.label}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-500 shrink-0">
                        {(t.durationMs / 1000).toFixed(1)}s
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const data = await getStudioApi(machine).getBgTaskLog(t.id);
                          setSelectedLog({ id: t.id, label: t.label, output: data.output });
                        }}
                        className="px-2 py-0.5 rounded bg-[#1d2638] hover:bg-[#26324a] text-[10.5px] text-slate-200 cursor-pointer"
                      >
                        Log
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const data = await getStudioApi(machine).getBgTaskLog(t.id);
                          onSendOutputToChat(
                            `Background task \`${t.command}\` (status: ${t.status}, exit: ${t.exitCode ?? "running"}):\n\`\`\`\n${data.output.slice(-3000)}\n\`\`\``
                          );
                          setOpen(false);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#5b8cff]/15 hover:bg-[#5b8cff]/25 text-[10.5px] text-[#9cb9ff] cursor-pointer"
                      >
                        <MessageSquarePlus className="w-3 h-3" />
                        To Chat
                      </button>
                      {t.status === "running" ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await getStudioApi(machine).killBgTask(t.id);
                            await load();
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-[10.5px] text-rose-300 cursor-pointer"
                        >
                          <Square className="w-3 h-3" />
                          Stop
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            await getStudioApi(machine).removeBgTask(t.id);
                            if (selectedLog?.id === t.id) setSelectedLog(null);
                            await load();
                          }}
                          className="p-1 text-slate-400 hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {selectedLog && (
              <div className="rounded-xl border border-[#232b3e] bg-[#0a0d13] overflow-hidden">
                <div className="px-2.5 py-1 bg-[#141925] border-b border-[#1f2637] flex items-center justify-between text-[11px]">
                  <span className="font-mono text-slate-200 truncate">{selectedLog.label}</span>
                  <button
                    type="button"
                    onClick={() => setSelectedLog(null)}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    ×
                  </button>
                </div>
                <pre className="p-2 max-h-[150px] overflow-auto font-mono text-[10.5px] text-slate-300 whitespace-pre-wrap">
                  {selectedLog.output || "(no output yet)"}
                </pre>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
