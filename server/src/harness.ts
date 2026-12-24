import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { StudioConfig } from "./config.js";
import { resolveSafeFilePath } from "./security.js";

const execFileAsync = promisify(execFile);

export type HookEvent = "PreToolUse" | "PostToolUse" | "Stop";

export interface CustomHookRule {
  id: string;
  name: string;
  event: HookEvent;
  /** Tool matcher regex or glob, e.g. "edit|write|patch" or "bash" or "*" */
  toolMatcher: string;
  /** Optional file path glob for file-editing tools, e.g. "*.ts,*.tsx" */
  pathGlob?: string;
  command: string;
  enabled: boolean;
  timeoutMs?: number;
}

export interface HarnessHookPresets {
  autoTypecheck: boolean;
  autoFormat: boolean;
  verifyBeforeDone: boolean;
}

export interface HarnessHooksConfig {
  presets: HarnessHookPresets;
  customHooks: CustomHookRule[];
}

export interface HookExecutionEntry {
  id: string;
  timestamp: string;
  event: HookEvent;
  hookName: string;
  tool?: string;
  target?: string;
  ok: boolean;
  exitCode: number;
  durationMs: number;
  output: string;
}

export type PermissionAction = "allow" | "ask" | "deny";

export interface ProjectPermissionRule {
  id: string;
  permission: string;
  pattern: string;
  action: PermissionAction;
  note?: string;
  createdAt: string;
}

export interface ProjectRuleFile {
  id: string;
  filename: string;
  title: string;
  paths: string[];
  body: string;
  updatedAt: string;
}

export interface LspBinaryInfo {
  id: string;
  name: string;
  languages: string[];
  binary: string;
  installed: boolean;
  resolvedPath: string | null;
}

export const DEFAULT_HOOKS_CONFIG: HarnessHooksConfig = {
  presets: {
    autoTypecheck: true,
    autoFormat: false,
    verifyBeforeDone: false,
  },
  customHooks: [],
};

const MAX_HOOK_LOG_ENTRIES = 80;

function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, filePath);
}

