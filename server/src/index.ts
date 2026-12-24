import { commandPrefix, configureCommandCode, loginCommandCode } from "./commandCode.js";
import { proxyCommandCode } from "./commandCodeProxy.js";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http, { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  buildSetSessionCookieHeader,
  isAuthorizedRequest,
} from "./auth.js";
import {
  detectTailscaleIpv4,
  loadStudioConfig,
  readJsonSafe,
  readJsonStrict,
  StudioConfig,
  writeJsonAtomic,
} from "./config.js";
import { EngineManager } from "./engine.js";
import { EngineActivityTracker } from "./engineActivity.js";
import { SessionTrustApprover, normalizeTrustMode, type TrustModeValue } from "./sessionTrust.js";
import { EngineReloadScheduler } from "./engineReload.js";
import {
  addGoPoolKey,
  clearGoPoolCooldowns,
  configureGoPool,
  ensureGoPoolSeeded,
  getGoPoolStatus,
  maskGoKey,
  pickGoPoolKey,
  preferGoPoolKey,
  refreshGoPoolQuotas,
  removeGoPoolKey,
  setGoPoolEnabled,
} from "./opencodeGoPool.js";
import { proxyOpenCodeGo } from "./opencodeGoProxy.js";
import {
  createWorkspaceProject,
  getProjectGitDiff,
  listProjectFilesTree,
  listWorkspaceProjects,
  persistWorkspaceSettings,
  readSafeTextFile,
} from "./projects.js";
import {
  CustomProviderInput,
  deleteCustomProvider,
  listCustomProviders,
  syncLocalProvidersIntoConfig,
  upsertCustomProvider,
} from "./providers.js";
import { proxyLmStudioCompat } from "./lmsCompat.js";
import { proxyToOpenCode } from "./proxy.js";
import { isAllowedClientIp, isAllowedOrigin } from "./security.js";
import { listLocalSkills } from "./skills.js";
import { collectTelemetry } from "./telemetry.js";
import { collectQuotas } from "./quotas.js";
import {
  AutoReviewRequest,
  clearAutoReviewLog,
  getAutoReviewLog,
  runSubagentAutoReview,
  setAutoReviewModel,
  setAutoReviewRejectMode,
} from "./autoReview.js";
import { detectVoiceStatus, transcribeAudioBuffer } from "./voice.js";
import {
  getSubagentsConfig,
  updateSubagentsConfig,
  UpdateSubagentsPayload,
} from "./subagents.js";
import {
  buildToolsCatalog,
  checkToolsResetSafety,
  mergeSessionPrefs,
  validateSessionPrefsPatch,
  withSessionPrefsDefaults,
} from "./sessionPrefs.js";
import {
  closeMemoryBridge,
  deleteMemory,
  getMemoryHealth,
  listMemories,
  searchMemories,
  storeMemory,
} from "./memoryBridge.js";
import { TerminalManager } from "./terminal.js";
import {
  addProjectPermissionRule,
  clearHookExecutionLog,
  deleteProjectPermissionRule,
  deleteProjectRule,
  getHookExecutionLog,
  getHooksConfig,
  getLspDiagnosticsStatus,
  getProjectPermissionRules,
  listProjectRules,
  PermissionAction,
  runProjectVerificationGate,
  saveHooksConfig,
  saveProjectRule,
} from "./harness.js";
import {
  createWorktree,
  getWorktreeDiff,
  listWorktrees,
  mergeWorktree,
  removeWorktree,
} from "./worktrees.js";
import { BackgroundTaskManager } from "./backgroundTasks.js";

const sharedTerminalManager = new TerminalManager();
const sharedBgTasks = new BackgroundTaskManager();

function readStudioVersion(): string {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")
    ) as { version?: string };
    return typeof pkg.version === "string" && pkg.version ? pkg.version : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

const STUDIO_VERSION = readStudioVersion();

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(body);
}

async function readJsonBody<T>(req: IncomingMessage, maxBytes = 1_000_000): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw new Error("Request body too large");
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as T) : ({} as T);
}

