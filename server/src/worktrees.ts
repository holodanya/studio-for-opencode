import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { StudioConfig } from "./config.js";
import { resolveSafeFilePath } from "./security.js";

const execFileAsync = promisify(execFile);

export interface WorktreeInfo {
  path: string;
  branch: string;
  head: string;
  isMain: boolean;
  isManaged: boolean;
  dirtyCount: number;
  baseBranch?: string;
}

async function runGit(cwd: string, args: string[], timeoutMs = 20_000): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  return stdout;
}

async function resolveGitCommonRoot(directory: string): Promise<string> {
  const top = (await runGit(directory, ["rev-parse", "--show-toplevel"])).trim();
  if (!top) throw new Error("Not a Git repository");
  // If we are inside a secondary worktree, find the main worktree root
  const listRaw = await runGit(top, ["worktree", "list", "--porcelain"]);
  const firstWorktree = listRaw
    .split(/\r?\n/)
    .find((l) => l.startsWith("worktree "))
    ?.slice("worktree ".length)
    .trim();
  return path.resolve(firstWorktree || top);
}

function sanitizeWorktreeSlug(raw: string): string {
  const slug = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  if (!slug || slug === "." || slug === "..") {
    throw new Error("Invalid worktree name (use letters, digits, hyphens)");
  }
  return slug;
}

function ensureWorktreesExcluded(mainRoot: string): void {
  try {
    const excludePath = path.join(mainRoot, ".git", "info", "exclude");
    if (!fs.existsSync(path.dirname(excludePath))) return;
    const existing = fs.existsSync(excludePath) ? fs.readFileSync(excludePath, "utf8") : "";
    if (!existing.split(/\r?\n/).some((l) => l.trim() === ".worktrees/" || l.trim() === ".worktrees")) {
      const prefix = existing.endsWith("\n") || existing.length === 0 ? "" : "\n";
      fs.appendFileSync(excludePath, `${prefix}.worktrees/\n`, "utf8");
    }
  } catch {
    // non-fatal
  }
}

export async function listWorktrees(
  cfg: StudioConfig,
  directory: string
): Promise<{ isGit: boolean; mainRoot: string | null; worktrees: WorktreeInfo[] }> {
  const safe = resolveSafeFilePath(directory, cfg.allowedRoots);
  if (!safe.ok) throw new Error(safe.error);

  let mainRoot: string;
  try {
    mainRoot = await resolveGitCommonRoot(safe.resolved);
  } catch {
    return { isGit: false, mainRoot: null, worktrees: [] };
  }

  const raw = await runGit(mainRoot, ["worktree", "list", "--porcelain"]);
  const blocks = raw.trim().split(/\r?\n\r?\n/).filter(Boolean);
  const managedPrefix = path.resolve(mainRoot, ".worktrees").replace(/\\/g, "/").toLowerCase();
  const normMain = path.resolve(mainRoot).replace(/\\/g, "/").toLowerCase();

  const worktrees: WorktreeInfo[] = [];
  for (const block of blocks) {
    let wtPath = "";
    let head = "";
    let branch = "(detached)";
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("worktree ")) wtPath = path.resolve(line.slice(9).trim());
      else if (line.startsWith("HEAD ")) head = line.slice(5).trim().slice(0, 8);
      else if (line.startsWith("branch ")) branch = line.slice(7).trim().replace(/^refs\/heads\//, "");
    }
    if (!wtPath) continue;
    let dirtyCount = 0;
    try {
      const st = await runGit(wtPath, ["status", "--porcelain"]);
      dirtyCount = st.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
    } catch {
      // ignore
    }
    const normWt = wtPath.replace(/\\/g, "/").toLowerCase();
    worktrees.push({
      path: wtPath,
      branch,
      head,
      isMain: normWt === normMain,
      isManaged: normWt.startsWith(managedPrefix + "/"),
      dirtyCount,
    });
  }

  return { isGit: true, mainRoot, worktrees };
}

export async function createWorktree(
  cfg: StudioConfig,
  directory: string,
  name: string,
  baseRef?: string
): Promise<{ worktree: WorktreeInfo; mainRoot: string }> {
  const safe = resolveSafeFilePath(directory, cfg.allowedRoots);
  if (!safe.ok) throw new Error(safe.error);

  const mainRoot = await resolveGitCommonRoot(safe.resolved);
  const slug = sanitizeWorktreeSlug(name);
  const branch = `studio/${slug}`;
  const wtDir = path.join(mainRoot, ".worktrees", slug);

  if (fs.existsSync(wtDir)) {
    throw new Error(`Worktree directory already exists: ${wtDir}`);
  }

  ensureWorktreesExcluded(mainRoot);
  fs.mkdirSync(path.join(mainRoot, ".worktrees"), { recursive: true });

  const base = (baseRef || "").trim() || (await runGit(mainRoot, ["rev-parse", "--abbrev-ref", "HEAD"])).trim() || "HEAD";
  await runGit(mainRoot, ["worktree", "add", "-b", branch, wtDir, base]);

  const head = (await runGit(wtDir, ["rev-parse", "--short", "HEAD"])).trim();
  return {
    mainRoot,
    worktree: {
      path: wtDir,
      branch,
      head,
      isMain: false,
      isManaged: true,
      dirtyCount: 0,
      baseBranch: base,
    },
  };
}