/** Converts a simple glob pattern (*, ?, **) to a case-insensitive RegExp. */
export function globToRegExp(glob: string): RegExp {
  const norm = glob.trim().replace(/\\/g, "/");
  let out = "^";
  for (let i = 0; i < norm.length; i++) {
    const ch = norm[i];
    if (ch === "*") {
      if (norm[i + 1] === "*") {
        out += ".*";
        i++;
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      out += "\\" + ch;
    } else {
      out += ch;
    }
  }
  out += "$";
  return new RegExp(out, "i");
}

/** Matches a command/pattern string against a simple wildcard glob (where * matches anything). */
export function matchPermissionPattern(pattern: string, candidate: string): boolean {
  const p = pattern.trim();
  const c = candidate.trim();
  if (!p || p === "*") return true;
  const escaped = p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i").test(c);
}

export function suggestPermissionPattern(permission: string, rawPatterns: string[]): string {
  const perm = (permission || "").toLowerCase();
  const first = (rawPatterns[0] || "").trim();
  if (!first) return "*";
  if (perm === "bash" || perm === "shell") {
    const tokens = first.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return "*";
    const head = tokens[0];
    if (
      ["npm", "npx", "pnpm", "yarn", "git", "pytest", "python", "python3", "dotnet", "cargo", "go", "node"].includes(
        head.toLowerCase()
      ) &&
      tokens.length >= 2
    ) {
      return `${head} ${tokens[1]}*`;
    }
    return `${head}*`;
  }
  return first;
}

// ---------------------------------------------------------------------------
// Hooks Config & Log
// ---------------------------------------------------------------------------

function resolveHooksFile(cfg: StudioConfig, directory?: string): string {
  if (directory) {
    const safe = resolveSafeFilePath(directory, cfg.allowedRoots);
    if (safe.ok) {
      return path.join(safe.resolved, ".opencode", "hooks.json");
    }
  }
  return path.join(cfg.stateDir, "hooks.json");
}

function resolveHookLogFile(cfg: StudioConfig): string {
  return path.join(cfg.stateDir, "hooks-log.json");
}

export function sanitizeHooksConfig(raw: unknown): HarnessHooksConfig {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const rawPresets =
    obj.presets && typeof obj.presets === "object"
      ? (obj.presets as Record<string, unknown>)
      : {};
  const presets: HarnessHookPresets = {
    autoTypecheck:
      typeof rawPresets.autoTypecheck === "boolean"
        ? rawPresets.autoTypecheck
        : DEFAULT_HOOKS_CONFIG.presets.autoTypecheck,
    autoFormat:
      typeof rawPresets.autoFormat === "boolean"
        ? rawPresets.autoFormat
        : DEFAULT_HOOKS_CONFIG.presets.autoFormat,
    verifyBeforeDone:
      typeof rawPresets.verifyBeforeDone === "boolean"
        ? rawPresets.verifyBeforeDone
        : DEFAULT_HOOKS_CONFIG.presets.verifyBeforeDone,
  };

  const validEvents = new Set<HookEvent>(["PreToolUse", "PostToolUse", "Stop"]);
  const customHooks: CustomHookRule[] = [];
  if (Array.isArray(obj.customHooks)) {
    for (const item of obj.customHooks) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const event = String(rec.event || "") as HookEvent;
      const command = typeof rec.command === "string" ? rec.command.trim() : "";
      const name = typeof rec.name === "string" ? rec.name.trim() : "";
      if (!validEvents.has(event) || !command) continue;
      customHooks.push({
        id:
          typeof rec.id === "string" && rec.id.trim()
            ? rec.id.trim()
            : `hook_${crypto.randomBytes(4).toString("hex")}`,
        name: (name || command.slice(0, 36)).slice(0, 80),
        event,
        toolMatcher:
          typeof rec.toolMatcher === "string" && rec.toolMatcher.trim()
            ? rec.toolMatcher.trim().slice(0, 80)
            : "*",
        ...(typeof rec.pathGlob === "string" && rec.pathGlob.trim()
          ? { pathGlob: rec.pathGlob.trim().slice(0, 120) }
          : {}),
        command: command.slice(0, 500),
        enabled: rec.enabled !== false,
        timeoutMs: Math.min(120_000, Math.max(2000, Number(rec.timeoutMs) || 20_000)),
      });
    }
  }
  return { presets, customHooks };
}

export function getHooksConfig(
  cfg: StudioConfig,
  directory?: string
): { scope: "project" | "global"; config: HarnessHooksConfig; hasProjectOverride: boolean } {
  const globalFile = path.join(cfg.stateDir, "hooks.json");
  const globalCfg = sanitizeHooksConfig(readJsonSafe(globalFile, DEFAULT_HOOKS_CONFIG));

  if (directory) {
    const safe = resolveSafeFilePath(directory, cfg.allowedRoots);
    if (safe.ok) {
      const projFile = path.join(safe.resolved, ".opencode", "hooks.json");
      if (fs.existsSync(projFile)) {
        return {
          scope: "project",
          config: sanitizeHooksConfig(readJsonSafe(projFile, globalCfg)),
          hasProjectOverride: true,
        };
      }
    }
  }
  return { scope: "global", config: globalCfg, hasProjectOverride: false };
}

export function saveHooksConfig(
  cfg: StudioConfig,
  next: unknown,
  directory?: string
): HarnessHooksConfig {
  const clean = sanitizeHooksConfig(next);
  const filePath = resolveHooksFile(cfg, directory);
  writeJsonAtomic(filePath, clean);
  return clean;
}

export function getHookExecutionLog(cfg: StudioConfig, limit = 40): HookExecutionEntry[] {
  const raw = readJsonSafe<unknown>(resolveHookLogFile(cfg), []);
  if (!Array.isArray(raw)) return [];
  return (raw as HookExecutionEntry[]).slice(0, Math.min(MAX_HOOK_LOG_ENTRIES, Math.max(1, limit)));
}