function serveStaticUi(
  cfg: StudioConfig,
  pathname: string,
  res: ServerResponse,
  setCookieHeader?: string
): void {
  if (!fs.existsSync(cfg.uiDistDir)) {
    const hdrs: http.OutgoingHttpHeaders = { "content-type": "text/html; charset=utf-8" };
    if (setCookieHeader) hdrs["set-cookie"] = setCookieHeader;
    res.writeHead(503, hdrs);
    res.end(
      `<!doctype html><html><body style="background:#0c0d10;color:#e5e7eb;font-family:sans-serif;padding:40px">
      <h2>Studio for OpenCode UI not built yet</h2>
      <p>Run <code>npm run build:ui</code> inside <code>Studio for OpenCode</code>.</p>
      </body></html>`
    );
    return;
  }

  let cleanPath = pathname === "/" ? "/index.html" : pathname;
  try {
    cleanPath = decodeURIComponent(cleanPath);
  } catch {
    res.writeHead(400);
    res.end("Bad URL");
    return;
  }

  const normalized = path.normalize(cleanPath).replace(/^(\.\.(\/|\\|$))+/, "");
  let target = path.join(cfg.uiDistDir, normalized);
  if (!target.startsWith(cfg.uiDistDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    target = path.join(cfg.uiDistDir, "index.html");
  }

  const ext = path.extname(target).toLowerCase();
  const contentType = MIME_TYPES[ext] || "application/octet-stream";
  const hdrs: http.OutgoingHttpHeaders = {
    "content-type": contentType,
    "cache-control": ext === ".html" ? "no-cache" : "public, max-age=31536000, immutable",
  };
  if (ext === ".html" && setCookieHeader) {
    hdrs["set-cookie"] = setCookieHeader;
  }
  res.writeHead(200, hdrs);
  fs.createReadStream(target).pipe(res);
}

function stripTokenQuery(url: URL): string {
  if (!url.searchParams.has("token")) return url.search;
  const copy = new URLSearchParams(url.searchParams);
  copy.delete("token");
  const s = copy.toString();
  return s ? `?${s}` : "";
}

/** Reads per-chat trust modes from session-prefs.json (re-read only when the file changes). */
function createSessionTrustLookup(cfg: StudioConfig): (sessionId: string) => TrustModeValue | undefined {
  const prefsPath = path.join(cfg.stateDir || path.join(cfg.rootDir, "state"), "session-prefs.json");
  let cachedMtime = -1;
  let cache: Record<string, { trustMode?: unknown }> = {};
  return (sessionId: string) => {
    try {
      const mtime = fs.statSync(prefsPath).mtimeMs;
      if (mtime !== cachedMtime) {
        const store = readJsonSafe<{ sessions?: Record<string, { trustMode?: unknown }> }>(prefsPath, {
          sessions: {},
        });
        cache = store.sessions && typeof store.sessions === "object" ? store.sessions : {};
        cachedMtime = mtime;
      }
    } catch {
      return undefined;
    }
    return normalizeTrustMode(cache[sessionId]?.trustMode);
  };
}

/** MCP display names only from the already-generated runtime config (never values). */
function readConfiguredMcpNames(cfg: StudioConfig): string[] {
  const raw = readJsonSafe<{ mcp?: Record<string, unknown> }>(cfg.opencodeConfigPath, {});
  return raw.mcp && typeof raw.mcp === "object" && !Array.isArray(raw.mcp)
    ? Object.keys(raw.mcp)
    : [];
}

export interface StudioRuntimeDeps {
  activity?: EngineActivityTracker;
  reload?: EngineReloadScheduler;
  log?: (line: string) => void;
}

export function createStudioRequestHandler(
  cfg: StudioConfig,
  engine: EngineManager,
  runtime?: StudioRuntimeDeps
) {
  const runtimeLog =
    runtime?.log ?? ((line: string) => console.log(`[Studio] ${line}`));
  const activity =
    runtime?.activity ??
    new EngineActivityTracker({ engineUrl: engine.engineUrl, log: runtimeLog });
  const reload =
    runtime?.reload ??
    new EngineReloadScheduler({
      engineUrl: engine.engineUrl,
      isBusy: () => activity.isBusy(),
      getLastEventAt: () => activity.getLastEventAt(),
      log: runtimeLog,
    });

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const clientIp = req.socket.remoteAddress;
    if (!isAllowedClientIp(clientIp)) {
      sendJson(res, 403, { error: "Access restricted to localhost and Tailscale network" });
      return;
    }

    const origin = req.headers.origin;
    if (origin) {
      if (!isAllowedOrigin(origin)) {
        sendJson(res, 403, { error: "Origin not allowed" });
        return;
      }
      res.setHeader("access-control-allow-origin", origin);
      res.setHeader("access-control-allow-credentials", "true");
      res.setHeader("vary", "Origin");
      res.setHeader("access-control-allow-methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
      res.setHeader("access-control-allow-headers", "Content-Type,Authorization,Accept");
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    const pathname = url.pathname;

    if (pathname.startsWith(commandPrefix + "/")) {
      if (!["127.0.0.1", "::1"].includes((clientIp || "").replace(/^::ffff:/, ""))) {
        sendJson(res, 403, { error: "Command Code proxy is loopback-only" });
        return;
      }
      await proxyCommandCode(req, res, pathname.slice(commandPrefix.length));
      return;
    }

    // Localhost-only LM Studio Jinja compatibility proxy for local OpenCode engine
    // (merges multiple system messages into index 0 so Qwen3/3.8/Gemma never throw 500)
    if (pathname.startsWith("/api/lms-compat/v1")) {
      const normalizedIp = (clientIp || "").replace(/^::ffff:/, "");
      if (normalizedIp !== "127.0.0.1" && normalizedIp !== "::1") {
        sendJson(res, 403, { error: "LM Studio compat proxy is loopback-only" });
        return;
      }
      const subPath = pathname.slice("/api/lms-compat/v1".length) || "/";
      await proxyLmStudioCompat(req, res, subPath + url.search);
      return;
    }

    // Local OpenCode Go key-pool proxy (loopback only, before Studio auth).
    // The engine sends its provider key here; the proxy replaces it with the
    // first healthy pooled subscription and fails over on quota errors.
    if (pathname.startsWith("/api/opencode-go/")) {
      const normalizedIp = (clientIp || "").replace(/^::ffff:/, "");
      if (normalizedIp !== "127.0.0.1" && normalizedIp !== "::1") {
        sendJson(res, 403, { error: "OpenCode Go pool proxy is loopback-only" });
        return;
      }
      await proxyOpenCodeGo(
        req,
        res,
        pathname.slice("/api/opencode-go".length) + url.search
      );
      return;
    }

    const isAuthed = isAuthorizedRequest(req, url, cfg.authToken);

    // Lightweight unauthenticated health probe (no paths, no PIDs, no logs) for launcher/desktop splash
    if (pathname === "/api/studio/health" && req.method === "GET" && !isAuthed) {
      const engState = await engine.getState();
      sendJson(res, 200, {
        ok: true,
        studioVersion: STUDIO_VERSION,
        portable: Boolean(cfg.portable),
        machineName: cfg.machineName,
        platform: process.platform,
        engine: {
          running: engState.running,
          healthy: engState.healthy,
          version: engState.version,
        },
      });
      return;
    }

    // Require valid Bearer token or signed HttpOnly session cookie on ALL /api/* routes (including proxy & SSE)
    if (pathname.startsWith("/api/") && !isAuthed) {
      sendJson(res, 401, {
        error: "Unauthorized: valid session cookie or Bearer token required",
      });
      return;
    }

    // 0. Bidirectional Peer Federation Proxy: /api/peer/* -> peer machine (:4097)/api/*
    if (pathname.startsWith("/api/peer/")) {
      if (!cfg.peerUrl) {
        sendJson(res, 503, { error: "Peer machine is not configured" });
        return;
      }
      try {
        const peerParsed = new URL(cfg.peerUrl);
        const targetPath = "/api/" + pathname.slice("/api/peer/".length) + stripTokenQuery(url);
        proxyToOpenCode(
          req,
          res,
          peerParsed.hostname,
          Number.parseInt(peerParsed.port || "4097", 10),
          targetPath,
          cfg.peerAuthToken ? { authorization: `Bearer ${cfg.peerAuthToken}` } : undefined
        );
      } catch (err) {
        sendJson(res, 502, {
          error: err instanceof Error ? err.message : "Invalid peer URL",
        });
      }
      return;
    }

    // 1. OpenCode transparent HTTP + SSE proxy: /api/oc/* -> http://127.0.0.1:4096/*
    if (pathname === "/api/oc" || pathname.startsWith("/api/oc/")) {
      const directoryParam = url.searchParams.get("directory");
      if (directoryParam) activity.registerDirectory(directoryParam);
      const stripped = pathname.slice("/api/oc".length) || "/";
      proxyToOpenCode(req, res, cfg.engineHost, cfg.enginePort, stripped + stripTokenQuery(url));
      return;
    }

    // 2. Studio native API: /api/studio/*
    if (pathname.startsWith("/api/studio/")) {
      try {
        if (pathname === "/api/studio/health" && req.method === "GET") {
          const engState = await engine.getState();
          sendJson(res, 200, {
            ok: true,
            studioVersion: STUDIO_VERSION,
            portable: Boolean(cfg.portable),
            machineName: cfg.machineName,
            platform: process.platform,
            port: cfg.studioPort,
            tailscaleIp: cfg.tailscaleHost,
            tailscaleUrl: cfg.tailscaleHost ? `http://${cfg.tailscaleHost}:${cfg.studioPort}` : null,
            peer: cfg.peerUrl ? { name: cfg.peerName, url: cfg.peerUrl } : null,
            projectsRoot: cfg.projectsRoot,
            skillsDir: cfg.skillsDir,
            engine: engState,
          });
          return;
        }

        if (pathname === "/api/studio/peer/status" && req.method === "GET") {
          if (!cfg.peerUrl) {
            sendJson(res, 200, { configured: false, online: false, name: cfg.peerName, url: null });
            return;
          }
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 2000);
          try {
            const pRes = await fetch(`${cfg.peerUrl.replace(/\/+$/, "")}/api/studio/health`, {
              headers: cfg.peerAuthToken ? { authorization: `Bearer ${cfg.peerAuthToken}` } : undefined,
              signal: ctrl.signal,
            });
            if (!pRes.ok) {
              sendJson(res, 200, { configured: true, online: false, name: cfg.peerName, url: cfg.peerUrl });
              return;
            }
            const pHealth = (await pRes.json()) as Record<string, unknown>;
            sendJson(res, 200, {
              configured: true,
              online: Boolean(pHealth.ok),
              name: (pHealth.machineName as string) || cfg.peerName,
              platform: (pHealth.platform as string) || null,
              url: cfg.peerUrl,
              projectsRoot: (pHealth.projectsRoot as string) || "",
              engine: pHealth.engine || null,
            });
          } catch {
            sendJson(res, 200, { configured: true, online: false, name: cfg.peerName, url: cfg.peerUrl });
          } finally {
            clearTimeout(timer);
          }
          return;
        }

        if (req.method === "POST" && pathname === "/api/studio/commandcode/login") {
          await loginCommandCode(engine.engineUrl);
          reload.request("commandcode-login");
          sendJson(res, 200, { ok: true });
          return;
        }

        if (req.method === "POST" && pathname === "/api/studio/commandcode/sync") {
          const count = await configureCommandCode(cfg, true);
          reload.request("commandcode-models");
          sendJson(res, 200, { count });
          return;
        }

        if (pathname === "/api/studio/engine/restart" && req.method === "POST") {
          await engine.restart();
          sendJson(res, 200, { ok: true, engine: await engine.getState() });
          return;
        }

        // Idle-safe config reload: never disposes the engine while a turn/subagent is running.
        if (pathname === "/api/studio/engine/reload" && req.method === "GET") {
          sendJson(res, 200, {
            ok: true,
            activity: activity.getSnapshot(),
            reload: reload.getState(),
          });
          return;
        }

        if (pathname === "/api/studio/engine/reload" && req.method === "POST") {
          const body = await readJsonBody<{ force?: boolean; reason?: string }>(req).catch(
            () => ({}) as { force?: boolean; reason?: string }
          );
          const reason =
            typeof body.reason === "string" && body.reason.trim()
              ? body.reason.trim().slice(0, 120)
              : "manual";
          if (body.force) {
            const ok = await reload.force(`${reason} (force)`);
            sendJson(res, 200, {
              ok,
              queued: false,
              activity: activity.getSnapshot(),
              reload: reload.getState(),
            });
            return;
          }
          reload.request(reason);
          sendJson(res, 200, {
            ok: true,
            queued: true,
            activity: activity.getSnapshot(),
            reload: reload.getState(),
          });
          return;
        }

        // === OpenCode Go key pool (multi-subscription failover) ===
        if (pathname === "/api/studio/opencode-go/pool" && req.method === "GET") {
          sendJson(res, 200, {
            ok: true,
            pool: getGoPoolStatus(),
            reload: reload.getState(),
          });
          return;
        }

        if (pathname === "/api/studio/opencode-go/pool/refresh" && req.method === "POST") {
          await refreshGoPoolQuotas(true);
          sendJson(res, 200, {
            ok: true,
            pool: getGoPoolStatus(),
            reload: reload.getState(),
          });
          return;
        }

        if (
          pathname === "/api/studio/opencode-go/pool/clear-cooldowns" &&
          req.method === "POST"
        ) {
          clearGoPoolCooldowns();
          sendJson(res, 200, {
            ok: true,
            pool: getGoPoolStatus(),
            reload: reload.getState(),
          });
          return;
        }

        if (pathname === "/api/studio/opencode-go/pool/keys" && req.method === "POST") {
          const body = await readJsonBody<{ label?: string; key?: string }>(req);
          try {
            const before = getGoPoolStatus().keys.length;
            const pool = addGoPoolKey(String(body.label || ""), String(body.key || ""));
            if (before === 0) {
              const first = pool.keys[0];
              if (first) {
                await fetch(`${engine.engineUrl}/auth/opencode-go`, {
                  method: "PUT",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ type: "api", key: first.key }),
                }).catch(() => {});
                reload.request("opencode-go-auth");
              }
            }
            const poolActive = pool.enabled && pool.keys.length > 0;
            const pluginChanged = syncGoPoolPluginRegistration(cfg, poolActive);
            if (pluginChanged || (pool.keys.length >= 2 && pool.enabled)) {
              reload.request("opencode-go-pool-enabled");
            }
            sendJson(res, 200, {
              ok: true,
              pool: getGoPoolStatus(),
              reload: reload.getState(),
            });
          } catch (err) {
            sendJson(res, 400, {
              error: err instanceof Error ? err.message : "Failed to add OpenCode Go key",
            });
          }
          return;
        }

        if (
          pathname.startsWith("/api/studio/opencode-go/pool/keys/") &&
          pathname.endsWith("/prefer") &&
          req.method === "POST"
        ) {
          const prefix = "/api/studio/opencode-go/pool/keys/";
          const id = decodeURIComponent(pathname.slice(prefix.length, -"/prefer".length));
          try {
            preferGoPoolKey(id);
            sendJson(res, 200, {
              ok: true,
              pool: getGoPoolStatus(),
              reload: reload.getState(),
            });
          } catch (err) {
            sendJson(res, 400, {
              error: err instanceof Error ? err.message : "Failed to reorder OpenCode Go keys",
            });
          }
          return;
        }

        if (
          pathname.startsWith("/api/studio/opencode-go/pool/keys/") &&
          req.method === "DELETE"
        ) {
          const prefix = "/api/studio/opencode-go/pool/keys/";
          const id = decodeURIComponent(pathname.slice(prefix.length));
          try {
            const wasEnabled = getGoPoolStatus().enabled;
            const pool = removeGoPoolKey(id);
            const pluginChanged = syncGoPoolPluginRegistration(
              cfg,
              pool.enabled && pool.keys.length > 0
            );
            if (pluginChanged || (wasEnabled && !pool.enabled)) {
              reload.request("opencode-go-pool-disabled");
            }
            sendJson(res, 200, {
              ok: true,
              pool: getGoPoolStatus(),
              reload: reload.getState(),
            });
          } catch (err) {
            sendJson(res, 400, {
              error: err instanceof Error ? err.message : "Failed to remove OpenCode Go key",
            });
          }
          return;
        }

        if (pathname === "/api/studio/opencode-go/pool/enabled" && req.method === "PUT") {
          const body = await readJsonBody<{ enabled?: boolean }>(req);
          try {
            const pool = setGoPoolEnabled(body.enabled === true);
            syncGoPoolPluginRegistration(cfg, pool.enabled && pool.keys.length > 0);
            reload.request(
              pool.enabled ? "opencode-go-pool-enabled" : "opencode-go-pool-disabled"
            );
            sendJson(res, 200, {
              ok: true,
              pool: getGoPoolStatus(),
              reload: reload.getState(),
            });
          } catch (err) {
            sendJson(res, 400, {
              error: err instanceof Error ? err.message : "Failed to toggle OpenCode Go pool",
            });
          }
          return;
        }

        if (pathname === "/api/studio/projects" && req.method === "GET") {
          const projects = await listWorkspaceProjects(cfg);
          sendJson(res, 200, { root: cfg.projectsRoot, projects });
          return;
        }

        if (pathname === "/api/studio/projects/create" && req.method === "POST") {
          const body = await readJsonBody<{
            name?: string;
            directory?: string;
            createSubfolder?: boolean;
            subfolderName?: string;
            initGit?: boolean;
          }>(req);
          const created = await createWorkspaceProject(cfg, {
            name: typeof body.name === "string" ? body.name : "",
            ...(typeof body.directory === "string" ? { directory: body.directory } : {}),
            ...(typeof body.createSubfolder === "boolean"
              ? { createSubfolder: body.createSubfolder }
              : {}),
            ...(typeof body.subfolderName === "string"
              ? { subfolderName: body.subfolderName }
              : {}),
            ...(typeof body.initGit === "boolean" ? { initGit: body.initGit } : {}),
          });
          if (!created.ok) {
            sendJson(res, 400, { error: created.error });
            return;
          }
          sendJson(res, 200, created);
          return;
        }

        if (pathname === "/api/studio/projects/root" && req.method === "POST") {
          const body = await readJsonBody<{ path?: unknown }>(req);
          const rawDir = typeof body.path === "string" ? body.path.trim() : "";
          if (!rawDir) {
            sendJson(res, 400, { error: "Directory path is required" });
            return;
          }
          const resolved = path.resolve(rawDir);
          if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
            sendJson(res, 400, { error: "Selected path is not an existing directory" });
            return;
          }
          cfg.projectsRoot = resolved;
          persistWorkspaceSettings(cfg);
          const projects = await listWorkspaceProjects(cfg);
          sendJson(res, 200, { ok: true, root: resolved, projects });
          return;
        }

        if (pathname === "/api/studio/auto-review" && req.method === "POST") {
          const body = await readJsonBody<Partial<AutoReviewRequest>>(req);
          const permission = typeof body.permission === "string" ? body.permission.trim() : "";
          const patterns = Array.isArray(body.patterns)
            ? body.patterns.filter((p): p is string => typeof p === "string")
            : [];
          if (!permission) {
            sendJson(res, 400, { error: "permission is required" });
            return;
          }
          const verdict = await runSubagentAutoReview(cfg, {
            permission,
            patterns,
            metadata:
              body.metadata && typeof body.metadata === "object" && !Array.isArray(body.metadata)
                ? (body.metadata as Record<string, unknown>)
                : undefined,
            directory: typeof body.directory === "string" ? body.directory : undefined,
            sessionID: typeof body.sessionID === "string" ? body.sessionID : undefined,
            userGoal: typeof body.userGoal === "string" ? body.userGoal : undefined,
            model:
              body.model &&
              typeof body.model.providerID === "string" &&
              typeof body.model.modelID === "string"
                ? { providerID: body.model.providerID, modelID: body.model.modelID }
                : undefined,
          });
          sendJson(res, 200, verdict);
          return;
        }

        if (pathname === "/api/studio/auto-review/config" && req.method === "GET") {
          sendJson(res, 200, {
            model: cfg.autoReviewModel || null,
            rejectMode: cfg.autoReviewRejectMode || "auto-reject",
          });
          return;
        }

        if (pathname === "/api/studio/auto-review/config" && req.method === "PUT") {
          const body = await readJsonBody<{
            model?: { providerID?: string; modelID?: string } | null;
            rejectMode?: "auto-reject" | "escalate";
          }>(req);
          if ("model" in body) {
            const next =
              body.model &&
              typeof body.model.providerID === "string" &&
              typeof body.model.modelID === "string"
                ? { providerID: body.model.providerID, modelID: body.model.modelID }
                : null;
            setAutoReviewModel(cfg, next);
          }
          if (body.rejectMode === "auto-reject" || body.rejectMode === "escalate") {
            setAutoReviewRejectMode(cfg, body.rejectMode);
          }
          sendJson(res, 200, {
            ok: true,
            model: cfg.autoReviewModel || null,
            rejectMode: cfg.autoReviewRejectMode || "auto-reject",
          });
          return;
        }

        if (pathname === "/api/studio/auto-review/log" && req.method === "GET") {
          sendJson(res, 200, { entries: getAutoReviewLog() });
          return;
        }

        if (pathname === "/api/studio/auto-review/log" && req.method === "DELETE") {
          clearAutoReviewLog();
          sendJson(res, 200, { ok: true });
          return;
        }

        // === Local Voice Transcription (Apple Silicon whisper.cpp) ===
        if (pathname === "/api/studio/voice/status" && req.method === "GET") {
          sendJson(res, 200, detectVoiceStatus());
          return;
        }

        if (pathname === "/api/studio/voice/transcribe" && req.method === "POST") {
          const body = await readJsonBody<{
            audioBase64?: string;
            mimeType?: string;
            language?: string;
          }>(req, 22 * 1024 * 1024);
          const b64 = typeof body.audioBase64 === "string" ? body.audioBase64.trim() : "";
          if (!b64) {
            sendJson(res, 400, { ok: false, error: "audioBase64 is required" });
            return;
          }
          const cleanB64 = b64.includes(",") ? b64.slice(b64.indexOf(",") + 1) : b64;
          const buf = Buffer.from(cleanB64, "base64");
          const result = await transcribeAudioBuffer(buf, {
            mimeType: typeof body.mimeType === "string" ? body.mimeType : undefined,
            language: typeof body.language === "string" ? body.language : undefined,
          });
          sendJson(res, result.ok ? 200 : 400, result);
          return;
        }

        // === Memory Explorer (strictly via the configured memory MCP — never direct SQLite writes) ===
        if (pathname === "/api/studio/memory/health" && req.method === "GET") {
          const health = await getMemoryHealth(cfg);
          sendJson(res, 200, health);
          return;
        }

        if (pathname === "/api/studio/memory/list" && req.method === "GET") {
          const page = Number.parseInt(url.searchParams.get("page") || "1", 10);
          const pageSize = Number.parseInt(url.searchParams.get("pageSize") || "30", 10);
          const tag = url.searchParams.get("tag") || undefined;
          const data = await listMemories(cfg, { page, pageSize, tag });
          sendJson(res, 200, data);
          return;
        }

        if (pathname === "/api/studio/memory/search" && req.method === "GET") {
          const query = url.searchParams.get("q") || "";
          const tag = url.searchParams.get("tag") || undefined;
          const rawMode = url.searchParams.get("mode");
          const mode =
            rawMode === "exact" || rawMode === "hybrid" || rawMode === "semantic"
              ? rawMode
              : "semantic";
          const limit = Number.parseInt(url.searchParams.get("limit") || "20", 10);
          const data = await searchMemories(cfg, { query, tag, mode, limit });
          sendJson(res, 200, data);
          return;
        }

        if (pathname === "/api/studio/memory/store" && req.method === "POST") {
          const body = await readJsonBody<{
            content?: string;
            tags?: string[];
            type?: string;
          }>(req);
          const saved = await storeMemory(cfg, {
            content: typeof body.content === "string" ? body.content : "",
            tags: Array.isArray(body.tags) ? body.tags : [],
            type: typeof body.type === "string" ? body.type : undefined,
          });
          sendJson(res, 200, saved);
          return;
        }

        if (pathname === "/api/studio/memory/delete" && req.method === "POST") {
          const body = await readJsonBody<{ contentHash?: string }>(req);
          const deleted = await deleteMemory(
            cfg,
            typeof body.contentHash === "string" ? body.contentHash : ""
          );
          sendJson(res, 200, deleted);
          return;
        }

        // === Built-in Interactive PTY Terminal ===
        if (pathname === "/api/studio/terminal/recent" && req.method === "GET") {
          const lines = Number(url.searchParams.get("lines")) || 60;
          const termId = url.searchParams.get("id") || undefined;
          sendJson(res, 200, sharedTerminalManager.getRecentOutput(lines, termId));
          return;
        }

        if (pathname === "/api/studio/terminal/create" && req.method === "POST") {
          const body = await readJsonBody<{ cwd?: string; cols?: number; rows?: number }>(req);
          const created = sharedTerminalManager.create(cfg, {
            cwd: typeof body.cwd === "string" ? body.cwd : undefined,
            cols: typeof body.cols === "number" ? body.cols : undefined,
            rows: typeof body.rows === "number" ? body.rows : undefined,
          });
          if (!created.ok) {
            sendJson(res, 400, { error: created.error });
            return;
          }
          sendJson(res, 200, created);
          return;
        }

        const termStreamMatch = pathname.match(/^\/api\/studio\/terminal\/([^/]+)\/stream$/);
        if (termStreamMatch && req.method === "GET") {
          const termId = decodeURIComponent(termStreamMatch[1]);
          if (!sharedTerminalManager.attachStream(termId, res)) {
            sendJson(res, 404, { error: "Terminal session not found" });
          }
          return;
        }

        const termInputMatch = pathname.match(/^\/api\/studio\/terminal\/([^/]+)\/input$/);
        if (termInputMatch && req.method === "POST") {
          const termId = decodeURIComponent(termInputMatch[1]);
          const body = await readJsonBody<{ data?: string }>(req);
          const ok = sharedTerminalManager.writeInput(
            termId,
            typeof body.data === "string" ? body.data : ""
          );
          sendJson(res, ok ? 200 : 404, { ok });
          return;
        }

        const termResizeMatch = pathname.match(/^\/api\/studio\/terminal\/([^/]+)\/resize$/);
        if (termResizeMatch && req.method === "POST") {
          const termId = decodeURIComponent(termResizeMatch[1]);
          const body = await readJsonBody<{ cols?: number; rows?: number }>(req);
          const ok = sharedTerminalManager.resize(
            termId,
            Number(body.cols) || 100,
            Number(body.rows) || 26
          );
          sendJson(res, ok ? 200 : 404, { ok });
          return;
        }

        const termDeleteMatch = pathname.match(/^\/api\/studio\/terminal\/([^/]+)$/);
        if (termDeleteMatch && req.method === "DELETE") {
          const termId = decodeURIComponent(termDeleteMatch[1]);
          const ok = sharedTerminalManager.dispose(termId);
          sendJson(res, ok ? 200 : 404, { ok });
          return;
        }

        if (pathname === "/api/studio/telemetry" && req.method === "GET") {
          const force = url.searchParams.get("force") === "1";
          const data = await collectTelemetry(cfg, force);
          sendJson(res, 200, data);
          return;
        }

        if (pathname === "/api/studio/quotas" && req.method === "GET") {
          const force = url.searchParams.get("force") === "1";
          const poolStatus = getGoPoolStatus();
          const activeGoKey = poolStatus.enabled ? pickGoPoolKey() : null;
          const data = await collectQuotas(cfg, force, {
            opencodeGo: activeGoKey
              ? {
                  id: activeGoKey.id,
                  label: activeGoKey.label,
                  maskedKey: maskGoKey(activeGoKey.key),
                  key: activeGoKey.key,
                }
              : null,
          });
          sendJson(res, 200, data);
          return;
        }

        if (pathname === "/api/studio/skills" && req.method === "GET") {
          const skills = listLocalSkills(cfg.skillsDir);
          sendJson(res, 200, { dir: cfg.skillsDir, count: skills.length, skills });
          return;
        }

        if (pathname === "/api/studio/files/tree" && req.method === "GET") {
          const dir = url.searchParams.get("directory") || cfg.projectsRoot;
          const depth = Math.min(5, Math.max(1, Number.parseInt(url.searchParams.get("depth") || "3", 10)));
          const result = listProjectFilesTree(cfg, dir, depth);
          if (!result.ok) {
            sendJson(res, 403, { error: result.error });
            return;
          }
          sendJson(res, 200, result);
          return;
        }

        if (pathname === "/api/studio/files/read" && req.method === "GET") {
          const filePath = url.searchParams.get("path") || "";
          const result = readSafeTextFile(cfg, filePath);
          if (!result.ok) {
            sendJson(res, result.error.includes("forbidden") || result.error.includes("outside") ? 403 : 400, {
              error: result.error,
            });
            return;
          }
          sendJson(res, 200, result);
          return;
        }

        if (pathname === "/api/studio/git/diff" && req.method === "GET") {
          const dir = url.searchParams.get("directory") || "";
          const file = url.searchParams.get("file") || undefined;
          const result = await getProjectGitDiff(cfg, dir, file);
          if (!result.ok) {
            sendJson(res, 403, { error: result.error });
            return;
          }
          sendJson(res, 200, result.data);
          return;
        }

        if (pathname === "/api/studio/favorites" && req.method === "GET") {
          const effectiveStateDir = cfg.stateDir || path.join(cfg.rootDir, "state");
          const favPath = path.join(effectiveStateDir, "favorites.json");
          const data = readJsonSafe<{ models: string[] }>(favPath, { models: [] });
          sendJson(res, 200, { models: Array.isArray(data.models) ? data.models : [] });
          return;
        }

        if (pathname === "/api/studio/favorites" && req.method === "PUT") {
          const body = await readJsonBody<{ models?: unknown }>(req);
          const models = Array.isArray(body.models)
            ? Array.from(
                new Set(
                  body.models
                    .filter((x): x is string => typeof x === "string" && x.includes("/"))
                    .slice(0, 100)
                )
              )
            : [];
          const effectiveStateDir = cfg.stateDir || path.join(cfg.rootDir, "state");
          const favPath = path.join(effectiveStateDir, "favorites.json");
          writeJsonAtomic(favPath, { models });

          // Mirror favorites seamlessly to the peer machine (avoiding infinite loops via noMirror=1)
          if (cfg.peerUrl && url.searchParams.get("noMirror") !== "1") {
            fetch(`${cfg.peerUrl.replace(/\/+$/, "")}/api/studio/favorites?noMirror=1`, {
              method: "PUT",
              headers: {
                "content-type": "application/json",
                ...(cfg.peerAuthToken ? { authorization: `Bearer ${cfg.peerAuthToken}` } : {}),
              },
              body: JSON.stringify({ models }),
            }).catch(() => {});
          }
          sendJson(res, 200, { ok: true, models });
          return;
        }

        if (pathname === "/api/studio/tools-catalog" && req.method === "GET") {
          const directory = (url.searchParams.get("directory") || "").trim();
          const catalog = await buildToolsCatalog(directory || null, {
            engineUrl: engine.engineUrl,
            configuredNames: readConfiguredMcpNames(cfg),
          });
          sendJson(res, 200, catalog);
          return;
        }

        if (pathname === "/api/studio/tools-reset-safety" && req.method === "GET") {
          const directory = (url.searchParams.get("directory") || "").trim();
          // Read-only probe of the project's effective fallback config. Only the
          // boolean is returned; raw config/auth errors are never exposed.
          const safe = await checkToolsResetSafety(directory || null, {
            engineUrl: engine.engineUrl,
          });
          sendJson(res, 200, { safe });
          return;
        }

        if (pathname === "/api/studio/session-prefs" && req.method === "GET") {
          const sid = (url.searchParams.get("sessionId") || "").trim();
          if (!sid) {
            sendJson(res, 400, { error: "sessionId is required" });
            return;
          }
          const effectiveStateDir = cfg.stateDir || path.join(cfg.rootDir, "state");
          const prefsPath = path.join(effectiveStateDir, "session-prefs.json");
          const store = readJsonSafe<{ sessions?: Record<string, unknown> }>(prefsPath, {
            sessions: {},
          });
          const entry =
            store.sessions && typeof store.sessions === "object"
              ? (store.sessions[sid] ?? null)
              : null;
          sendJson(res, 200, { prefs: withSessionPrefsDefaults(entry) });
          return;
        }

        if (pathname === "/api/studio/session-prefs" && req.method === "PUT") {
          const body = await readJsonBody<Record<string, unknown>>(req);
          const sid = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
          if (!sid || sid.length > 160) {
            sendJson(res, 400, { error: "Valid sessionId is required" });
            return;
          }
          const invalid = validateSessionPrefsPatch(body);
          if (invalid) {
            sendJson(res, 400, { error: invalid });
            return;
          }
          const effectiveStateDir = cfg.stateDir || path.join(cfg.rootDir, "state");
          const prefsPath = path.join(effectiveStateDir, "session-prefs.json");
          const store = readJsonSafe<{ sessions?: Record<string, unknown> }>(prefsPath, {
            sessions: {},
          });
          const map =
            store.sessions && typeof store.sessions === "object" ? { ...store.sessions } : {};
          const next = mergeSessionPrefs(map[sid], body);
          map[sid] = next;
          // Bound store to the 300 most recently updated sessions
          const keys = Object.keys(map);
          if (keys.length > 300) {
            keys
              .sort(
                (a, b) =>
                  ((map[b] as { updatedAt?: number })?.updatedAt || 0) -
                  ((map[a] as { updatedAt?: number })?.updatedAt || 0)
              )
              .slice(300)
              .forEach((k) => {
                delete map[k];
              });
          }
          writeJsonAtomic(prefsPath, { sessions: map });
          sendJson(res, 200, { ok: true, prefs: next });
          return;
        }

        if (pathname === "/api/studio/subagents/config" && req.method === "GET") {
          sendJson(res, 200, getSubagentsConfig(cfg));
          return;
        }

        if (pathname === "/api/studio/subagents/config" && req.method === "PUT") {
          const body = await readJsonBody<UpdateSubagentsPayload>(req);
          const updated = updateSubagentsConfig(cfg, body);
          // Live-reload OpenCode engine config so new subagent models take effect
          // as soon as no turn/subagent is running (never kill live sessions).
          reload.request("subagents-config");
          sendJson(res, 200, { ok: true, ...updated });
          return;
        }

        if (pathname === "/api/studio/providers/custom" && req.method === "GET") {
          sendJson(res, 200, { providers: listCustomProviders(cfg) });
          return;
        }

        if (pathname === "/api/studio/providers/custom" && req.method === "POST") {
          const body = await readJsonBody<CustomProviderInput>(req);
          const created = upsertCustomProvider(cfg, body);
          // If an API key was provided, store it securely in OpenCode's auth store (never in repo JSON)
          if (body.apiKey && body.apiKey.trim()) {
            await fetch(`${engine.engineUrl}/auth/${encodeURIComponent(created.id)}`, {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ type: "api", key: body.apiKey.trim() }),
            }).catch(() => {});
          }
          // Ask OpenCode to dispose cached config so the new provider appears as soon as it is idle.
          reload.request("custom-provider");
          sendJson(res, 200, { ok: true, id: created.id });
          return;
        }

        if (pathname.startsWith("/api/studio/providers/custom/") && req.method === "DELETE") {
          const rawId = decodeURIComponent(pathname.slice("/api/studio/providers/custom/".length));
          const deleted = deleteCustomProvider(cfg, rawId);
          if (deleted) {
            reload.request("custom-provider-delete");
          }
          sendJson(res, deleted ? 200 : 404, { ok: deleted, id: rawId });
          return;
        }

        if (pathname === "/api/studio/open-external" && req.method === "POST") {
          const normalizedIp = (clientIp || "").replace(/^::ffff:/, "");
          if (normalizedIp !== "127.0.0.1" && normalizedIp !== "::1") {
            sendJson(res, 403, { error: "open-external is loopback-only" });
            return;
          }
          const body = await readJsonBody<{ url?: unknown }>(req);
          const rawUrl = typeof body.url === "string" ? body.url.trim() : "";
          let parsedUrl: URL;
          try {
            parsedUrl = new URL(rawUrl);
          } catch {
            sendJson(res, 400, { error: "Invalid URL" });
            return;
          }
          if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
            sendJson(res, 400, { error: "Only http(s) URLs are allowed" });
            return;
          }
          const safeUrl = parsedUrl.toString();
          let launched = false;
          if (process.platform === "win32") {
            const localAppData = process.env.LOCALAPPDATA || "";
            const candidates = [
              "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
              "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
              "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
              "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
              ...(localAppData
                ? [
                    path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
                    path.join(
                      localAppData,
                      "BraveSoftware",
                      "Brave-Browser",
                      "Application",
                      "brave.exe"
                    ),
                  ]
                : []),
              "C:\\Program Files\\Mozilla Firefox\\firefox.exe",
            ];
            for (const exe of candidates) {
              if (fs.existsSync(exe)) {
                try {
                  const child = spawn(exe, [safeUrl], {
                    detached: true,
                    stdio: "ignore",
                    windowsHide: true,
                  });
                  child.unref();
                  launched = true;
                  break;
                } catch {
                  // try next
                }
              }
            }
          } else if (process.platform === "darwin") {
            const child = spawn("/usr/bin/open", [safeUrl], { detached: true, stdio: "ignore" });
            child.unref();
            launched = true;
          }
          sendJson(res, launched ? 200 : 500, { ok: launched });
          return;
        }

        if (pathname === "/api/studio/providers/sync-local" && req.method === "POST") {
          const discovery = await syncLocalProvidersIntoConfig(cfg, { force: true });
          if (discovery.updatedConfig) {
            reload.request("local-provider-sync");
          }
          sendJson(res, 200, discovery);
          return;
        }

        // === Claude-Code-Grade Harness: Hooks, Permissions, Rules, Verify Gate, LSP ===
        if (pathname === "/api/studio/harness/hooks" && req.method === "GET") {
          const dir = url.searchParams.get("directory") || undefined;
          const data = getHooksConfig(cfg, dir);
          const log = getHookExecutionLog(cfg, 40);
          sendJson(res, 200, { ...data, log });
          return;
        }

        if (pathname === "/api/studio/harness/hooks" && req.method === "PUT") {
          const body = await readJsonBody<{ directory?: string; config?: unknown; scope?: "global" | "project" }>(req);
          const targetDir = body.scope === "project" ? body.directory : undefined;
          const saved = saveHooksConfig(cfg, body.config, targetDir);
          sendJson(res, 200, { ok: true, config: saved, scope: targetDir ? "project" : "global" });
          return;
        }

        if (pathname === "/api/studio/harness/hooks/log" && req.method === "DELETE") {
          clearHookExecutionLog(cfg);
          sendJson(res, 200, { ok: true });
          return;
        }

        if (pathname === "/api/studio/harness/verify" && req.method === "POST") {
          const body = await readJsonBody<{ directory?: string }>(req);
          const dir = (body.directory || "").trim();
          if (!dir) {
            sendJson(res, 400, { error: "directory is required" });
            return;
          }
          const report = await runProjectVerificationGate(cfg, dir);
          sendJson(res, 200, report);
          return;
        }

        if (pathname === "/api/studio/harness/permissions" && req.method === "GET") {
          const dir = (url.searchParams.get("directory") || "").trim();
          if (!dir) {
            sendJson(res, 200, { rules: [] });
            return;
          }
          sendJson(res, 200, { rules: getProjectPermissionRules(cfg, dir) });
          return;
        }

        if (pathname === "/api/studio/harness/permissions" && req.method === "POST") {
          const body = await readJsonBody<{
            directory?: string;
            permission?: string;
            pattern?: string;
            action?: PermissionAction;
            note?: string;
          }>(req);
          const dir = (body.directory || "").trim();
          if (!dir) {
            sendJson(res, 400, { error: "directory is required" });
            return;
          }
          const rules = addProjectPermissionRule(cfg, dir, {
            permission: String(body.permission || ""),
            pattern: String(body.pattern || ""),
            action: (body.action || "allow") as PermissionAction,
            note: typeof body.note === "string" ? body.note : undefined,
          });
          sendJson(res, 200, { ok: true, rules });
          return;
        }

        if (pathname === "/api/studio/harness/permissions" && req.method === "DELETE") {
          const dir = (url.searchParams.get("directory") || "").trim();
          const ruleId = (url.searchParams.get("id") || "").trim();
          if (!dir || !ruleId) {
            sendJson(res, 400, { error: "directory and id are required" });
            return;
          }
          const rules = deleteProjectPermissionRule(cfg, dir, ruleId);
          sendJson(res, 200, { ok: true, rules });
          return;
        }

        if (pathname === "/api/studio/harness/rules" && req.method === "GET") {
          const dir = (url.searchParams.get("directory") || "").trim();
          if (!dir) {
            sendJson(res, 200, { rules: [] });
            return;
          }
          sendJson(res, 200, { rules: listProjectRules(cfg, dir) });
          return;
        }

        if (pathname === "/api/studio/harness/rules" && req.method === "POST") {
          const body = await readJsonBody<{
            directory?: string;
            filename?: string;
            title?: string;
            paths?: string[];
            body?: string;
          }>(req);
          const dir = (body.directory || "").trim();
          if (!dir) {
            sendJson(res, 400, { error: "directory is required" });
            return;
          }
          const saved = saveProjectRule(cfg, dir, {
            filename: typeof body.filename === "string" ? body.filename : undefined,
            title: String(body.title || ""),
            paths: Array.isArray(body.paths) ? body.paths.map(String) : [],
            body: String(body.body || ""),
          });
          sendJson(res, 200, { ok: true, rule: saved, rules: listProjectRules(cfg, dir) });
          return;
        }

        if (pathname === "/api/studio/harness/rules" && req.method === "DELETE") {
          const dir = (url.searchParams.get("directory") || "").trim();
          const filename = (url.searchParams.get("filename") || "").trim();
          if (!dir || !filename) {
            sendJson(res, 400, { error: "directory and filename are required" });
            return;
          }
          const deleted = deleteProjectRule(cfg, dir, filename);
          sendJson(res, 200, { ok: deleted, rules: listProjectRules(cfg, dir) });
          return;
        }

        if (pathname === "/api/studio/lsp/status" && req.method === "GET") {
          const status = await getLspDiagnosticsStatus(cfg);
          sendJson(res, 200, status);
          return;
        }

        // === Isolated Git Worktrees ===
        if (pathname === "/api/studio/worktrees" && req.method === "GET") {
          const dir = (url.searchParams.get("directory") || "").trim();
          if (!dir) {
            sendJson(res, 200, { isGit: false, mainRoot: null, worktrees: [] });
            return;
          }
          const data = await listWorktrees(cfg, dir);
          sendJson(res, 200, data);
          return;
        }

        if (pathname === "/api/studio/worktrees/create" && req.method === "POST") {
          const body = await readJsonBody<{ directory?: string; name?: string; baseRef?: string }>(req);
          const dir = (body.directory || "").trim();
          if (!dir || !body.name?.trim()) {
            sendJson(res, 400, { error: "directory and name are required" });
            return;
          }
          const created = await createWorktree(cfg, dir, body.name, body.baseRef);
          sendJson(res, 200, { ok: true, ...created });
          return;
        }

        if (pathname === "/api/studio/worktrees/diff" && req.method === "GET") {
          const wtPath = (url.searchParams.get("path") || "").trim();
          if (!wtPath) {
            sendJson(res, 400, { error: "path is required" });
            return;
          }
          const diff = await getWorktreeDiff(cfg, wtPath);
          sendJson(res, 200, diff);
          return;
        }

        if (pathname === "/api/studio/worktrees/merge" && req.method === "POST") {
          const body = await readJsonBody<{ path?: string; removeAfter?: boolean }>(req);
          const wtPath = (body.path || "").trim();
          if (!wtPath) {
            sendJson(res, 400, { error: "path is required" });
            return;
          }
          const merged = await mergeWorktree(cfg, wtPath, { removeAfter: Boolean(body.removeAfter) });
          sendJson(res, 200, merged);
          return;
        }

        if (pathname === "/api/studio/worktrees/remove" && req.method === "POST") {
          const body = await readJsonBody<{ path?: string; force?: boolean; deleteBranch?: boolean }>(req);
          const wtPath = (body.path || "").trim();
          if (!wtPath) {
            sendJson(res, 400, { error: "path is required" });
            return;
          }
          const removed = await removeWorktree(cfg, wtPath, {
            force: Boolean(body.force),
            deleteBranch: body.deleteBranch !== false,
          });
          sendJson(res, 200, removed);
          return;
        }

        // === Background Tasks Manager ===
        if (pathname === "/api/studio/bg-tasks" && req.method === "GET") {
          sendJson(res, 200, { tasks: sharedBgTasks.list() });
          return;
        }

        if (pathname === "/api/studio/bg-tasks/start" && req.method === "POST") {
          const body = await readJsonBody<{ command?: string; cwd?: string; label?: string }>(req);
          const started = sharedBgTasks.start(cfg, {
            command: String(body.command || ""),
            cwd: typeof body.cwd === "string" ? body.cwd : undefined,
            label: typeof body.label === "string" ? body.label : undefined,
          });
          sendJson(res, 200, { ok: true, task: started });
          return;
        }

        const bgLogMatch = pathname.match(/^\/api\/studio\/bg-tasks\/([^/]+)\/log$/);
        if (bgLogMatch && req.method === "GET") {
          const taskId = decodeURIComponent(bgLogMatch[1]);
          const data = sharedBgTasks.getLog(taskId);
          if (!data) {
            sendJson(res, 404, { error: "Background task not found" });
            return;
          }
          sendJson(res, 200, data);
          return;
        }

        const bgKillMatch = pathname.match(/^\/api\/studio\/bg-tasks\/([^/]+)\/kill$/);
        if (bgKillMatch && req.method === "POST") {
          const taskId = decodeURIComponent(bgKillMatch[1]);
          const killed = sharedBgTasks.kill(taskId);
          if (!killed) {
            sendJson(res, 404, { error: "Background task not found" });
            return;
          }
          sendJson(res, 200, { ok: true, task: killed });
          return;
        }

        const bgDelMatch = pathname.match(/^\/api\/studio\/bg-tasks\/([^/]+)$/);
        if (bgDelMatch && req.method === "DELETE") {
          const taskId = decodeURIComponent(bgDelMatch[1]);
          const ok = sharedBgTasks.remove(taskId);
          sendJson(res, ok ? 200 : 404, { ok });
          return;
        }

        sendJson(res, 404, { error: `Unknown Studio API endpoint: ${pathname}` });
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : "Internal Studio server error",
        });
      }
      return;
    }

    // 3. Static SPA frontend (issues HttpOnly signed session cookie for authorized loopback/Tailscale clients)
    serveStaticUi(cfg, pathname, res, buildSetSessionCookieHeader(cfg.authToken));
  };
}

