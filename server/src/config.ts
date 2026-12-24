import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadOrCreateAuthToken, loadPeerAuthToken } from "./auth.js";
import { isProtectedPath } from "./security.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface CustomProjectEntry {
  name: string;
  path: string;
  createdAt?: string;
}

export interface ModelRef {
  providerID: string;
  modelID: string;
}

export type AutoReviewRejectMode = "auto-reject" | "escalate";

export interface WorkspaceSettingsFile {
  projectsRoot?: string;
  customProjects?: CustomProjectEntry[];
  autoReviewModel?: ModelRef | null;
  autoReviewRejectMode?: AutoReviewRejectMode;
}

export interface StudioConfig {
  rootDir: string;
  stateDir: string;
  portable: boolean;
  uiDistDir: string;
  engineBin: string;
  opencodeConfigPath: string;
  customProvidersPath: string;
  projectsRoot: string;
  customProjects: CustomProjectEntry[];
  autoReviewModel: ModelRef | null;
  autoReviewRejectMode: AutoReviewRejectMode;
  skillsDir: string;
  rtkPath: string;
  contextModeDir: string;
  queueDir: string;
  engineHost: string;
  enginePort: number;
  studioPort: number;
  tailscaleHost: string | null;
  machineName: string;
  peerName: string;
  peerUrl: string | null;
  authToken: string;
  peerAuthToken: string;
  noSpawnEngine: boolean;
  allowedRoots: string[];
}

export function sanitizeCustomProjects(raw: unknown): CustomProjectEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CustomProjectEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    const rawPath = typeof rec.path === "string" ? rec.path.trim() : "";
    if (!name || !rawPath) continue;
    const resolved = path.resolve(rawPath);
    if (isProtectedPath(resolved)) continue;
    const key = resolved.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      name: name.slice(0, 80),
      path: resolved,
      ...(typeof rec.createdAt === "string" && rec.createdAt ? { createdAt: rec.createdAt } : {}),
    });
  }
  return out;
}

export function computeAllowedRoots(
  projectsRoot: string,
  skillsDir: string,
  rootDir: string,
  customProjects: CustomProjectEntry[] = []
): string[] {
  const candidates = [
    projectsRoot,
    skillsDir,
    rootDir,
    ...customProjects.map((p) => p.path),
  ].filter((p) => Boolean(p) && !isProtectedPath(p));
  return Array.from(new Set(candidates));
}

export function detectTailscaleIpv4(): string | null {
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const addr of entries) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      const parts = addr.address.split(".").map((n) => Number.parseInt(n, 10));
      if (parts.length === 4 && parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) {
        return addr.address;
      }
    }
  }
  return null;
}

export function isGoPoolActiveInStateDir(stateDir: string): boolean {
  const poolPath = path.join(stateDir, "opencode-go-pool.json");
  const parsed = readJsonSafe<{ enabled?: unknown; keys?: unknown }>(poolPath, {});
  return parsed.enabled === true && Array.isArray(parsed.keys) && parsed.keys.length > 0;
}

/**
 * Sanitizes OpenCode's `plugin` array so clean installs and upgraded/moved
 * portable folders never carry dead `file://` plugin URLs or an unused
 * `opencode-go-pool` plugin (which forces OpenCode to run a 30-90s `bun install`
 * on first boot before `/provider` can respond).
 */
