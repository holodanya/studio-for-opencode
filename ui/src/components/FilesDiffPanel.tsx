import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  FileCode2,
  Folder,
  FolderOpen,
  GitCommitHorizontal,
  GitBranch,
  GitMerge,
  Plus,
  Trash2,
  RefreshCw,
  ChevronRight,
  ChevronDown,
  X,
  MessageSquarePlus,
  Send,
} from "lucide-react";
import { FileTreeNode, GitDiffSummary, MachineTarget, WorktreeInfo } from "../lib/types";
import { getStudioApi } from "../lib/api";
import { formatInlineDiffComment, parseUnifiedDiffLines, ParsedDiffLine } from "../lib/harnessHelpers";

interface FilesDiffPanelProps {
  machine: MachineTarget;
  projectPath: string | null;
  tree: FileTreeNode[];
  diff: GitDiffSummary | null;
  loading: boolean;
  onRefresh: () => void;
  onInsertMention: (relPath: string) => void;
  onInsertComment?: (text: string) => void;
  onOpenWorktreeDir?: (worktreePath: string, label: string) => void;
}

const TreeItem: React.FC<{
  node: FileTreeNode;
  depth: number;
  onOpenFile: (node: FileTreeNode) => void;
}> = ({ node, depth, onOpenFile }) => {
  const [expanded, setExpanded] = useState(depth < 1);
  if (node.type === "dir") {
    return (
      <div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          style={{ paddingLeft: `${depth * 12 + 8}px` }}
          className="w-full flex items-center gap-1.5 py-1 pr-2 text-[12px] text-zinc-300 hover:bg-white/[0.04] rounded cursor-pointer text-left"
        >
          {expanded ? (
            <ChevronDown className="w-3 h-3 text-ink-3 shrink-0" />
          ) : (
            <ChevronRight className="w-3 h-3 text-ink-3 shrink-0" />
          )}
          {expanded ? (
            <FolderOpen className="w-3.5 h-3.5 text-accent-bright shrink-0" />
          ) : (
            <Folder className="w-3.5 h-3.5 text-ink-2 shrink-0" />
          )}
          <span className="truncate">{node.name}</span>
        </button>
        {expanded &&
          node.children?.map((child) => (
            <TreeItem key={child.path} node={child} depth={depth + 1} onOpenFile={onOpenFile} />
          ))}
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onOpenFile(node)}
      style={{ paddingLeft: `${depth * 12 + 22}px` }}
      className="w-full flex items-center gap-1.5 py-1 pr-2 text-[12px] text-zinc-300 hover:text-white hover:bg-white/[0.04] rounded cursor-pointer text-left"
    >
      <FileCode2 className="w-3.5 h-3.5 text-ink-3 shrink-0" />
      <span className="truncate font-mono text-[11.5px]">{node.name}</span>
    </button>
  );
};