export interface TailscaleBindWatcher {
  checkNow: () => Promise<boolean>;
  stop: () => void;
  getBoundHost: () => string | null;
}

export function createTailscaleBindWatcher(
  cfg: StudioConfig,
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
  options?: {
    intervalMs?: number;
    detectIp?: () => string | null;
    port?: number;
    excludeHost?: string;
    onBound?: (host: string, server: http.Server) => void;
  }
): TailscaleBindWatcher {
  const intervalMs = options?.intervalMs ?? 5_000;
  const detectIp = options?.detectIp ?? (() => process.env.STUDIO_TAILSCALE_IP || detectTailscaleIpv4());
  const port = options?.port ?? cfg.studioPort;
  const excludeHost = options?.excludeHost ?? "127.0.0.1";

  let activeHost: string | null = null;
  let activeServer: http.Server | null = null;
  let checking = false;
  let stopped = false;

  const closeActive = () => {
    const srv = activeServer;
    activeServer = null;
    activeHost = null;
    if (srv) {
      try {
        srv.close();
      } catch {
        // ignore close errors on already-closed socket
      }
    }
  };

  const checkNow = async (): Promise<boolean> => {
    if (stopped || checking) return Boolean(activeServer);
    checking = true;
    try {
      const detected = detectIp();
      const target = detected && detected !== excludeHost ? detected : null;

      if (!target) {
        if (activeServer) {
          console.log(`[Studio] Tailscale IP ${activeHost} went offline; closing Tailscale listener`);
          closeActive();
        }
        cfg.tailscaleHost = null;
        return false;
      }

      if (activeServer && activeHost === target) {
        cfg.tailscaleHost = target;
        return true;
      }

      if (activeServer && activeHost !== target) {
        console.log(`[Studio] Tailscale IP changed (${activeHost} -> ${target}); rebinding`);
        closeActive();
      }

      const srv = http.createServer((req, res) => {
        void handler(req, res);
      });

      const bound = await new Promise<boolean>((resolve) => {
        const onListenError = (err: Error) => {
          console.error(`[Studio] Failed to bind http://${target}:${port}: ${err.message}`);
          try {
            srv.close();
          } catch {
            // ignore
          }
          resolve(false);
        };
        srv.once("error", onListenError);
        srv.listen(port, target, () => {
          srv.off("error", onListenError);
          console.log(`[Studio] Listening on http://${target}:${port}`);
          resolve(true);
        });
      });

      if (stopped) {
        try {
          srv.close();
        } catch {
          // ignore
        }
        return false;
      }

      if (!bound) {
        return false;
      }

      activeHost = target;
      activeServer = srv;
      cfg.tailscaleHost = target;
      srv.on("error", (err) => {
        console.error(`[Studio] Tailscale listener error on ${target}:${port}: ${err.message}`);
        if (activeServer === srv) {
          closeActive();
        }
      });
      srv.on("close", () => {
        if (activeServer === srv) {
          activeServer = null;
          activeHost = null;
        }
      });
      options?.onBound?.(target, srv);
      return true;
    } finally {
      checking = false;
    }
  };

  const timer = setInterval(() => {
    void checkNow();
  }, intervalMs);
  timer.unref();

  return {
    checkNow,
    stop: () => {
      stopped = true;
      clearInterval(timer);
      closeActive();
    },
    getBoundHost: () => activeHost,
  };
}