export async function getWorktreeDiff(
  cfg: StudioConfig,
  worktreePath: string
): Promise<{ branch: string; baseBranch: string; stat: string; diffText: string; commits: string[] }> {
  const safe = resolveSafeFilePath(worktreePath, cfg.allowedRoots);
  if (!safe.ok) throw new Error(safe.error);

  const mainRoot = await resolveGitCommonRoot(safe.resolved);
  const baseBranch = (await runGit(mainRoot, ["rev-parse", "--abbrev-ref", "HEAD"])).trim() || "main";
  const branch = (await runGit(safe.resolved, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  const stat = (await runGit(safe.resolved, ["diff", "--stat", `${baseBranch}...HEAD`])).trim();
  const committedDiff = await runGit(safe.resolved, ["diff", `${baseBranch}...HEAD`]);
  const workingDiff = await runGit(safe.resolved, ["diff"]);
  const commitsRaw = (await runGit(safe.resolved, ["log", "--oneline", `${baseBranch}..HEAD`])).trim();
  const commits = commitsRaw ? commitsRaw.split(/\r?\n/).filter(Boolean) : [];
  const combined = [committedDiff.trim(), workingDiff.trim()].filter(Boolean).join("\n\n");

  return {
    branch,
    baseBranch,
    stat,
    diffText: combined.slice(0, 60_000),
    commits,
  };
}

export async function mergeWorktree(
  cfg: StudioConfig,
  worktreePath: string,
  opts: { removeAfter?: boolean } = {}
): Promise<{ ok: boolean; mergedBranch: string; targetBranch: string; summary: string }> {
  const safe = resolveSafeFilePath(worktreePath, cfg.allowedRoots);
  if (!safe.ok) throw new Error(safe.error);

  const mainRoot = await resolveGitCommonRoot(safe.resolved);
  const normMain = path.resolve(mainRoot).replace(/\\/g, "/").toLowerCase();
  const normWt = path.resolve(safe.resolved).replace(/\\/g, "/").toLowerCase();
  if (normWt === normMain) {
    throw new Error("Cannot merge the main worktree into itself");
  }

  const wtDirty = (await runGit(safe.resolved, ["status", "--porcelain"])).trim();
  if (wtDirty) {
    throw new Error("Worktree has uncommitted changes. Commit or stash them before merging.");
  }
  const mainDirty = (await runGit(mainRoot, ["status", "--porcelain"])).trim();
  if (mainDirty) {
    throw new Error("Main branch working tree is dirty. Commit or stash main changes before merging.");
  }

  const wtBranch = (await runGit(safe.resolved, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  const mainBranch = (await runGit(mainRoot, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();

  const summary = (await runGit(mainRoot, ["merge", "--no-edit", wtBranch])).trim();

  if (opts.removeAfter) {
    await runGit(mainRoot, ["worktree", "remove", safe.resolved]);
    try {
      await runGit(mainRoot, ["branch", "-d", wtBranch]);
    } catch {
      // ignore if branch delete fails
    }
  }

  return {
    ok: true,
    mergedBranch: wtBranch,
    targetBranch: mainBranch,
    summary: summary || `Merged ${wtBranch} into ${mainBranch}`,
  };
}

export async function removeWorktree(
  cfg: StudioConfig,
  worktreePath: string,
  opts: { force?: boolean; deleteBranch?: boolean } = {}
): Promise<{ ok: boolean; removedPath: string; deletedBranch?: string }> {
  const safe = resolveSafeFilePath(worktreePath, cfg.allowedRoots);
  if (!safe.ok) throw new Error(safe.error);

  const mainRoot = await resolveGitCommonRoot(safe.resolved);
  const normMain = path.resolve(mainRoot).replace(/\\/g, "/").toLowerCase();
  const normWt = path.resolve(safe.resolved).replace(/\\/g, "/").toLowerCase();
  if (normWt === normMain) {
    throw new Error("Refusing to remove the main worktree");
  }

  let wtBranch = "";
  try {
    wtBranch = (await runGit(safe.resolved, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  } catch {
    // ignore
  }

  const args = ["worktree", "remove"];
  if (opts.force) args.push("--force");
  args.push(safe.resolved);
  await runGit(mainRoot, args);

  let deletedBranch: string | undefined;
  if (opts.deleteBranch && wtBranch && wtBranch.startsWith("studio/")) {
    try {
      await runGit(mainRoot, ["branch", opts.force ? "-D" : "-d", wtBranch]);
      deletedBranch = wtBranch;
    } catch {
      // ignore
    }
  }

  return { ok: true, removedPath: safe.resolved, deletedBranch };
}
