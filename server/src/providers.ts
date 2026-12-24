import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { StudioConfig, readJsonSafe, readJsonStrict, writeJsonAtomic } from "./config.js";

const execFileAsync = promisify(execFile);
let localSyncQueue: Promise<unknown> = Promise.resolve();

export interface CustomProviderInput {
  id: string;
  name: string;
  baseURL: string;
  apiKey?: string;
  models: Array<{ id: string; name?: string; context?: number; output?: number }>;
}

interface OpenCodeConfigFile {
  provider?: Record<string, Record<string, unknown>>;
  [key: string]: unknown;
}

export interface LocalModelDiscovery {
  lmstudio: { online: boolean; models: string[]; loaded: string[]; note?: string };
  updatedConfig: boolean;
}

const NON_CHAT_MODEL_RE = /(?:^|[/._-])(embed|embedding|whisper|tts|kokoro|silero|voxtral|rerank|bge|e5-|nomic-embed)/i;
const BINARY_THINKING_RE = /(qwen3|qwen35|qwq|deepseek[-_]?r1|thinking|cogito|nemotron|glm[-_]?4\.[5-9]|glm[-_]?5)/i;
const EFFORT_LEVELS_RE = /(gpt[-_]?oss|o1|o3|o4)/i;

function classifyLocalReasoning(meta: {
  id: string;
  displayName?: string;
  architecture?: string;
}): "binary" | "effort3" | "none" {
  const hay = `${meta.id} ${meta.displayName || ""} ${meta.architecture || ""}`;
  if (EFFORT_LEVELS_RE.test(hay)) return "effort3";
  if (BINARY_THINKING_RE.test(hay)) return "binary";
  return "none";
}

function sanitizeProviderId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

async function fetchOpenAiModels(baseUrl: string, token?: string): Promise<{ online: boolean; models: string[]; note?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2200);
  try {
    const headers: Record<string, string> = {};
    if (token) headers["Authorization"] = `Bearer ${token}`;
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, {
      headers,
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) {
      return { online: true, models: [], note: "Auth token required (enter LM_API_TOKEN in Providers)" };
    }
    if (!res.ok) {
      return { online: false, models: [], note: `HTTP ${res.status}` };
    }
    const data = (await res.json()) as { data?: Array<{ id?: string }> };
    const models = (data.data || [])
      .map((m) => m.id)
      .filter((id): id is string => typeof id === "string" && id.length > 0 && !NON_CHAT_MODEL_RE.test(id));
    return { online: true, models };
  } catch {
    return { online: false, models: [] };
  } finally {
    clearTimeout(timer);
  }
}

export interface LmsLoadedItem {
  id: string;
  displayName?: string;
  architecture?: string;
  vision?: boolean;
  contextLength?: number;
}

/**
 * Stable per-model metadata from `lms ls --json` (downloaded models).
 * Unlike `lms ps`, this list does not change when a model is loaded/unloaded,
 * so it is safe to drive the provider whitelist from it.
 */
export interface LmsCatalogEntry {
  id: string;
  displayName?: string;
  architecture?: string;
  vision?: boolean;
  maxContextLength?: number;
}

export function resolveLmsBinary(): string {
  const home = os.homedir();
  const candidates =
    process.platform === "win32"
      ? [
          path.join(home, ".lmstudio", "bin", "lms.exe"),
          "lms.exe",
        ]
      : [
          path.join(home, ".lmstudio", "bin", "lms"),
          "/opt/homebrew/bin/lms",
          "/usr/local/bin/lms",
          "lms",
        ];
  for (const cand of candidates) {
    if (path.isAbsolute(cand) && fs.existsSync(cand)) {
      return cand;
    }
  }
  return candidates[candidates.length - 1];
}

async function listLmsLoadedModels(): Promise<LmsLoadedItem[]> {
  const loaded: LmsLoadedItem[] = [];
  const lmsCmd = resolveLmsBinary();
  try {
    const { stdout } = await execFileAsync(lmsCmd, ["ps", "--json"], {
      timeout: 3500,
      windowsHide: true,
    });
    const parsed = JSON.parse(stdout);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const id = item?.identifier || item?.modelKey || item?.path;
        if (typeof id === "string" && id && !NON_CHAT_MODEL_RE.test(id)) {
          const rawCtx =
            typeof item?.contextLength === "number" && item.contextLength > 0
              ? item.contextLength
              : typeof item?.loadedContextLength === "number" && item.loadedContextLength > 0
                ? item.loadedContextLength
                : undefined;
          loaded.push({
            id,
            displayName: typeof item?.displayName === "string" ? item.displayName : undefined,
            architecture: typeof item?.architecture === "string" ? item.architecture : undefined,
            vision: Boolean(item?.vision),
            contextLength: rawCtx,
          });
        }
      }
    }
  } catch {
    // lms CLI optional
  }
  return loaded;
}