export function appendHookExecutionLog(cfg: StudioConfig, entry: Omit<HookExecutionEntry, "id" | "timestamp">): HookExecutionEntry {
  const full: HookExecutionEntry = {
    id: `hlog_${crypto.randomBytes(4).toString("hex")}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  const existing = getHookExecutionLog(cfg, MAX_HOOK_LOG_ENTRIES);
  const next = [full, ...existing].slice(0, MAX_HOOK_LOG_ENTRIES);
  try {
    writeJsonAtomic(resolveHookLogFile(cfg), next);
  } catch {
    // ignore log write errors
  }
  return full;
}

export function clearHookExecutionLog(cfg: StudioConfig): void {
  try {
    writeJsonAtomic(resolveHookLogFile(cfg), []);
  } catch {
    // ignore
  }
}

/** Runs project verification gate (Stop hook / Verify-Before-Done): detects npm typecheck/test, pytest, or dotnet test. */
export async function runProjectVerificationGate(
  cfg: StudioConfig,
  directory: string
): Promise<{
  ok: boolean;
  steps: Array<{ name: string; command: string; ok: boolean; exitCode: number; durationMs: number; output: string }>;
}> {
  const safe = resolveSafeFilePath(directory, cfg.allowedRoots);
  if (!safe.ok) {
    throw new Error(safe.error);
  }
  const cwd = safe.resolved;
  const hooksState = getHooksConfig(cfg, cwd);
  const steps: Array<{ name: string; command: string; ok: boolean; exitCode: number; durationMs: number; output: string }> = [];

  const runShell = async (name: string, command: string, timeoutMs = 90_000) => {
    const started = Date.now();
    const isWin = process.platform === "win32";
    const shell = isWin ? "cmd.exe" : "/bin/zsh";
    const shellArgs = isWin ? ["/c", command] : ["-lc", command];
    try {
      const { stdout, stderr } = await execFileAsync(shell, shellArgs, {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 2 * 1024 * 1024,
        env: {
          ...process.env,
          PATH: isWin
            ? process.env.PATH
            : `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ""}`,
        },
        windowsHide: true,
      });
      const output = `${stdout || ""}${stderr ? `\n${stderr}` : ""}`.trim().slice(0, 4000);
      const durationMs = Date.now() - started;
      const entry = { name, command, ok: true, exitCode: 0, durationMs, output };
      steps.push(entry);
      appendHookExecutionLog(cfg, { event: "Stop", hookName: name, target: cwd, ok: true, exitCode: 0, durationMs, output: output.slice(0, 600) });
      return true;
    } catch (err) {
      const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
      const combined = `${e.stdout || ""}${e.stderr ? `\n${e.stderr}` : ""}`.trim();
      const output = (combined || e.message || "Failed").slice(0, 4000);
      const exitCode = typeof e.code === "number" ? e.code : 1;
      const durationMs = Date.now() - started;
      const entry = { name, command, ok: false, exitCode, durationMs, output };
      steps.push(entry);
      appendHookExecutionLog(cfg, { event: "Stop", hookName: name, target: cwd, ok: false, exitCode, durationMs, output: output.slice(0, 600) });
      return false;
    }
  };

  // Run custom Stop hooks first if defined
  const stopHooks = hooksState.config.customHooks.filter((h) => h.enabled && h.event === "Stop");
  for (const h of stopHooks) {
    await runShell(h.name, h.command, h.timeoutMs || 60_000);
  }

  // If no custom Stop hooks, auto-detect standard verification commands
  if (stopHooks.length === 0) {
    const pkgPath = path.join(cwd, "package.json");
    if (fs.existsSync(pkgPath)) {
      const pkg = readJsonSafe<{ scripts?: Record<string, string> }>(pkgPath, {});
      if (pkg.scripts?.typecheck) {
        await runShell("npm run typecheck", "npm run typecheck");
      }
      if (pkg.scripts?.test) {
        await runShell("npm test", "npm test");
      }
    } else if (fs.existsSync(path.join(cwd, "pytest.ini")) || fs.existsSync(path.join(cwd, "pyproject.toml"))) {
      const pyBin = fs.existsSync(path.join(cwd, ".venv", "bin", "pytest"))
        ? ".venv/bin/pytest -q"
        : fs.existsSync(path.join(cwd, ".venv", "Scripts", "pytest.exe"))
          ? ".venv\\Scripts\\pytest.exe -q"
          : "pytest -q";
      await runShell("pytest", pyBin);
    }
  }

  return { ok: steps.every((s) => s.ok), steps };
}

// ---------------------------------------------------------------------------
// Per-Project Permission Rules (.opencode/permissions.local.json)
// ---------------------------------------------------------------------------

function resolvePermissionsFile(cfg: StudioConfig, directory: string): string {
  const safe = resolveSafeFilePath(directory, cfg.allowedRoots);
  if (!safe.ok) throw new Error(safe.error);
  return path.join(safe.resolved, ".opencode", "permissions.local.json");
}

export function getProjectPermissionRules(cfg: StudioConfig, directory: string): ProjectPermissionRule[] {
  const file = resolvePermissionsFile(cfg, directory);
  const raw = readJsonSafe<{ rules?: unknown[] }>(file, { rules: [] });
  if (!Array.isArray(raw.rules)) return [];
  const validActions = new Set<PermissionAction>(["allow", "ask", "deny"]);
  const out: ProjectPermissionRule[] = [];
  for (const item of raw.rules) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const permission = typeof rec.permission === "string" ? rec.permission.trim().toLowerCase() : "";
    const pattern = typeof rec.pattern === "string" ? rec.pattern.trim() : "";
    const action = String(rec.action || "").toLowerCase() as PermissionAction;
    if (!permission || !pattern || !validActions.has(action)) continue;
    out.push({
      id: typeof rec.id === "string" && rec.id ? rec.id : `perm_${crypto.randomBytes(4).toString("hex")}`,
      permission,
      pattern,
      action,
      ...(typeof rec.note === "string" && rec.note ? { note: rec.note.slice(0, 140) } : {}),
      createdAt: typeof rec.createdAt === "string" ? rec.createdAt : new Date().toISOString(),
    });
  }
  return out;
}

export function addProjectPermissionRule(
  cfg: StudioConfig,
  directory: string,
  input: { permission: string; pattern: string; action: PermissionAction; note?: string }
): ProjectPermissionRule[] {
  const permission = (input.permission || "").trim().toLowerCase();
  const pattern = (input.pattern || "").trim();
  const action = input.action;
  if (!permission || !pattern || !["allow", "ask", "deny"].includes(action)) {
    throw new Error("Invalid permission rule (requires permission, pattern, and allow|ask|deny)");
  }
  const existing = getProjectPermissionRules(cfg, directory).filter(
    (r) => !(r.permission === permission && r.pattern.toLowerCase() === pattern.toLowerCase())
  );
  const rule: ProjectPermissionRule = {
    id: `perm_${crypto.randomBytes(4).toString("hex")}`,
    permission,
    pattern,
    action,
    ...(input.note?.trim() ? { note: input.note.trim().slice(0, 140) } : {}),
    createdAt: new Date().toISOString(),
  };
  const next = [rule, ...existing];
  writeJsonAtomic(resolvePermissionsFile(cfg, directory), { rules: next });
  return next;
}

export function deleteProjectPermissionRule(
  cfg: StudioConfig,
  directory: string,
  ruleId: string
): ProjectPermissionRule[] {
  const existing = getProjectPermissionRules(cfg, directory);
  const next = existing.filter((r) => r.id !== ruleId);
  writeJsonAtomic(resolvePermissionsFile(cfg, directory), { rules: next });
  return next;
}

/**
 * Evaluates per-project permission rules with strict priority:
 * deny > ask > allow. Returns null if no rule matches.
 */
export function evaluateProjectPermission(
  rules: ProjectPermissionRule[],
  permission: string,
  patterns: string[]
): { action: PermissionAction; rule: ProjectPermissionRule } | null {
  const perm = (permission || "").trim().toLowerCase();
  const candidates = patterns.length > 0 ? patterns : ["*"];
  const matched: ProjectPermissionRule[] = [];

  for (const rule of rules) {
    if (rule.permission !== "*" && rule.permission !== perm) continue;
    const hits = candidates.some((c) => matchPermissionPattern(rule.pattern, c));
    if (hits) matched.push(rule);
  }
  if (matched.length === 0) return null;

  for (const priority of ["deny", "ask", "allow"] as const) {
    const found = matched.find((r) => r.action === priority);
    if (found) return { action: priority, rule: found };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Path-Scoped Project Rules (.opencode/rules/*.md) + /learn
// ---------------------------------------------------------------------------

export function parseRuleMarkdown(filename: string, raw: string, updatedAt: string): ProjectRuleFile {
  const text = raw.replace(/\r\n/g, "\n");
  let title = filename.replace(/\.md$/i, "");
  let paths: string[] = [];
  let body = text.trim();

  if (text.startsWith("---\n")) {
    const endIdx = text.indexOf("\n---", 4);
    if (endIdx !== -1) {
      const fm = text.slice(4, endIdx);
      body = text.slice(endIdx + 4).trim();
      for (const line of fm.split("\n")) {
        const tMatch = line.match(/^title:\s*(.+)$/i);
        if (tMatch) {
          title = tMatch[1].trim().replace(/^["']|["']$/g, "");
          continue;
        }
        const pInline = line.match(/^paths:\s*\[(.*)\]$/i);
        if (pInline) {
          paths = pInline[1]
            .split(",")
            .map((s) => s.trim().replace(/^["']|["']$/g, ""))
            .filter(Boolean);
          continue;
        }
        const pList = line.match(/^\s*-\s+(.+)$/);
        if (pList) {
          paths.push(pList[1].trim().replace(/^["']|["']$/g, ""));
        }
      }
    }
  }
  return {
    id: filename.replace(/\.md$/i, ""),
    filename,
    title,
    paths,
    body,
    updatedAt,
  };
}

export function formatRuleMarkdown(input: { title: string; paths: string[]; body: string }): string {
  const cleanTitle = input.title.trim().replace(/[\r\n]/g, " ");
  const cleanPaths = input.paths.map((p) => p.trim()).filter(Boolean);
  const fmLines = ["---", `title: "${cleanTitle.replace(/"/g, '\\"')}"`];
  if (cleanPaths.length > 0) {
    fmLines.push(`paths: [${cleanPaths.map((p) => `"${p.replace(/"/g, '\\"')}"`).join(", ")}]`);
  }
  fmLines.push("---", "");
  return fmLines.join("\n") + input.body.trim() + "\n";
}