export function sanitizePluginList(
  plugins: unknown,
  opts: { goPoolActive: boolean }
): string[] {
  if (!Array.isArray(plugins)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of plugins) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (!trimmed) continue;
    if (!opts.goPoolActive && trimmed.includes("opencode-go-pool")) {
      continue;
    }
    if (trimmed.startsWith("file://")) {
      try {
        const localPath = fileURLToPath(trimmed);
        if (!fs.existsSync(localPath)) continue;
      } catch {
        continue;
      }
    }
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function subagentModelsPath(stateDir: string): string {
  return path.join(stateDir, "subagent-models.json");
}

const SUBAGENT_ROLE_IDS = new Set([
  "explore",
  "researcher",
  "coder",
  "senior-coder",
  "architect",
  "reviewer",
  "tester",
  "general",
]);

export function preparePortableOpencodeConfig(rootDir: string, stateDir: string): string {
  const templatePath = path.join(rootDir, "config", "opencode.portable.json");
  const runtimePath = path.join(stateDir, "opencode.runtime.json");
  const base = readJsonSafe<Record<string, unknown>>(templatePath, {
    $schema: "https://opencode.ai/config.json",
    autoupdate: false,
    share: "disabled",
    default_agent: "build",
  });
  const existing = readJsonSafe<Record<string, unknown>>(runtimePath, {});
  const merged: Record<string, unknown> = { ...base, ...existing };

  // Re-apply saved per-role model overrides into the regenerated runtime config.
  const overrides = readJsonSafe<Record<string, string>>(subagentModelsPath(stateDir), {});
  const existingAgents =
    merged.agent && typeof merged.agent === "object"
      ? (merged.agent as Record<string, unknown>)
      : null;
  const agents: Record<string, unknown> = existingAgents ? { ...existingAgents } : {};
  if (overrides && typeof overrides === "object") {
    for (const [id, model] of Object.entries(overrides)) {
      if (!SUBAGENT_ROLE_IDS.has(id)) continue;
      if (typeof model !== "string" || !model.includes("/")) continue;
      const prev =
        agents[id] && typeof agents[id] === "object"
          ? (agents[id] as Record<string, unknown>)
          : {};
      const next: Record<string, unknown> = {
        ...prev,
        mode: typeof prev.mode === "string" && prev.mode ? prev.mode : "subagent",
        model,
      };
      if (prev.model !== model) delete next.variant;
      agents[id] = next;
    }
  }
  if (existingAgents || Object.keys(agents).length > 0) {
    merged.agent = agents;
  }

  // Always re-resolve portable instruction path relative to current unzipped location.
  // Keep plugin list empty unless a valid active plugin is actually configured so
  // first-run OpenCode never stalls 30-90s downloading npm/bun plugin dependencies
  // before `/provider` can respond.
  const instructionsFile = path.join(rootDir, "config", "STUDIO_INSTRUCTIONS.portable.md");
  merged.instructions = fs.existsSync(instructionsFile) ? [instructionsFile] : [];
  merged.plugin = sanitizePluginList(existing.plugin, {
    goPoolActive: isGoPoolActiveInStateDir(stateDir),
  });

  try {
    writeJsonAtomic(runtimePath, merged);
    return runtimePath;
  } catch {
    return templatePath;
  }
}

export function loadStudioConfig(): StudioConfig {
  const rootDir = path.resolve(__dirname, "..", "..");
  const isWin = process.platform === "win32";
  const home = os.homedir();
  const portable =
    process.env.STUDIO_PORTABLE === "1" ||
    fs.existsSync(path.join(rootDir, "portable.json"));

  const stateDir =
    (process.env.STUDIO_STATE_DIR || "").trim() || path.join(rootDir, "state");

  const savedWorkspace = readJsonSafe<WorkspaceSettingsFile>(
    path.join(stateDir, "workspace-settings.json"),
    {}
  );
  const savedRoot =
    typeof savedWorkspace.projectsRoot === "string" &&
    savedWorkspace.projectsRoot.trim() &&
    fs.existsSync(savedWorkspace.projectsRoot.trim())
      ? savedWorkspace.projectsRoot.trim()
      : null;
  const customProjects = sanitizeCustomProjects(savedWorkspace.customProjects);
  const autoReviewModel: ModelRef | null =
    savedWorkspace.autoReviewModel &&
    typeof savedWorkspace.autoReviewModel.providerID === "string" &&
    savedWorkspace.autoReviewModel.providerID.trim() &&
    typeof savedWorkspace.autoReviewModel.modelID === "string" &&
    savedWorkspace.autoReviewModel.modelID.trim()
      ? {
          providerID: savedWorkspace.autoReviewModel.providerID.trim(),
          modelID: savedWorkspace.autoReviewModel.modelID.trim(),
        }
      : null;
  const autoReviewRejectMode: AutoReviewRejectMode =
    savedWorkspace.autoReviewRejectMode === "escalate" ? "escalate" : "auto-reject";

  const defaultProjectsRoot = path.join(home, "Documents", "OpenCode Projects");

  const projectsRoot = savedRoot || process.env.STUDIO_PROJECTS_ROOT || defaultProjectsRoot;
  if (portable && !fs.existsSync(projectsRoot)) {
    try {
      fs.mkdirSync(projectsRoot, { recursive: true });
    } catch {
      // ignore if user Documents is unavailable
    }
  }

  const skillsDir =
    process.env.STUDIO_SKILLS_DIR ||
    path.join(home, ".lmstudio", "skills");

  const rtkPath =
    process.env.STUDIO_RTK_PATH ||
    (isWin ? path.join(home, ".local", "bin", "rtk.exe") : "/opt/homebrew/bin/rtk");

  const contextModeDir =
    process.env.STUDIO_CONTEXT_MODE_DIR ||
    path.join(home, ".context-mode");

  const queueDir =
    process.env.STUDIO_QUEUE_DIR ||
    (portable ? "" : path.join(stateDir, "queue"));

  const engineBin =
    process.env.OPENCODE_BIN ||
    path.join(rootDir, "engine", isWin ? "opencode.exe" : "opencode");

  const defaultStudioConfigPath = path.join(
    rootDir,
    "config",
    isWin ? "opencode.studio.json" : "opencode.studio.mac.json"
  );
  const opencodeConfigPath =
    process.env.OPENCODE_CONFIG ||
    (portable || !fs.existsSync(defaultStudioConfigPath)
      ? preparePortableOpencodeConfig(rootDir, stateDir)
      : defaultStudioConfigPath);

  const customProvidersPath = portable
    ? path.join(stateDir, "custom-providers.json")
    : path.join(rootDir, "config", "custom-providers.json");
  const uiDistDir = path.join(rootDir, "ui", "dist");

  const tailscaleHost = portable
    ? process.env.STUDIO_TAILSCALE_IP || null
    : process.env.STUDIO_TAILSCALE_IP || detectTailscaleIpv4();

  const machineName =
    process.env.STUDIO_MACHINE_NAME || os.hostname() || (isWin ? "Windows PC" : "Mac");
  const peerName = process.env.STUDIO_PEER_NAME || "";
  const defaultPeerUrl = null;
  const peerUrl =
    process.env.STUDIO_PEER_URL !== undefined
      ? process.env.STUDIO_PEER_URL || null
      : defaultPeerUrl;

  const authToken = loadOrCreateAuthToken(rootDir, stateDir);
  const peerAuthToken = loadPeerAuthToken(rootDir, authToken, stateDir);

  const allowedRoots = computeAllowedRoots(projectsRoot, skillsDir, rootDir, customProjects);

  return {
    rootDir,
    stateDir,
    portable,
    uiDistDir,
    engineBin,
    opencodeConfigPath,
    customProvidersPath,
    projectsRoot,
    customProjects,
    autoReviewModel,
    autoReviewRejectMode,
    skillsDir,
    rtkPath,
    contextModeDir,
    queueDir,
    engineHost: process.env.OPENCODE_HOST || "127.0.0.1",
    enginePort: Number.parseInt(process.env.OPENCODE_PORT || "4096", 10),
    studioPort: Number.parseInt(process.env.STUDIO_PORT || "4097", 10),
    tailscaleHost,
    machineName,
    peerName,
    peerUrl,
    authToken,
    peerAuthToken,
    noSpawnEngine: process.env.STUDIO_NO_SPAWN_ENGINE === "1",
    allowedRoots,
  };
}

export function readJsonSafe<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return fallback;
  }
}

export function readJsonStrict<T>(
  filePath: string
): { ok: true; data: T } | { ok: false; missing: boolean; error: string } {
  if (!fs.existsSync(filePath)) {
    return { ok: false, missing: true, error: "File does not exist" };
  }
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as T;
    if (!parsed || typeof parsed !== "object") {
      return { ok: false, missing: false, error: "JSON root is not an object" };
    }
    return { ok: true, data: parsed };
  } catch (err) {
    return {
      ok: false,
      missing: false,
      error: err instanceof Error ? err.message : "Failed to read JSON file",
    };
  }
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const nonce = `${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;
  const tmp = `${filePath}.tmp.${nonce}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  try {
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        fs.renameSync(tmp, filePath);
        return;
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES") break;
        // Brief synchronous backoff for Windows Defender / concurrent reader lock
        const end = Date.now() + 25 * (attempt + 1);
        while (Date.now() < end) {
          // spin briefly
        }
      }
    }
    throw lastErr;
  } finally {
    if (fs.existsSync(tmp)) {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // ignore cleanup failure
      }
    }
  }
}