/**
 * Stable catalog of downloaded chat models (`lms ls --json`).
 * Excludes embeddings/audio/TTS models and never depends on load state.
 */
async function listLmsCatalogModels(): Promise<LmsCatalogEntry[]> {
  const catalog: LmsCatalogEntry[] = [];
  const lmsCmd = resolveLmsBinary();
  try {
    const { stdout } = await execFileAsync(lmsCmd, ["ls", "--json"], {
      timeout: 5000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    });
    const parsed = JSON.parse(stdout);
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        const type = String(item?.type || "").toLowerCase();
        const id = item?.modelKey || item?.identifier;
        if (typeof id !== "string" || !id) continue;
        if (type && type !== "llm") continue;
        if (NON_CHAT_MODEL_RE.test(id)) continue;
        const maxCtx =
          typeof item?.maxContextLength === "number" && item.maxContextLength > 0
            ? item.maxContextLength
            : undefined;
        catalog.push({
          id,
          displayName: typeof item?.displayName === "string" ? item.displayName : undefined,
          architecture: typeof item?.architecture === "string" ? item.architecture : undefined,
          vision: Boolean(item?.vision),
          maxContextLength: maxCtx,
        });
      }
    }
  } catch {
    // lms CLI optional (fall back to HTTP catalog + previous whitelist)
  }
  return catalog;
}

export function buildLmStudioProviderConfig(
  uniqueActive: string[],
  loadedMeta: Map<string, LmsLoadedItem>,
  studioPort: number,
  platform: NodeJS.Platform = process.platform,
  options: {
    catalog?: Map<string, LmsCatalogEntry>;
    previousContext?: Map<string, number>;
  } = {}
): Record<string, unknown> {
  const modelsMap: Record<string, unknown> = {};
  for (const id of uniqueActive) {
    const loaded = loadedMeta.get(id);
    const catalogEntry = options.catalog?.get(id);
    const displayName = loaded?.displayName || catalogEntry?.displayName;
    const architecture = loaded?.architecture || catalogEntry?.architecture;
    const vision = Boolean(loaded?.vision ?? catalogEntry?.vision);

    // Context length policy (stable across load/unload):
    //  1) live loaded context if the model is currently loaded;
    //  2) previously written context (sticky) so unloading does not shrink it;
    //  3) conservative default capped at 64K / model max.
    const loadedCtx =
      loaded?.contextLength && loaded.contextLength > 0 ? loaded.contextLength : undefined;
    const prevCtx = options.previousContext?.get(id);
    const maxCtx =
      catalogEntry?.maxContextLength && catalogEntry.maxContextLength > 0
        ? catalogEntry.maxContextLength
        : undefined;
    const fallbackCtx = Math.min(maxCtx ?? 65536, 65536);
    const ctx = loadedCtx ?? prevCtx ?? fallbackCtx;

    const mode = classifyLocalReasoning({
      id,
      displayName,
      architecture,
    });

    const reasoningBlock =
      mode === "binary"
        ? {
            reasoning: true,
            variants: {
              on: { reasoningEffort: "high" },
              off: { reasoningEffort: "none" },
              low: { disabled: true },
              medium: { disabled: true },
              high: { disabled: true },
            },
          }
        : mode === "effort3"
          ? {
              reasoning: true,
              variants: {
                low: { reasoningEffort: "low" },
                medium: { reasoningEffort: "medium" },
                high: { reasoningEffort: "high" },
              },
            }
          : { reasoning: false };

    modelsMap[id] = {
      name: `${id} (LM Studio)`,
      ...(vision ? { attachment: true } : {}),
      limit: { context: ctx, output: Math.min(16384, Math.floor(ctx / 2)) },
      ...reasoningBlock,
    };
  }
  return {
    npm: "@ai-sdk/openai-compatible",
    name: platform === "darwin" ? "LM Studio (Mac / Remote)" : "LM Studio (Local GPU)",
    env: ["LM_API_TOKEN"],
    options: {
      baseURL: `http://127.0.0.1:${studioPort}/api/lms-compat/v1`,
    },
    whitelist: uniqueActive,
    models: modelsMap,
  };
}