/**
 * Keeps `plugins/opencode-go-pool.js` registered in OpenCode's config ONLY when
 * the Go key pool is actually enabled with >= 1 key. Leaving a local plugin
 * registered on clean installs forces OpenCode to run `bun install` for
 * `@opencode-ai/plugin` on the first `/provider` call (40-90s stall on clean PCs).
 */
export function syncGoPoolPluginRegistration(
  cfg: Pick<StudioConfig, "rootDir" | "opencodeConfigPath">,
  active: boolean
): boolean {
  try {
    const loaded = readJsonStrict<Record<string, unknown>>(cfg.opencodeConfigPath);
    if (!loaded.ok) return false;
    const config = loaded.data;
    const current = Array.isArray(config.plugin)
      ? config.plugin.filter((entry): entry is string => typeof entry === "string")
      : [];
    const pluginPath = path.join(cfg.rootDir, "plugins", "opencode-go-pool.js");
    const pluginUrl = pathToFileURL(pluginPath).href;

    const withoutGoPool = current.filter((entry) => !entry.includes("opencode-go-pool"));
    const next =
      active && fs.existsSync(pluginPath) ? [...withoutGoPool, pluginUrl] : withoutGoPool;

    const unchanged =
      next.length === current.length && next.every((entry, idx) => entry === current[idx]);
    if (unchanged) return false;

    config.plugin = next;
    writeJsonAtomic(cfg.opencodeConfigPath, config);
    if (active) {
      console.log(`[Studio] Registered go-pool plugin: ${pluginUrl}`);
    } else {
      console.log("[Studio] Removed inactive go-pool plugin from OpenCode config");
    }
    return true;
  } catch {
    // non-fatal: the pool falls back to the direct provider until the config is writable
    return false;
  }
}

