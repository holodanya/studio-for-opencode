import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  computeAllowedRoots,
  CustomProjectEntry,
  StudioConfig,
  writeJsonAtomic,
} from "./config.js";
import {
  isProtectedPath,
  isProtectedProjectName,
  isSecretPath,
  resolveSafeFilePath,
} from "./security.js";

const execFileAsync = promisify(execFile);

export interface ProjectInfo {
  name: string;
  path: string;
  isGit: boolean;
  branch: string | null;
  dirtyCount: number;
  tags: string[];
  updatedAt: string;
  custom?: boolean;
}

export interface CreateProjectInput {
  name: string;
  directory?: string;
  createSubfolder?: boolean;
  subfolderName?: string;
  initGit?: boolean;
}

export interface FileTreeNode {
  name: string;
  path: string;
  relPath: string;
  type: "dir" | "file";
  size?: number;
  children?: FileTreeNode[];
}

export interface GitDiffSummary {
  isGit: boolean;
  branch: string | null;
  files: Array<{
    status: string;
    path: string;
    staged: boolean;
  }>;
  diffText: string;
}

const IGNORED_DIRS = new Set([
  ".git",
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  "dist",
  "build",
  "target",
  ".next",
  ".turbo",
  ".cache",
  ".pytest_cache",
  "bin",
  "obj",
]);

async function gitQuick(cwd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      timeout: 3000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return stdout;
  } catch {
    return null;
  }
}

function detectProjectTags(dir: string): string[] {
  const tags: string[] = [];
  const check = (f: string) => fs.existsSync(path.join(dir, f));
  if (check("package.json") || check("ui/package.json")) tags.push("TS/JS");
  if (check("pyproject.toml") || check("requirements.txt")) tags.push("Python");
  if (check("Cargo.toml")) tags.push("Rust");
  if (check("AGENTS.md")) tags.push("AGENTS");
  try {
    const entries = fs.readdirSync(dir);
    if (entries.some((e) => e.endsWith(".csproj") || e.endsWith(".sln"))) tags.push(".NET");
  } catch {
    // ignore
  }
  return tags;
}