export const FilesDiffPanel: React.FC<FilesDiffPanelProps> = ({
  machine,
  projectPath,
  tree,
  diff,
  loading,
  onRefresh,
  onInsertMention,
  onInsertComment,
  onOpenWorktreeDir,
}) => {
  const [subTab, setSubTab] = useState<"diff" | "files" | "worktrees">("diff");
  const [worktrees, setWorktrees] = useState<WorktreeInfo[]>([]);
  const [wtIsGit, setWtIsGit] = useState(false);
  const [wtName, setWtName] = useState("");
  const [wtBusy, setWtBusy] = useState(false);
  const [wtMsg, setWtMsg] = useState<string | null>(null);

  const loadWorktrees = useCallback(async () => {
    if (!projectPath) {
      setWtIsGit(false);
      setWorktrees([]);
      return;
    }
    try {
      const res = await getStudioApi(machine).listWorktrees(projectPath);
      setWtIsGit(res.isGit);
      setWorktrees(res.worktrees || []);
    } catch {
      setWtIsGit(false);
    }
  }, [machine, projectPath]);

  useEffect(() => {
    if (subTab === "worktrees") {
      void loadWorktrees();
    }
  }, [subTab, loadWorktrees]);

  const sendComment = (text: string) => {
    if (onInsertComment) onInsertComment(text);
    else onInsertMention(text);
  };
  const [preview, setPreview] = useState<{
    name: string;
    relPath: string;
    content: string;
    truncated: boolean;
  } | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [commentLine, setCommentLine] = useState<ParsedDiffLine | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const parsedDiffLines = useMemo(
    () => (diff?.diffText ? parseUnifiedDiffLines(diff.diffText, 600) : []),
    [diff?.diffText]
  );

  const openFile = async (node: FileTreeNode) => {
    setPreviewErr(null);
    try {
      const res = await getStudioApi(machine).readFile(node.path);
      setPreview({
        name: node.name,
        relPath: node.relPath,
        content: res.content,
        truncated: res.truncated,
      });
    } catch (e) {
      setPreviewErr(e instanceof Error ? e.message : "Unable to preview file");
    }
  };

  return (
    <div className="h-full min-w-0 overflow-hidden flex flex-col">
      <div className="px-2.5 py-2 border-b border-line flex items-center justify-between gap-1.5 min-w-0">
        <div className="flex items-center gap-0.5 bg-canvas p-0.5 rounded-lg border border-line text-meta min-w-0">
          <button
            type="button"
            onClick={() => setSubTab("diff")}
            className={`px-2 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
              subTab === "diff" ? "bg-elevated text-white" : "text-ink-2 hover:text-zinc-200"
            }`}
          >
            Changes ({diff?.files.length || 0})
          </button>
          <button
            type="button"
            onClick={() => setSubTab("files")}
            className={`px-2 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
              subTab === "files" ? "bg-elevated text-white" : "text-ink-2 hover:text-zinc-200"
            }`}
          >
            Files
          </button>
          <button
            type="button"
            onClick={() => setSubTab("worktrees")}
            className={`px-2 py-1 rounded-md cursor-pointer transition-colors whitespace-nowrap ${
              subTab === "worktrees" ? "bg-elevated text-white" : "text-ink-2 hover:text-zinc-200"
            }`}
          >
            Worktrees
          </button>
        </div>
        <button
          type="button"
          onClick={() => {
            onRefresh();
            if (subTab === "worktrees") void loadWorktrees();
          }}
          title="Refresh files & diff"
          className="p-1.5 rounded-md text-ink-2 hover:text-white hover:bg-white/[0.06] cursor-pointer shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
        </button>
      </div>

      {preview && (
        <div className="border-b border-line-medium bg-canvas flex flex-col max-h-[52%]">
          <div className="px-3 py-1.5 flex items-center justify-between bg-surface border-b border-line text-[11.5px]">
            <span className="font-mono text-zinc-200 truncate">{preview.relPath}</span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onInsertMention(preview.relPath)}
                className="px-2 py-0.5 rounded bg-accent/10 text-accent-pale hover:bg-accent/15 text-meta cursor-pointer"
              >
                + @mention
              </button>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className="p-0.5 text-ink-2 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <pre className="p-3 text-meta font-mono text-zinc-300 overflow-auto whitespace-pre leading-relaxed">
            {preview.content}
          </pre>
        </div>
      )}

      {previewErr && (
        <div className="px-3 py-2 text-[11.5px] text-err border-b border-line-medium">
          {previewErr}
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-2.5">
        {!projectPath ? (
          <div className="text-[12px] text-ink-3 text-center py-8">Select a project first.</div>
        ) : subTab === "worktrees" ? (
          <div className="space-y-2.5">
            {!wtIsGit ? (
              <div className="text-[12px] text-ink-3 text-center py-8">
                Not a Git repository.
              </div>
            ) : (
              <>
                <div className="text-meta text-ink-2 leading-snug">
                  Run isolated parallel tasks in separate branches under <span className="font-mono text-zinc-300">.worktrees/</span> without touching your main branch.
                </div>
                <div className="flex gap-1.5">
                  <input
                    value={wtName}
                    onChange={(e) => setWtName(e.target.value)}
                    placeholder="New worktree (e.g. auth-fix)"
                    className="flex-1 min-w-0 px-2 py-1.5 rounded-lg bg-canvas border border-line-medium text-[11.5px] text-zinc-200"
                  />
                  <button
                    type="button"
                    disabled={wtBusy || !wtName.trim()}
                    onClick={async () => {
                      setWtBusy(true);
                      setWtMsg(null);
                      try {
                        const res = await getStudioApi(machine).createWorktree({
                          directory: projectPath,
                          name: wtName.trim(),
                        });
                        setWtName("");
                        await loadWorktrees();
                        onOpenWorktreeDir?.(res.worktree.path, res.worktree.branch);
                      } catch (e) {
                        setWtMsg(e instanceof Error ? e.message : "Failed to create worktree");
                      } finally {
                        setWtBusy(false);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium bg-accent hover:bg-accent-hover text-accent-fg cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New
                  </button>
                </div>
                {wtMsg && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-white/[0.04] border border-line-medium text-meta text-ink-2">
                    {wtMsg}
                  </div>
                )}
                <div className="space-y-1.5">
                  {worktrees.map((w) => (
                    <div
                      key={w.path}
                      className="p-2 rounded-xl bg-surface border border-line-medium space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <GitBranch className="w-3.5 h-3.5 text-accent-bright shrink-0" />
                          <span className="font-mono text-[11.5px] text-zinc-100 truncate">
                            {w.branch}
                          </span>
                          {w.isMain && (
                            <span className="text-caption px-1.5 py-0.5 rounded bg-white/[0.08] text-zinc-300">
                              main
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-caption text-ink-3 shrink-0">{w.head}</span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {onOpenWorktreeDir && (
                          <button
                            type="button"
                            onClick={() => onOpenWorktreeDir(w.path, w.branch)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-active hover:bg-active text-meta text-zinc-200 cursor-pointer"
                          >
                            <FolderOpen className="w-3 h-3" />
                            Open Tab
                          </button>
                        )}
                        {!w.isMain && (
                          <>
                            <button
                              type="button"
                              disabled={wtBusy}
                              onClick={async () => {
                                setWtBusy(true);
                                setWtMsg(null);
                                try {
                                  const m = await getStudioApi(machine).mergeWorktree(w.path, true);
                                  setWtMsg(m.summary);
                                  await loadWorktrees();
                                } catch (e) {
                                  setWtMsg(e instanceof Error ? e.message : "Merge failed");
                                } finally {
                                  setWtBusy(false);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.04] hover:bg-white/[0.04] text-meta text-ok cursor-pointer"
                            >
                              <GitMerge className="w-3 h-3" />
                              Merge
                            </button>
                            <button
                              type="button"
                              disabled={wtBusy}
                              onClick={async () => {
                                setWtBusy(true);
                                setWtMsg(null);
                                try {
                                  await getStudioApi(machine).removeWorktree(w.path, {
                                    force: true,
                                    deleteBranch: true,
                                  });
                                  await loadWorktrees();
                                } catch (e) {
                                  setWtMsg(e instanceof Error ? e.message : "Remove failed");
                                } finally {
                                  setWtBusy(false);
                                }
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/[0.04] hover:bg-white/[0.04] text-meta text-err cursor-pointer"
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
              </>
            )}
          </div>
        ) : subTab === "files" ? (
          <div className="space-y-0.5">
            {tree.length === 0 ? (
              <div className="text-[12px] text-ink-3 text-center py-6">Empty directory</div>
            ) : (
              tree.map((node) => (
                <TreeItem key={node.path} node={node} depth={0} onOpenFile={openFile} />
              ))
            )}
          </div>
        ) : !diff?.isGit ? (
          <div className="text-[12px] text-ink-3 text-center py-8">
            Not a Git repository.
          </div>
        ) : diff.files.length === 0 && !diff.diffText ? (
          <div className="text-center py-10 space-y-1.5">
            <GitCommitHorizontal className="w-6 h-6 text-ink-3 mx-auto" />
            <div className="text-[12.5px] text-zinc-300">Working tree clean</div>
            <div className="font-mono text-meta text-ink-3">branch: {diff.branch}</div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              {diff.files.map((f) => (
                <div
                  key={`${f.status}-${f.path}`}
                  className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-surface border border-line text-[11.5px] font-mono"
                >
                  <span className="truncate text-zinc-200">{f.path}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded text-caption shrink-0 ${
                      f.status.includes("?")
                        ? "bg-zinc-400/20 text-zinc-200"
                        : f.status.includes("D")
                          ? "bg-white/[0.04] text-err"
                          : "bg-white/[0.04] text-warn"
                    }`}
                  >
                    {f.status}
                  </span>
                </div>
              ))}
            </div>

            {diff.diffText && (
              <div className="rounded-lg border border-line-medium bg-canvas overflow-hidden">
                <div className="px-2.5 py-1.5 bg-surface border-b border-line flex items-center justify-between text-meta font-mono text-ink-2">
                  <span>Unified Diff</span>
                  <span className="text-caption text-ink-3">Click line + to comment</span>
                </div>
                <div className="overflow-x-auto p-1.5 font-mono text-meta leading-relaxed">
                  {parsedDiffLines.map((item) => {
                    let cls = "text-ink-2";
                    if (item.kind === "add") {
                      cls = "text-ok bg-white/[0.04]";
                    } else if (item.kind === "del") {
                      cls = "text-err bg-white/[0.04]";
                    } else if (item.kind === "hunk") {
                      cls = "text-zinc-300 bg-zinc-400/10";
                    } else if (item.raw.startsWith("diff --git")) {
                      cls = "text-zinc-100 font-semibold pt-2";
                    }
                    const commentable =
                      Boolean(item.filePath) &&
                      (item.kind === "add" || item.kind === "del" || item.kind === "ctx");
                    const isCommenting = commentLine?.index === item.index;
                    return (
                      <div key={item.index}>
                        <div className={`group flex items-start gap-1 px-1 ${cls}`}>
                          {commentable ? (
                            <button
                              type="button"
                              title={`Comment on ${item.filePath}:${item.newLineNumber || item.oldLineNumber || ""}`}
                              onClick={() => {
                                setCommentLine(isCommenting ? null : item);
                                setCommentDraft("");
                              }}
                              className="opacity-0 group-hover:opacity-100 focus:opacity-100 px-0.5 text-accent-pale hover:text-white cursor-pointer shrink-0 transition-opacity"
                            >
                              <MessageSquarePlus className="w-3 h-3 mt-0.5" />
                            </button>
                          ) : (
                            <span className="w-4 shrink-0" />
                          )}
                          <span className="w-7 text-right text-caption text-ink-4 select-none shrink-0">
                            {item.newLineNumber ?? item.oldLineNumber ?? ""}
                          </span>
                          <span className="whitespace-pre flex-1">{item.raw || " "}</span>
                        </div>
                        {isCommenting && item.filePath && (
                          <div className="my-1 mx-1 p-2 rounded-lg bg-surface border border-accent/25 space-y-1.5 font-sans">
                            <div className="flex items-center justify-between text-meta font-mono text-accent-pale">
                              <span className="truncate">
                                {item.filePath}:{item.newLineNumber ?? item.oldLineNumber ?? "?"}
                              </span>
                              <button
                                type="button"
                                onClick={() => setCommentLine(null)}
                                className="text-ink-2 hover:text-white cursor-pointer"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                            <textarea
                              autoFocus
                              rows={2}
                              value={commentDraft}
                              onChange={(e) => setCommentDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" && !e.shiftKey && commentDraft.trim()) {
                                  e.preventDefault();
                                  sendComment(
                                    formatInlineDiffComment({
                                      filePath: item.filePath!,
                                      lineNumber: item.newLineNumber ?? item.oldLineNumber,
                                      codeLine: item.raw,
                                      comment: commentDraft,
                                    })
                                  );
                                  setCommentLine(null);
                                  setCommentDraft("");
                                }
                              }}
                              placeholder="Write inline review feedback (Enter to send to Composer)…"
                              className="w-full rounded bg-canvas border border-line-medium px-2 py-1 text-[11.5px] text-zinc-200 focus:outline-none focus:border-accent/25 resize-none"
                            />
                            <div className="flex justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setCommentLine(null)}
                                className="px-2 py-0.5 rounded text-meta text-ink-2 hover:text-white cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={!commentDraft.trim()}
                                onClick={() => {
                                  sendComment(
                                    formatInlineDiffComment({
                                      filePath: item.filePath!,
                                      lineNumber: item.newLineNumber ?? item.oldLineNumber,
                                      codeLine: item.raw,
                                      comment: commentDraft,
                                    })
                                  );
                                  setCommentLine(null);
                                  setCommentDraft("");
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-accent hover:bg-accent-hover text-meta font-medium text-accent-fg cursor-pointer disabled:opacity-50"
                              >
                                <Send className="w-3 h-3" />
                                Send to Chat
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