export interface SyncLocalProvidersOptions {
  /** Bypass the two-tick stability gate (startup / explicit user sync). */
  force?: boolean;
  /** How long a new catalog must stay identical before it is written (default 20s). */
  stabilityMs?: number;
  /** How long a removed model id is ignored before pruning (default 10m; 0 = immediate). */
  removalGraceMs?: number;
  /** Optional probe hooks for deterministic unit tests. */
  deps?: {
    fetchHttpModels?: (
      baseUrl: string,
      token?: string
    ) => Promise<{ online: boolean; models: string[]; note?: string }>;
    listLoaded?: () => Promise<LmsLoadedItem[]>;
    listCatalog?: () => Promise<LmsCatalogEntry[]>;
  };
}

let pendingLmStudioSignature: string | null = null;
let pendingLmStudioSince = 0;

const lmStudioMissingSince = new Map<string, number>();

/**
 * Pure whitelist resolver (unit-tested).
 *
 * The `lms ls` catalog is the source of truth for additions, and the previous
 * whitelist is unioned in so a catalog that transiently omits an id (transient
 * remote LM Studio peers) never shrinks the provider. If the CLI is unavailable,
 * fall back to the HTTP catalog and keep the previous whitelist so churn never
 * shrinks it.
 */
export function resolveLmStudioWhitelist(input: {
  catalogIds: string[];
  loadedIds: string[];
  httpModels: string[];
  previousWhitelist: string[];
}): string[] {
  if (input.catalogIds.length > 0) {
    return uniqueStrings([...input.catalogIds, ...input.loadedIds, ...input.previousWhitelist]);
  }
  return uniqueStrings([
    ...input.httpModels,
    ...input.loadedIds,
    ...input.previousWhitelist,
  ]);
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    if (!value || seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

export function applyRemovalGrace(input: {
  previousWhitelist: string[];
  presentIds: string[];
  missingSince: Map<string, number>;
  now: number;
  graceMs: number;
}): string[] {
  const present = new Set(input.presentIds);
  const out: string[] = [];
  for (const id of input.previousWhitelist) {
    if (present.has(id)) {
      out.push(id);
      input.missingSince.delete(id);
      continue;
    }
    if (input.graceMs <= 0) {
      input.missingSince.delete(id);
      continue;
    }
    const since = input.missingSince.get(id);
    if (since === undefined) {
      input.missingSince.set(id, input.now);
      out.push(id);
    } else if (input.now - since < input.graceMs) {
      out.push(id);
    } else {
      input.missingSince.delete(id);
    }
  }
  const previous = new Set(input.previousWhitelist);
  for (const id of [...input.missingSince.keys()]) {
    if (!previous.has(id)) input.missingSince.delete(id);
  }
  return out;
}

function readPreviousLmStudioState(provider: unknown): {
  whitelist: string[];
  contextById: Map<string, number>;
} {
  const whitelist: string[] = [];
  const contextById = new Map<string, number>();
  if (!provider || typeof provider !== "object") return { whitelist, contextById };
  const raw = provider as Record<string, unknown>;
  if (Array.isArray(raw.whitelist)) {
    for (const id of raw.whitelist) {
      if (typeof id === "string" && id.trim()) whitelist.push(id.trim());
    }
  }
  if (raw.models && typeof raw.models === "object") {
    for (const [id, entry] of Object.entries(raw.models as Record<string, unknown>)) {
      if (!entry || typeof entry !== "object") continue;
      const limit = (entry as Record<string, unknown>).limit;
      if (!limit || typeof limit !== "object") continue;
      const ctx = (limit as Record<string, unknown>).context;
      if (typeof ctx === "number" && Number.isFinite(ctx) && ctx > 0) {
        contextById.set(id, ctx);
      }
    }
  }
  return { whitelist, contextById };
}

/**
 * Syncs the local LM Studio provider catalog into opencode.studio*.json.
 *
 * The whitelist is driven by `lms ls` (all downloaded chat models) rather than
 * `lms ps` (currently loaded models), so loading/unloading a model no longer
 * flips the provider between two different shapes on every 15s tick. Loaded
 * context lengths are applied when a model is loaded and kept sticky after it
 * is unloaded. Catalog changes must survive two consecutive observations before
 * being written, which damps transient remote LM Studio peer churn.
 */
export async function syncLocalProvidersIntoConfig(
  cfg: StudioConfig,
  opts: SyncLocalProvidersOptions = {}
): Promise<LocalModelDiscovery> {
  const run = async (): Promise<LocalModelDiscovery> => {
    const lmsToken = process.env.LM_API_TOKEN || undefined;
    const fetchHttp = opts.deps?.fetchHttpModels ?? fetchOpenAiModels;
    const listLoaded = opts.deps?.listLoaded ?? listLmsLoadedModels;
    const listCatalog = opts.deps?.listCatalog ?? listLmsCatalogModels;

    // CRITICAL: Probe HTTP :1234 passively FIRST before touching `lms` / `lms.exe`.
    // On Windows, invoking `lms.exe` when no local LM Studio server/daemon is running
    // can auto-start the LM Studio background service — even when OpenCode Studio is
    // launched standalone in Studio-only / minimal (0 VRAM) mode.
    const lmsHttp = await fetchHttp("http://127.0.0.1:1234/v1", lmsToken);
    const [lmsLoaded, lmsCatalog] = lmsHttp.online
      ? await Promise.all([listLoaded(), listCatalog()])
      : [[], []];

    const loadedIds = lmsLoaded.map((m) => m.id);
    const loadedMeta = new Map(lmsLoaded.map((m) => [m.id, m]));
    const catalogMeta = new Map(lmsCatalog.map((m) => [m.id, m]));
    const catalogIds = lmsCatalog.map((m) => m.id);
    const preliminaryModels = resolveLmStudioWhitelist({
      catalogIds,
      loadedIds,
      httpModels: lmsHttp.models,
      previousWhitelist: [],
    });

    let updatedConfig = false;
    const existing = readJsonStrict<OpenCodeConfigFile>(cfg.opencodeConfigPath);
    // CRITICAL SAFETY: If opencodeConfigPath exists on disk but could not be read/parsed
    // (e.g. transient Windows lock), NEVER fall back to `{}` and overwrite mcp/plugin/skills!
    if (!existing.ok && !existing.missing) {
      return {
        lmstudio: {
          online: lmsHttp.online || loadedIds.length > 0,
          models: preliminaryModels,
          loaded: loadedIds,
          note: `Skipped config write: ${existing.error}`,
        },
        updatedConfig: false,
      };
    }
    const ocConfig: OpenCodeConfigFile = existing.ok ? existing.data : {};
    if (!ocConfig.provider || typeof ocConfig.provider !== "object") {
      ocConfig.provider = {};
    }

    const previous = readPreviousLmStudioState(ocConfig.provider["lmstudio"]);

    // Stable source of truth: downloaded chat models (`lms ls`) + anything
    // currently loaded. Removals are graced so LM Studio remote link flapping
    // cannot shrink the provider; if the lms CLI is unavailable, keep the previous list.
    const presentIds = uniqueStrings([...catalogIds, ...loadedIds, ...lmsHttp.models]);
    const gracedPrevious =
      catalogIds.length === 0
        ? previous.whitelist
        : applyRemovalGrace({
            previousWhitelist: previous.whitelist,
            presentIds,
            missingSince: lmStudioMissingSince,
            now: Date.now(),
            graceMs: opts.removalGraceMs ?? 600_000,
          });
    const uniqueActive = resolveLmStudioWhitelist({
      catalogIds,
      loadedIds,
      httpModels: lmsHttp.models,
      previousWhitelist: gracedPrevious,
    });

    // Clean up legacy venice-bridge if present (OpenCode natively supports Venice AI directly)
    if ("venice-bridge" in ocConfig.provider) {
      delete ocConfig.provider["venice-bridge"];
      updatedConfig = true;
    }

    if (uniqueActive.length > 0) {
      const nextLmStudio = buildLmStudioProviderConfig(
        uniqueActive,
        loadedMeta,
        cfg.studioPort,
        process.platform,
        { catalog: catalogMeta, previousContext: previous.contextById }
      );
      const prevJson = JSON.stringify(ocConfig.provider["lmstudio"] ?? null);
      const nextJson = JSON.stringify(nextLmStudio);
      if (prevJson !== nextJson) {
        const stabilityMs = opts.stabilityMs ?? 20_000;
        const now = Date.now();
        let apply = Boolean(opts.force);
        if (!apply) {
          if (pendingLmStudioSignature !== nextJson) {
            pendingLmStudioSignature = nextJson;
            pendingLmStudioSince = now;
          } else if (now - pendingLmStudioSince >= stabilityMs) {
            apply = true;
          }
        }
        if (apply) {
          ocConfig.provider["lmstudio"] = nextLmStudio;
          pendingLmStudioSignature = null;
          pendingLmStudioSince = 0;
          updatedConfig = true;
        }
      } else {
        pendingLmStudioSignature = null;
        pendingLmStudioSince = 0;
      }
    }

    if (updatedConfig) {
      writeJsonAtomic(cfg.opencodeConfigPath, ocConfig);
    }

    return {
      lmstudio: {
        online: lmsHttp.online || loadedIds.length > 0,
        models: uniqueActive,
        loaded: loadedIds,
        note: lmsHttp.note,
      },
      updatedConfig,
    };
  };

  const next = localSyncQueue.then(run, run);
  localSyncQueue = next.catch(() => {});
  return next;
}

export function upsertCustomProvider(cfg: StudioConfig, input: CustomProviderInput): { id: string } {
  const id = sanitizeProviderId(input.id || input.name);
  if (!id || id.length < 2) {
    throw new Error("Invalid provider ID (use at least 2 alphanumeric characters)");
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(input.baseURL);
  } catch {
    throw new Error("Invalid baseURL");
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error("baseURL must start with http:// or https://");
  }

  const modelsObj: Record<string, unknown> = {};
  const whitelist: string[] = [];
  for (const m of input.models || []) {
    const mid = (m.id || "").trim();
    if (!mid) continue;
    whitelist.push(mid);
    modelsObj[mid] = {
      name: (m.name || mid).trim(),
      limit: {
        context: Number(m.context) > 1000 ? Number(m.context) : 128000,
        output: Number(m.output) > 256 ? Number(m.output) : 16384,
      },
    };
  }
  if (Object.keys(modelsObj).length === 0) {
    throw new Error("At least one model ID is required");
  }

  const providerDef = {
    npm: "@ai-sdk/openai-compatible",
    name: (input.name || id).trim(),
    options: {
      baseURL: input.baseURL.trim(),
    },
    whitelist,
    models: modelsObj,
  };

  const existing = readJsonStrict<OpenCodeConfigFile>(cfg.opencodeConfigPath);
  if (!existing.ok && !existing.missing) {
    throw new Error(`Refusing to overwrite unreadable OpenCode config: ${existing.error}`);
  }
  const ocConfig: OpenCodeConfigFile = existing.ok ? existing.data : {};
  if (!ocConfig.provider) ocConfig.provider = {};
  ocConfig.provider[id] = providerDef;
  writeJsonAtomic(cfg.opencodeConfigPath, ocConfig);

  const customFile = readJsonSafe<{ providers: Record<string, unknown> }>(cfg.customProvidersPath, {
    providers: {},
  });
  customFile.providers[id] = providerDef;
  writeJsonAtomic(cfg.customProvidersPath, customFile);

  return { id };
}

export function deleteCustomProvider(cfg: StudioConfig, rawId: string): boolean {
  const id = sanitizeProviderId(rawId);
  if (!id) return false;
  const customFile = readJsonSafe<{ providers: Record<string, unknown> }>(cfg.customProvidersPath, {
    providers: {},
  });
  if (!(id in customFile.providers)) return false;

  delete customFile.providers[id];
  writeJsonAtomic(cfg.customProvidersPath, customFile);

  const existing = readJsonStrict<OpenCodeConfigFile>(cfg.opencodeConfigPath);
  if (existing.ok && existing.data.provider && id in existing.data.provider) {
    delete existing.data.provider[id];
    writeJsonAtomic(cfg.opencodeConfigPath, existing.data);
  }
  return true;
}

export function listCustomProviders(cfg: StudioConfig): Record<string, unknown> {
  const customFile = readJsonSafe<{ providers: Record<string, unknown> }>(cfg.customProvidersPath, {
    providers: {},
  });
  return customFile.providers || {};
}