function normalizePathKey(p: string): string {
  return path.resolve(p).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function expandUserPath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

function sanitizeFolderSegment(name: string): string {
  return name
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "-")
    .replace(/\.+$/g, "")
    .replace(/^\.+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function validateFolderSegment(segment: string): { ok: true; value: string } | { ok: false; error: string } {
  const clean = segment.trim();
  if (!clean || clean.length > 80) {
    return { ok: false, error: "Folder name must be 1-80 characters" };
  }
  if (/[<>:"/\\|?*\x00-\x1f]/.test(clean) || clean.startsWith(".") || clean.includes("..")) {
    return { ok: false, error: "Folder name contains invalid characters" };
  }
  if (isProtectedProjectName(clean)) {
    return { ok: false, error: "Reserved folder name" };
  }
  return { ok: true, value: clean };
}

export function persistWorkspaceSettings(cfg: StudioConfig): void {
  const customProjects: CustomProjectEntry[] = Array.isArray(cfg.customProjects)
    ? cfg.customProjects
    : [];
  cfg.customProjects = customProjects;
  cfg.allowedRoots = computeAllowedRoots(
    cfg.projectsRoot,
    cfg.skillsDir,
    cfg.rootDir,
    customProjects
  );
  const effectiveStateDir = cfg.stateDir || path.join(cfg.rootDir, "state");
  writeJsonAtomic(path.join(effectiveStateDir, "workspace-settings.json"), {
    projectsRoot: cfg.projectsRoot,
    customProjects,
    ...(cfg.autoReviewModel ? { autoReviewModel: cfg.autoReviewModel } : { autoReviewModel: null }),
    autoReviewRejectMode: cfg.autoReviewRejectMode === "escalate" ? "escalate" : "auto-reject",
  });
}

async function inspectProjectDir(
  fullPath: string,
  displayName: string,
  custom = false
): Promise<ProjectInfo> {
  const isGit = fs.existsSync(path.join(fullPath, ".git"));
  let branch: string | null = null;
  let dirtyCount = 0;
  if (isGit) {
    const [b, st] = await Promise.all([
      gitQuick(fullPath, ["rev-parse", "--abbrev-ref", "HEAD"]),
      gitQuick(fullPath, ["status", "--porcelain"]),
    ]);
    branch = b ? b.trim() : null;
    dirtyCount = st ? st.split(/\r?\n/).filter((l) => l.trim().length > 0).length : 0;
  }
  let mtime = new Date(0).toISOString();
  try {
    mtime = fs.statSync(fullPath).mtime.toISOString();
  } catch {
    // ignore
  }
  return {
    name: displayName,
    path: fullPath,
    isGit,
    branch,
    dirtyCount,
    tags: detectProjectTags(fullPath),
    updatedAt: mtime,
    ...(custom ? { custom: true } : {}),
  };
}

export async function listWorkspaceProjects(cfg: StudioConfig): Promise<ProjectInfo[]> {
  const customEntries: CustomProjectEntry[] = Array.isArray(cfg.customProjects)
    ? cfg.customProjects
    : [];
  const customByKey = new Map<string, CustomProjectEntry>();
  for (const entry of customEntries) {
    if (!entry?.path || !entry?.name) continue;
    const resolved = path.resolve(entry.path);
    if (isProtectedPath(resolved)) continue;
    customByKey.set(normalizePathKey(resolved), { ...entry, path: resolved });
  }

  const discovered: Array<{ fullPath: string; displayName: string; custom: boolean }> = [];
  const seenKeys = new Set<string>();

  if (cfg.projectsRoot && fs.existsSync(cfg.projectsRoot)) {
    const dirents = fs.readdirSync(cfg.projectsRoot, { withFileTypes: true });
    const candidates = dirents.filter(
      (d) =>
        d.isDirectory() &&
        !d.name.startsWith(".") &&
        !d.name.startsWith("_") &&
        !isProtectedProjectName(d.name)
    );
    for (const d of candidates) {
      const fullPath = path.join(cfg.projectsRoot, d.name);
      const key = normalizePathKey(fullPath);
      const customMatch = customByKey.get(key);
      seenKeys.add(key);
      discovered.push({
        fullPath,
        displayName: customMatch ? customMatch.name : d.name,
        custom: Boolean(customMatch),
      });
    }
  }

  for (const [key, entry] of customByKey.entries()) {
    if (seenKeys.has(key)) continue;
    try {
      if (!fs.existsSync(entry.path) || !fs.statSync(entry.path).isDirectory()) continue;
    } catch {
      continue;
    }
    seenKeys.add(key);
    discovered.push({
      fullPath: entry.path,
      displayName: entry.name,
      custom: true,
    });
  }

  const results = await Promise.all(
    discovered.map((item) => inspectProjectDir(item.fullPath, item.displayName, item.custom))
  );

  const featuredOrder = ["MigrationEnd", "IphoneEl", "DrawThings", "studio-for-opencode"];
  results.sort((a, b) => {
    const ai = featuredOrder.indexOf(a.name);
    const bi = featuredOrder.indexOf(b.name);
    if (ai !== -1 || bi !== -1) {
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    }
    return b.updatedAt.localeCompare(a.updatedAt);
  });
  return results;
}

export async function createWorkspaceProject(
  cfg: StudioConfig,
  rawInput: string | CreateProjectInput
): Promise<{ ok: true; project: ProjectInfo } | { ok: false; error: string }> {
  const input: CreateProjectInput =
    typeof rawInput === "string" ? { name: rawInput } : rawInput || { name: "" };

  const cleanName = (input.name || "").trim();
  if (!cleanName || cleanName.length > 80) {
    return { ok: false, error: "Project name must be 1-80 characters" };
  }
  if (/[\x00-\x1f]/.test(cleanName)) {
    return { ok: false, error: "Project name contains invalid characters" };
  }
  if (isProtectedProjectName(cleanName)) {
    return { ok: false, error: "Reserved project name" };
  }

  const rawDir = typeof input.directory === "string" ? input.directory.trim() : "";
  let targetDir: string;

  if (rawDir) {
    const expanded = expandUserPath(rawDir);
    const baseDir = path.resolve(expanded);
    if (input.createSubfolder) {
      const requestedSub =
        typeof input.subfolderName === "string" && input.subfolderName.trim()
          ? input.subfolderName.trim()
          : sanitizeFolderSegment(cleanName);
      const validSeg = validateFolderSegment(requestedSub);
      if (!validSeg.ok) return validSeg;
      targetDir = path.resolve(baseDir, validSeg.value);
    } else {
      targetDir = baseDir;
    }

    if (path.parse(targetDir).root === targetDir) {
      return { ok: false, error: "Cannot use filesystem root as a project folder" };
    }
    if (isProtectedPath(targetDir)) {
      return { ok: false, error: "Access to protected project is forbidden" };
    }
    if (isSecretPath(targetDir)) {
      return { ok: false, error: "Access to secret or credential path is forbidden" };
    }
    if (fs.existsSync(targetDir)) {
      try {
        if (!fs.statSync(targetDir).isDirectory()) {
          return { ok: false, error: "Selected path exists and is not a directory" };
        }
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Unable to inspect selected directory",
        };
      }
    }
  } else {
    const rawFolderSeg =
      typeof input.subfolderName === "string" && input.subfolderName.trim()
        ? input.subfolderName.trim()
        : cleanName;
    const validSeg = validateFolderSegment(rawFolderSeg);
    if (!validSeg.ok) {
      return {
        ok: false,
        error:
          typeof rawInput === "string"
            ? "Project name contains invalid characters"
            : validSeg.error,
      };
    }
    const fullPath = path.join(cfg.projectsRoot, validSeg.value);
    const safe = resolveSafeFilePath(fullPath, [cfg.projectsRoot]);
    if (!safe.ok) return safe;
    targetDir = safe.resolved;
  }

  const existedBefore = fs.existsSync(targetDir);
  if (!existedBefore) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const shouldInitGit =
    input.initGit === true ||
    (input.initGit === undefined && !existedBefore && !fs.existsSync(path.join(targetDir, ".git")));
  if (shouldInitGit && !fs.existsSync(path.join(targetDir, ".git"))) {
    await gitQuick(targetDir, ["init"]);
  }

  const isDirectChildOfRoot =
    cfg.projectsRoot &&
    normalizePathKey(path.dirname(targetDir)) === normalizePathKey(cfg.projectsRoot);
  const needsCustomRegistration =
    !isDirectChildOfRoot || path.basename(targetDir) !== cleanName;

  const existingCustom: CustomProjectEntry[] = Array.isArray(cfg.customProjects)
    ? cfg.customProjects
    : [];
  const targetKey = normalizePathKey(targetDir);
  const alreadyRegistered = existingCustom.some((e) => normalizePathKey(e.path) === targetKey);

  if (needsCustomRegistration || alreadyRegistered) {
    const nextEntry: CustomProjectEntry = {
      name: cleanName,
      path: targetDir,
      createdAt: new Date().toISOString(),
    };
    cfg.customProjects = [
      nextEntry,
      ...existingCustom.filter((e) => normalizePathKey(e.path) !== targetKey),
    ];
    persistWorkspaceSettings(cfg);
  }

  const project = await inspectProjectDir(
    targetDir,
    cleanName,
    needsCustomRegistration || alreadyRegistered
  );
  return {
    ok: true,
    project: {
      ...project,
      updatedAt: new Date().toISOString(),
    },
  };
}

export function listProjectFilesTree(
  cfg: StudioConfig,
  projectDir: string,
  maxDepth = 3,
  maxEntries = 350
): { ok: true; tree: FileTreeNode[]; flat: string[] } | { ok: false; error: string } {
  const safe = resolveSafeFilePath(projectDir, cfg.allowedRoots);
  if (!safe.ok) return safe;

  const flat: string[] = [];
  let count = 0;

  function walk(currentDir: string, relBase: string, depth: number): FileTreeNode[] {
    if (depth > maxDepth || count >= maxEntries) return [];
    let dirents: fs.Dirent[];
    try {
      dirents = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return [];
    }

    dirents.sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    });

    const nodes: FileTreeNode[] = [];
    for (const d of dirents) {
      if (count >= maxEntries) break;
      if (d.isDirectory() && IGNORED_DIRS.has(d.name)) continue;
      if (isProtectedProjectName(d.name)) continue;

      const abs = path.join(currentDir, d.name);
      const rel = relBase ? `${relBase}/${d.name}` : d.name;
      if (isSecretPath(abs)) continue;

      count++;
      if (d.isDirectory()) {
        nodes.push({
          name: d.name,
          path: abs,
          relPath: rel,
          type: "dir",
          children: walk(abs, rel, depth + 1),
        });
      } else {
        let size = 0;
        try {
          size = fs.statSync(abs).size;
        } catch {
          // ignore
        }
        flat.push(rel);
        nodes.push({
          name: d.name,
          path: abs,
          relPath: rel,
          type: "file",
          size,
        });
      }
    }
    return nodes;
  }

  const tree = walk(safe.resolved, "", 0);
  return { ok: true, tree, flat };
}