function slugifyRuleName(title: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9\u0400-\u04ff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return ascii || `rule-${crypto.randomBytes(3).toString("hex")}`;
}

export function listProjectRules(cfg: StudioConfig, directory: string): ProjectRuleFile[] {
  const safe = resolveSafeFilePath(directory, cfg.allowedRoots);
  if (!safe.ok) throw new Error(safe.error);
  const rulesDir = path.join(safe.resolved, ".opencode", "rules");
  if (!fs.existsSync(rulesDir)) return [];
  const entries = fs.readdirSync(rulesDir, { withFileTypes: true });
  const out: ProjectRuleFile[] = [];
  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.endsWith(".md")) continue;
    const full = path.join(rulesDir, ent.name);
    try {
      const stat = fs.statSync(full);
      const raw = fs.readFileSync(full, "utf8");
      out.push(parseRuleMarkdown(ent.name, raw, stat.mtime.toISOString()));
    } catch {
      // ignore unreadable rule file
    }
  }
  out.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return out;
}

export function saveProjectRule(
  cfg: StudioConfig,
  directory: string,
  input: { filename?: string; title: string; paths?: string[]; body: string }
): ProjectRuleFile {
  const safe = resolveSafeFilePath(directory, cfg.allowedRoots);
  if (!safe.ok) throw new Error(safe.error);
  if (!input.title?.trim() || !input.body?.trim()) {
    throw new Error("Rule title and body are required");
  }
  const rulesDir = path.join(safe.resolved, ".opencode", "rules");
  fs.mkdirSync(rulesDir, { recursive: true });
  const baseName = input.filename
    ? path.basename(input.filename).replace(/[^a-zA-Z0-9._\-\u0400-\u04ff]/g, "-")
    : `${slugifyRuleName(input.title)}.md`;
  const filename = baseName.endsWith(".md") ? baseName : `${baseName}.md`;
  const fullPath = path.join(rulesDir, filename);
  const content = formatRuleMarkdown({
    title: input.title,
    paths: input.paths || [],
    body: input.body,
  });
  fs.writeFileSync(fullPath, content, "utf8");
  return parseRuleMarkdown(filename, content, new Date().toISOString());
}