function createEngineEventLogger(cfg: StudioConfig): (line: string) => void {
  const logDir = path.join(cfg.rootDir, "logs");
  const logPath = path.join(logDir, "studio-engine-events.log");
  let lastSizeCheck = 0;
  return (line: string) => {
    console.log(`[Studio] ${line}`);
    try {
      fs.mkdirSync(logDir, { recursive: true });
      const now = Date.now();
      if (now - lastSizeCheck > 60_000) {
        lastSizeCheck = now;
        try {
          if (fs.statSync(logPath).size > 4 * 1024 * 1024) {
            fs.renameSync(logPath, `${logPath}.1`);
          }
        } catch {
          // log may not exist yet
        }
      }
      fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`, "utf8");
    } catch {
      // logging must never break the server
    }
  };
}

async function main(): Promise<void> {
  const cfg = loadStudioConfig();
  const engine = new EngineManager(cfg);

  // Sync local LM Studio models into config before engine boot
  await syncLocalProvidersIntoConfig(cfg, { force: true }).catch(() => {});
  configureGoPool(cfg.stateDir);
  ensureGoPoolSeeded();
  const initialPool = getGoPoolStatus();
  syncGoPoolPluginRegistration(cfg, initialPool.enabled && initialPool.keys.length > 0);
  await configureCommandCode(cfg).catch(() => {
    console.warn("[Studio] Command Code integration unavailable for this configuration");
  });
  await engine.start();

  const logLine = createEngineEventLogger(cfg);
  const trustApprover = new SessionTrustApprover({
    engineUrl: engine.engineUrl,
    getTrustMode: createSessionTrustLookup(cfg),
    log: logLine,
  });
  const activity = new EngineActivityTracker({
    engineUrl: engine.engineUrl,
    log: logLine,
    onEvent: (evt, dir) => trustApprover.handleEvent(evt, dir),
  });
  const reload = new EngineReloadScheduler({
    engineUrl: engine.engineUrl,
    isBusy: () => activity.isBusy(),
    getLastEventAt: () => activity.getLastEventAt(),
    getDirectories: () => activity.getSnapshot().directories,
    excludeDirectories: [cfg.projectsRoot],
    log: logLine,
  });
  activity.start();
  activity.registerDirectory(cfg.projectsRoot);

  const goPoolTimer = setInterval(() => {
    void refreshGoPoolQuotas().catch(() => {});
  }, 60_000);
  goPoolTimer.unref();
  void refreshGoPoolQuotas(true).catch(() => {});

  const handler = createStudioRequestHandler(cfg, engine, { activity, reload, log: logLine });
  const localServer = http.createServer((req, res) => {
    void handler(req, res);
  });

  await new Promise<void>((resolve, reject) => {
    localServer.once("error", reject);
    localServer.listen(cfg.studioPort, "127.0.0.1", () => {
      console.log(`[Studio] Listening on http://127.0.0.1:${cfg.studioPort}`);
      resolve();
    });
  }).catch((err) => {
    console.error(`[Studio] Failed to bind http://127.0.0.1:${cfg.studioPort}: ${err.message}`);
  });

  // Bind Tailscale immediately if available, and auto-bind dynamically if Tailscale starts later
  // (skipped in standalone Portable mode unless STUDIO_TAILSCALE_IP is explicitly configured)
  const tailscaleWatcher =
    !cfg.portable || Boolean(process.env.STUDIO_TAILSCALE_IP)
      ? createTailscaleBindWatcher(cfg, handler, { intervalMs: 5_000 })
      : null;
  if (tailscaleWatcher) {
    await tailscaleWatcher.checkNow();
    if (!tailscaleWatcher.getBoundHost()) {
      console.log(
        "[Studio] Tailscale IP not ready yet — watching every 5s to bind automatically"
      );
    }
  }

  // Watch LM Studio loaded models & context lengths every 15s and hot-reload OpenCode catalog when changed
  let syncingLms = false;
  const lmsWatcher = setInterval(() => {
    if (syncingLms) return;
    syncingLms = true;
    void syncLocalProvidersIntoConfig(cfg)
      .then((discovery) => {
        if (discovery.updatedConfig) {
          logLine(
            `LM Studio catalog changed (${discovery.lmstudio.models.join(", ") || "none"}) — reload queued (idle-safe)`
          );
          reload.request("lmstudio-catalog");
        }
      })
      .catch(() => {})
      .finally(() => {
        syncingLms = false;
      });
  }, 15_000);
  lmsWatcher.unref();

  const shutdown = async () => {
    console.log("\n[Studio] Shutting down...");
    clearInterval(lmsWatcher);
    clearInterval(goPoolTimer);
    activity.stop();
    reload.stop();
    tailscaleWatcher?.stop();
    sharedTerminalManager.disposeAll();
    sharedBgTasks.disposeAll();
    closeMemoryBridge();
    localServer.close();
    await engine.stop();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  void main();
}