export function readSafeTextFile(
  cfg: StudioConfig,
  targetPath: string
): { ok: true; path: string; content: string; truncated: boolean; size: number } | { ok: false; error: string } {
  const safe = resolveSafeFilePath(targetPath, cfg.allowedRoots);
  if (!safe.ok) return safe;

  try {
    const stat = fs.statSync(safe.resolved);
    if (!stat.isFile()) return { ok: false, error: "Not a regular file" };
    const maxBytes = 200_000;
    const fd = fs.openSync(safe.resolved, "r");
    try {
      const readLen = Math.min(stat.size, maxBytes);
      const buf = Buffer.alloc(readLen);
      fs.readSync(fd, buf, 0, readLen, 0);
      // Simple binary check
      if (buf.includes(0)) {
        return { ok: false, error: "Binary file cannot be previewed as text" };
      }
      return {
        ok: true,
        path: safe.resolved,
        content: buf.toString("utf8"),
        truncated: stat.size > maxBytes,
        size: stat.size,
      };
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to read file" };
  }
}

export async function getProjectGitDiff(
  cfg: StudioConfig,
  projectDir: string,
  fileFilter?: string
): Promise<{ ok: true; data: GitDiffSummary } | { ok: false; error: string }> {
  const safe = resolveSafeFilePath(projectDir, cfg.allowedRoots);
  if (!safe.ok) return safe;

  if (!fs.existsSync(path.join(safe.resolved, ".git"))) {
    return {
      ok: true,
      data: { isGit: false, branch: null, files: [], diffText: "" },
    };
  }

  const [branchRaw, statusRaw] = await Promise.all([
    gitQuick(safe.resolved, ["rev-parse", "--abbrev-ref", "HEAD"]),
    gitQuick(safe.resolved, ["status", "--porcelain"]),
  ]);

  const files: GitDiffSummary["files"] = [];
  for (const line of (statusRaw || "").split(/\r?\n/)) {
    if (line.length < 4) continue;
    const xy = line.slice(0, 2);
    const filePath = line.slice(3).trim().replace(/^"|"$/g, "");
    if (!filePath || isSecretPath(filePath)) continue;
    files.push({
      status: xy.trim() || "M",
      path: filePath,
      staged: xy[0] !== " " && xy[0] !== "?",
    });
  }

  const diffArgs = ["diff", "HEAD", "--no-color", "--unified=3"];
  if (fileFilter && !isSecretPath(fileFilter)) {
    diffArgs.push("--", fileFilter);
  }
  let diffText = (await gitQuick(safe.resolved, diffArgs)) || "";
  if (!diffText) {
    const unstagedArgs = ["diff", "--no-color", "--unified=3"];
    if (fileFilter && !isSecretPath(fileFilter)) unstagedArgs.push("--", fileFilter);
    diffText = (await gitQuick(safe.resolved, unstagedArgs)) || "";
  }
  if (diffText.length > 160_000) {
    diffText = diffText.slice(0, 160_000) + "\n... [diff truncated at 160 KB] ...";
  }

  return {
    ok: true,
    data: {
      isGit: true,
      branch: branchRaw ? branchRaw.trim() : null,
      files,
      diffText,
    },
  };
}