export function deleteProjectRule(cfg: StudioConfig, directory: string, filename: string): boolean {
  const safe = resolveSafeFilePath(directory, cfg.allowedRoots);
  if (!safe.ok) throw new Error(safe.error);
  const clean = path.basename(filename);
  if (!clean.endsWith(".md")) return false;
  const fullPath = path.join(safe.resolved, ".opencode", "rules", clean);
  if (!fs.existsSync(fullPath)) return false;
  fs.unlinkSync(fullPath);
  return true;
}

export function matchProjectRulesForPath(rules: ProjectRuleFile[], relPath: string): ProjectRuleFile[] {
  const norm = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  return rules.filter((r) => {
    if (r.paths.length === 0) return false;
    return r.paths.some((glob) => globToRegExp(glob).test(norm));
  });
}

// ---------------------------------------------------------------------------
// LSP Binary & Engine Status
// ---------------------------------------------------------------------------

function findBinaryOnPath(binName: string): string | null {
  const isWin = process.platform === "win32";
  const exts = isWin ? [".cmd", ".exe", ".bat", ""] : [""];
  const extraDirs = isWin
    ? [
        path.join(process.env.APPDATA || "", "npm"),
        path.join(os.homedir(), ".local", "bin"),
        path.join(os.homedir(), ".dotnet", "tools"),
      ]
    : [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        path.join(os.homedir(), ".local", "bin"),
        path.join(os.homedir(), ".cargo", "bin"),
      ];
  const pathDirs = [
    ...extraDirs,
    ...(process.env.PATH || "").split(path.delimiter),
  ].filter(Boolean);

  for (const dir of pathDirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${binName}${ext}`);
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
          return candidate;
        }
      } catch {
        // ignore
      }
    }
  }
  return null;
}

export async function getLspDiagnosticsStatus(cfg: StudioConfig): Promise<{
  activeServers: unknown[];
  binaries: LspBinaryInfo[];
}> {
  const specs = [
    { id: "typescript", name: "TypeScript / JS", languages: ["ts", "tsx", "js", "jsx"], binary: "typescript-language-server" },
    { id: "pyright", name: "Python (Pyright)", languages: ["py"], binary: "pyright-langserver" },
    { id: "csharp", name: "C# (.NET)", languages: ["cs"], binary: "csharp-ls" },
    { id: "rust", name: "Rust", languages: ["rs"], binary: "rust-analyzer" },
    { id: "go", name: "Go", languages: ["go"], binary: "gopls" },
  ];

  const binaries: LspBinaryInfo[] = specs.map((s) => {
    const resolved = findBinaryOnPath(s.binary);
    return { ...s, installed: Boolean(resolved), resolvedPath: resolved };
  });

  let activeServers: unknown[] = [];
  try {
    const res = await fetch(`http://${cfg.engineHost}:${cfg.enginePort}/lsp`, {
      signal: AbortSignal.timeout(2500),
    });
    if (res.ok) {
      const json = await res.json();
      if (Array.isArray(json)) activeServers = json;
    }
  } catch {
    // engine offline or unreachable
  }

  return { activeServers, binaries };
}
