import {
  buildSessionCreatePermissions,
  getAgentPromptToolsOverride,
} from "./agentModeRules";
import { buildPerChatToolsOverride } from "./chatToolsFilter";
import {
  ToolsResetCoordinator,
  type ToolsResetTransport,
} from "./chatToolsReset";
import {
  AutoReviewLogEntry,
  AutoReviewRejectMode,
  AutoReviewVerdict,
  BackgroundTaskSummary,
  ChatToolsPreset,
  FileTreeNode,
  GitDiffSummary,
  GoPoolResponse,
  HarnessHooksConfig,
  HookExecutionEntry,
  LspBinaryInfo,
  MachineTarget,
  MemoryHealthSummary,
  MemoryItem,
  MemoryListResponse,
  OcAgent,
  OcCompactionConfig,
  OcMcpStatus,
  OcMessageBundle,
  OcPermissionRequest,
  OcProviderCatalog,
  OcQuestionRequest,
  OcSession,
  OcTodoItem,
  PeerStatus,
  PermissionAction,
  ProjectInfo,
  ProjectPermissionRule,
  ProjectRuleFile,
  ProviderAuthAuthorization,
  ProviderAuthMethod,
  QuotasSnapshot,
  SelectedModel,
  SessionPrefs,
  SessionStatus,
  SkillEntry,
  StudioHealth,
  TelemetrySnapshot,
  TerminalSessionInfo,
  ToolsCatalog,
  TrustMode,
  VerifyGateReport,
  VoiceStatus,
  VoiceTranscribeResponse,
  SubagentPresetId,
  SubagentsConfigResponse,
  WorktreeInfo,
} from "./types";

async function reqJson<T>(
  url: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<T> {
  const timeoutMs = init?.timeoutMs ?? 25_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  // Merge external signal if caller provided one
  const externalSignal = init?.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const doFetch = () =>
    fetch(url, {
      ...init,
      credentials: "same-origin",
      signal: controller.signal,
      headers: {
        "content-type": "application/json",
        ...(init?.headers || {}),
      },
    });

  try {
    let res = await doFetch();
    // Auto-refresh HttpOnly session cookie once if gateway restarted while tab was open
    if (res.status === 401 && url.startsWith("/api/")) {
      await fetch("/", { credentials: "same-origin" }).catch(() => {});
      res = await doFetch();
    }
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errJson = (await res.json()) as {
          error?: string;
          message?: string;
          detail?: string;
        };
        msg = errJson.error || errJson.message || errJson.detail || msg;
      } catch {
        const txt = await res.text().catch(() => "");
        if (txt) msg = txt.slice(0, 220);
      }
      throw new Error(msg);
    }
    if (res.status === 204) return undefined as T;
    const ct = res.headers.get("content-type") || "";
    if (!ct.includes("json")) return undefined as T;
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(
        `Request timed out after ${Math.round(timeoutMs / 1000)}s — gateway or engine did not respond`
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}

function dirQuery(directory?: string): string {
  return directory ? `?directory=${encodeURIComponent(directory)}` : "";
}

function apiPrefix(machine: MachineTarget): string {
  return machine === "peer" ? "/api/peer" : "/api";
}

export function buildPermissionRules(mode: TrustMode): Array<{
  permission: string;
  pattern: string;
  action: "allow" | "ask" | "deny";
}> {
  if (mode === "full-access") {
    return [{ permission: "*", pattern: "*", action: "allow" }];
  }
  // Auto-Review: safe read/search tools auto-allowed; mutations & shell ask for approval
  return [
    { permission: "read", pattern: "*", action: "allow" },
    { permission: "glob", pattern: "*", action: "allow" },
    { permission: "grep", pattern: "*", action: "allow" },
    { permission: "list", pattern: "*", action: "allow" },
    { permission: "lsp", pattern: "*", action: "allow" },
    { permission: "webfetch", pattern: "*", action: "allow" },
    { permission: "websearch", pattern: "*", action: "allow" },
    { permission: "todowrite", pattern: "*", action: "allow" },
    { permission: "edit", pattern: "*", action: "ask" },
    { permission: "bash", pattern: "*", action: "ask" },
    { permission: "external_directory", pattern: "*", action: "ask" },
  ];
}

export function buildPermissionConfig(mode: TrustMode): Record<string, "allow" | "ask"> {
  if (mode === "full-access") {
    return {
      read: "allow",
      glob: "allow",
      grep: "allow",
      list: "allow",
      lsp: "allow",
      webfetch: "allow",
      websearch: "allow",
      todowrite: "allow",
      edit: "allow",
      bash: "allow",
      task: "allow",
      external_directory: "allow",
    };
  }
  return {
    read: "allow",
    glob: "allow",
    grep: "allow",
    list: "allow",
    lsp: "allow",
    webfetch: "allow",
    websearch: "allow",
    todowrite: "allow",
    edit: "ask",
    bash: "ask",
    task: "allow",
    external_directory: "ask",
  };
}

// === Studio Gateway API (Local or Peer) ===

export function getStudioApi(machine: MachineTarget = "local") {
  const base = `${apiPrefix(machine)}/studio`;
  return {
    getHealth: () => reqJson<StudioHealth>(`${base}/health`, { timeoutMs: 8_000 }),
    /** MCP servers + tool groups used to build per-chat tool filters. */
    getToolsCatalog: (directory?: string) =>
      reqJson<ToolsCatalog>(`${base}/tools-catalog${dirQuery(directory)}`, { timeoutMs: 8_000 }),
    getPeerStatus: () => reqJson<PeerStatus>("/api/studio/peer/status", { timeoutMs: 8_000 }),
    restartEngine: () =>
      reqJson<{ ok: boolean }>(`${base}/engine/restart`, { method: "POST", timeoutMs: 45_000 }),
    /** Idle-safe config reload: the server only disposes the engine when no session is running. */
    requestEngineReload: (reason = "manual", force = false) =>
      reqJson<{
        ok: boolean;
        queued: boolean;
        activity: {
          connected: boolean;
          busySessionIds: string[];
          trackedSessions: number;
        };
        reload: {
          pendingReasons: string[];
          busy: boolean;
          lastReloadAt: number | null;
          reloadCount: number;
        };
      }>(`${base}/engine/reload`, {
        method: "POST",
        body: JSON.stringify({ reason, force }),
        timeoutMs: 20_000,
      }),
    getEngineReloadState: () =>
      reqJson<{
        ok: boolean;
        activity: {
          connected: boolean;
          busySessionIds: string[];
          trackedSessions: number;
        };
        reload: {
          pendingReasons: string[];
          busy: boolean;
          lastReloadAt: number | null;
          reloadCount: number;
        };
      }>(`${base}/engine/reload`, { timeoutMs: 8_000 }),

    // OpenCode Go multi-subscription pool
    getGoPool: () =>
      reqJson<GoPoolResponse>(`${base}/opencode-go/pool`, { timeoutMs: 10_000 }),
    refreshGoPool: () =>
      reqJson<GoPoolResponse>(`${base}/opencode-go/pool/refresh`, {
        method: "POST",
        timeoutMs: 30_000,
      }),
    clearGoPoolCooldowns: () =>
      reqJson<GoPoolResponse>(`${base}/opencode-go/pool/clear-cooldowns`, {
        method: "POST",
        timeoutMs: 15_000,
      }),
    addGoPoolKey: (label: string, key: string) =>
      reqJson<GoPoolResponse>(`${base}/opencode-go/pool/keys`, {
        method: "POST",
        body: JSON.stringify({ label, key }),
        timeoutMs: 20_000,
      }),
    removeGoPoolKey: (id: string) =>
      reqJson<GoPoolResponse>(
        `${base}/opencode-go/pool/keys/${encodeURIComponent(id)}`,
        { method: "DELETE", timeoutMs: 15_000 }
      ),
    preferGoPoolKey: (id: string) =>
      reqJson<GoPoolResponse>(
        `${base}/opencode-go/pool/keys/${encodeURIComponent(id)}/prefer`,
        { method: "POST", timeoutMs: 15_000 }
      ),
    setGoPoolEnabled: (enabled: boolean) =>
      reqJson<GoPoolResponse>(`${base}/opencode-go/pool/enabled`, {
        method: "PUT",
        body: JSON.stringify({ enabled }),
        timeoutMs: 20_000,
      }),
    listProjects: () => reqJson<{ root: string; projects: ProjectInfo[] }>(`${base}/projects`),
    createProject: (payload: string | {
      name: string;
      directory?: string;
      createSubfolder?: boolean;
      subfolderName?: string;
      initGit?: boolean;
    }) => {
      const body = typeof payload === "string" ? { name: payload } : payload;
      return reqJson<{ ok: true; project: ProjectInfo }>(`${base}/projects/create`, {
        method: "POST",
        body: JSON.stringify(body),
      });
    },
    setProjectsRoot: (dirPath: string) =>
      reqJson<{ ok: true; root: string; projects: ProjectInfo[] }>(`${base}/projects/root`, {
        method: "POST",
        body: JSON.stringify({ path: dirPath }),
      }),
    getTelemetry: (force = false) =>
      reqJson<TelemetrySnapshot>(`${base}/telemetry${force ? "?force=1" : ""}`),
    getQuotas: (force = false) =>
      reqJson<QuotasSnapshot>(`${base}/quotas${force ? "?force=1" : ""}`, { timeoutMs: 15_000 }),
    getFavorites: () =>
      reqJson<{ models: string[] }>(`${base}/favorites`, { timeoutMs: 8_000 }),
    saveFavorites: (models: string[]) =>
      reqJson<{ ok: boolean; models: string[] }>(`${base}/favorites`, {
        method: "PUT",
        body: JSON.stringify({ models }),
        timeoutMs: 8_000,
      }),
    getSessionPrefs: (sessionId: string) =>
      reqJson<{ prefs: SessionPrefs | null }>(
        `${base}/session-prefs?sessionId=${encodeURIComponent(sessionId)}`,
        { timeoutMs: 6_000 }
      ),
    saveSessionPrefs: (payload: {
      sessionId: string;
      model?: SelectedModel | null;
      reasoningEffort?: string;
      agent?: string;
      trustMode?: TrustMode;
      autoCompact?: { enabled: boolean; thresholdPct: number };
      autoCompactByModel?: Record<string, { enabled: boolean; thresholdPct: number }>;
      toolsPreset?: ChatToolsPreset;
      disabledTools?: string[];
      /** Internal sticky marker; set once a `tools:false` map has ever been applied. */
      toolsFilterApplied?: boolean;
    }) =>
      reqJson<{ ok: boolean; prefs: SessionPrefs }>(`${base}/session-prefs`, {
        method: "PUT",
        body: JSON.stringify(payload),
        timeoutMs: 6_000,
      }),
    getToolsResetSafety: (directory: string) =>
      reqJson<{ safe: boolean }>(`${base}/tools-reset-safety${dirQuery(directory)}`, {
        timeoutMs: 8_000,
      }),
    listSkills: () => reqJson<{ dir: string; count: number; skills: SkillEntry[] }>(`${base}/skills`),
    getFilesTree: (directory: string, depth = 3) =>
      reqJson<{ ok: true; tree: FileTreeNode[]; flat: string[] }>(
        `${base}/files/tree?directory=${encodeURIComponent(directory)}&depth=${depth}`
      ),
    readFile: (path: string) =>
      reqJson<{ ok: true; path: string; content: string; truncated: boolean; size: number }>(
        `${base}/files/read?path=${encodeURIComponent(path)}`
      ),
    getGitDiff: (directory: string, file?: string) =>
      reqJson<GitDiffSummary>(
        `${base}/git/diff?directory=${encodeURIComponent(directory)}${
          file ? `&file=${encodeURIComponent(file)}` : ""
        }`
      ),
    loginCommandCode: () =>
      reqJson<{ ok: boolean }>(`${base}/commandcode/login`, { method: "POST", timeoutMs: 260000 }),
    syncCommandCode: () =>
      reqJson<{ count: number }>(`${base}/commandcode/sync`, { method: "POST" }),
    syncLocalProviders: () =>
      reqJson<{
        lmstudio: { online: boolean; models: string[]; loaded: string[]; note?: string };
        updatedConfig: boolean;
      }>(`${base}/providers/sync-local`, { method: "POST" }),
    upsertCustomProvider: (payload: {
      id: string;
      name: string;
      baseURL: string;
      apiKey?: string;
      models: Array<{ id: string; name?: string; context?: number; output?: number }>;
    }) =>
      reqJson<{ ok: boolean; id: string }>(`${base}/providers/custom`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    deleteCustomProvider: (id: string) =>
      reqJson<{ ok: boolean }>(`${base}/providers/custom/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
    autoReviewPermission: (payload: {
      permission: string;
      patterns: string[];
      metadata?: Record<string, unknown>;
      directory?: string;
      sessionID?: string;
      userGoal?: string;
      model?: SelectedModel | null;
    }) =>
      reqJson<AutoReviewVerdict>(`${base}/auto-review`, {
        method: "POST",
        body: JSON.stringify(payload),
        timeoutMs: 30_000,
      }),
    getAutoReviewConfig: () =>
      reqJson<{ model: SelectedModel | null; rejectMode?: AutoReviewRejectMode }>(
        `${base}/auto-review/config`
      ),
    saveAutoReviewConfig: (payload: {
      model?: SelectedModel | null;
      rejectMode?: AutoReviewRejectMode;
    }) =>
      reqJson<{ ok: boolean; model: SelectedModel | null; rejectMode: AutoReviewRejectMode }>(
        `${base}/auto-review/config`,
        {
          method: "PUT",
          body: JSON.stringify(payload),
        }
      ),
    getAutoReviewLog: () =>
      reqJson<{ entries: AutoReviewLogEntry[] }>(`${base}/auto-review/log`),
    clearAutoReviewLog: () =>
      reqJson<{ ok: boolean }>(`${base}/auto-review/log`, { method: "DELETE" }),
    getSubagentsConfig: () =>
      reqJson<SubagentsConfigResponse>(`${base}/subagents/config`),
    updateSubagentsConfig: (payload: {
      preset?: SubagentPresetId;
      updates?: Array<{ id: string; model?: string; steps?: number }>;
    }) =>
      reqJson<SubagentsConfigResponse & { ok: boolean }>(`${base}/subagents/config`, {
        method: "PUT",
        body: JSON.stringify(payload),
      }),
    getVoiceStatus: () => reqJson<VoiceStatus>(`${base}/voice/status`),
    transcribeVoice: (payload: {
      audioBase64: string;
      mimeType?: string;
      language?: string;
    }) =>
      reqJson<VoiceTranscribeResponse>(`${base}/voice/transcribe`, {
        method: "POST",
        body: JSON.stringify(payload),
        timeoutMs: 45_000,
      }),
    getMemoryHealth: () =>
      reqJson<MemoryHealthSummary>(`${base}/memory/health`, { timeoutMs: 25_000 }),
    listMemories: (opts: { page?: number; pageSize?: number; tag?: string } = {}) => {
      const qs = new URLSearchParams();
      if (opts.page) qs.set("page", String(opts.page));
      if (opts.pageSize) qs.set("pageSize", String(opts.pageSize));
      if (opts.tag) qs.set("tag", opts.tag);
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      return reqJson<MemoryListResponse>(`${base}/memory/list${suffix}`, { timeoutMs: 25_000 });
    },
    searchMemories: (opts: {
      query: string;
      tag?: string;
      mode?: "semantic" | "exact" | "hybrid";
      limit?: number;
    }) => {
      const qs = new URLSearchParams({ q: opts.query });
      if (opts.tag) qs.set("tag", opts.tag);
      if (opts.mode) qs.set("mode", opts.mode);
      if (opts.limit) qs.set("limit", String(opts.limit));
      return reqJson<{ memories: MemoryItem[]; rawCount: number }>(
        `${base}/memory/search?${qs.toString()}`,
        { timeoutMs: 25_000 }
      );
    },
    storeMemory: (payload: { content: string; tags?: string[]; type?: string }) =>
      reqJson<{ ok: true; message: string }>(`${base}/memory/store`, {
        method: "POST",
        body: JSON.stringify(payload),
        timeoutMs: 25_000,
      }),
    deleteMemory: (contentHash: string) =>
      reqJson<{ ok: true; message: string }>(`${base}/memory/delete`, {
        method: "POST",
        body: JSON.stringify({ contentHash }),
        timeoutMs: 25_000,
      }),
    createTerminal: (payload: { cwd?: string; cols?: number; rows?: number } = {}) =>
      reqJson<TerminalSessionInfo>(`${base}/terminal/create`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    sendTerminalInput: (id: string, data: string) =>
      reqJson<{ ok: boolean }>(`${base}/terminal/${encodeURIComponent(id)}/input`, {
        method: "POST",
        body: JSON.stringify({ data }),
      }),
    resizeTerminal: (id: string, cols: number, rows: number) =>
      reqJson<{ ok: boolean }>(`${base}/terminal/${encodeURIComponent(id)}/resize`, {
        method: "POST",
        body: JSON.stringify({ cols, rows }),
      }),
    closeTerminal: (id: string) =>
      reqJson<{ ok: boolean }>(`${base}/terminal/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
    getTerminalStreamUrl: (id: string) =>
      `${base}/terminal/${encodeURIComponent(id)}/stream`,
    getTerminalRecent: (lines = 60, id?: string) => {
      const qs = new URLSearchParams({ lines: String(lines) });
      if (id) qs.set("id", id);
      return reqJson<{
        hasSession: boolean;
        id: string | null;
        cwd: string | null;
        shell: string | null;
        text: string;
      }>(`${base}/terminal/recent?${qs.toString()}`);
    },
    getHarnessHooks: (directory?: string) =>
      reqJson<{
        scope: "project" | "global";
        hasProjectOverride: boolean;
        config: HarnessHooksConfig;
        log: HookExecutionEntry[];
      }>(`${base}/harness/hooks${directory ? `?directory=${encodeURIComponent(directory)}` : ""}`),
    saveHarnessHooks: (payload: {
      directory?: string;
      scope: "global" | "project";
      config: HarnessHooksConfig;
    }) =>
      reqJson<{ ok: boolean; config: HarnessHooksConfig; scope: "global" | "project" }>(
        `${base}/harness/hooks`,
        { method: "PUT", body: JSON.stringify(payload) }
      ),
    clearHarnessHookLog: () =>
      reqJson<{ ok: boolean }>(`${base}/harness/hooks/log`, { method: "DELETE" }),
    runVerifyGate: (directory: string) =>
      reqJson<VerifyGateReport>(`${base}/harness/verify`, {
        method: "POST",
        body: JSON.stringify({ directory }),
        timeoutMs: 120_000,
      }),
    getProjectPermissions: (directory: string) =>
      reqJson<{ rules: ProjectPermissionRule[] }>(
        `${base}/harness/permissions?directory=${encodeURIComponent(directory)}`
      ),
    addProjectPermission: (payload: {
      directory: string;
      permission: string;
      pattern: string;
      action: PermissionAction;
      note?: string;
    }) =>
      reqJson<{ ok: boolean; rules: ProjectPermissionRule[] }>(`${base}/harness/permissions`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    deleteProjectPermission: (directory: string, id: string) =>
      reqJson<{ ok: boolean; rules: ProjectPermissionRule[] }>(
        `${base}/harness/permissions?directory=${encodeURIComponent(directory)}&id=${encodeURIComponent(id)}`,
        { method: "DELETE" }
      ),
    listProjectRules: (directory: string) =>
      reqJson<{ rules: ProjectRuleFile[] }>(
        `${base}/harness/rules?directory=${encodeURIComponent(directory)}`
      ),
    saveProjectRule: (payload: {
      directory: string;
      filename?: string;
      title: string;
      paths?: string[];
      body: string;
    }) =>
      reqJson<{ ok: boolean; rule: ProjectRuleFile; rules: ProjectRuleFile[] }>(
        `${base}/harness/rules`,
        { method: "POST", body: JSON.stringify(payload) }
      ),
    deleteProjectRule: (directory: string, filename: string) =>
      reqJson<{ ok: boolean; rules: ProjectRuleFile[] }>(
        `${base}/harness/rules?directory=${encodeURIComponent(directory)}&filename=${encodeURIComponent(filename)}`,
        { method: "DELETE" }
      ),
    getLspStatus: () =>
      reqJson<{ activeServers: unknown[]; binaries: LspBinaryInfo[] }>(`${base}/lsp/status`),
    listWorktrees: (directory: string) =>
      reqJson<{ isGit: boolean; mainRoot: string | null; worktrees: WorktreeInfo[] }>(
        `${base}/worktrees?directory=${encodeURIComponent(directory)}`
      ),
    createWorktree: (payload: { directory: string; name: string; baseRef?: string }) =>
      reqJson<{ ok: boolean; worktree: WorktreeInfo; mainRoot: string }>(
        `${base}/worktrees/create`,
        { method: "POST", body: JSON.stringify(payload) }
      ),
    getWorktreeDiff: (worktreePath: string) =>
      reqJson<{
        branch: string;
        baseBranch: string;
        stat: string;
        diffText: string;
        commits: string[];
      }>(`${base}/worktrees/diff?path=${encodeURIComponent(worktreePath)}`),
    mergeWorktree: (worktreePath: string, removeAfter = true) =>
      reqJson<{ ok: boolean; mergedBranch: string; targetBranch: string; summary: string }>(
        `${base}/worktrees/merge`,
        { method: "POST", body: JSON.stringify({ path: worktreePath, removeAfter }) }
      ),
    removeWorktree: (worktreePath: string, opts?: { force?: boolean; deleteBranch?: boolean }) =>
      reqJson<{ ok: boolean; removedPath: string; deletedBranch?: string }>(
        `${base}/worktrees/remove`,
        { method: "POST", body: JSON.stringify({ path: worktreePath, ...opts }) }
      ),
    listBgTasks: () => reqJson<{ tasks: BackgroundTaskSummary[] }>(`${base}/bg-tasks`),
    startBgTask: (payload: { command: string; cwd?: string; label?: string }) =>
      reqJson<{ ok: boolean; task: BackgroundTaskSummary }>(`${base}/bg-tasks/start`, {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    getBgTaskLog: (id: string) =>
      reqJson<{ summary: BackgroundTaskSummary; output: string }>(
        `${base}/bg-tasks/${encodeURIComponent(id)}/log`
      ),
    killBgTask: (id: string) =>
      reqJson<{ ok: boolean; task: BackgroundTaskSummary }>(
        `${base}/bg-tasks/${encodeURIComponent(id)}/kill`,
        { method: "POST" }
      ),
    removeBgTask: (id: string) =>
      reqJson<{ ok: boolean }>(`${base}/bg-tasks/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }),
  };
}

// === OpenCode v1.19.6 Proxied API (Local or Peer) ===

export function getOcApi(machine: MachineTarget = "local") {
  const base = `${apiPrefix(machine)}/oc`;
  // Per-factory cache keyed by machine+directory+session. A page reload (new module /
  // new factory) starts empty and therefore re-reads the persisted marker.
  const toolsReset = new ToolsResetCoordinator();
  return {
    listSessions: (directory: string) =>
      reqJson<OcSession[]>(`${base}/session${dirQuery(directory)}`),
    getSessionStatuses: (directory: string) =>
      reqJson<Record<string, SessionStatus>>(`${base}/session/status${dirQuery(directory)}`),
    createSession: (directory: string, opts?: { title?: string; trustMode?: TrustMode }) => {
      const sessionPermissions = buildSessionCreatePermissions(opts?.trustMode);
      return reqJson<OcSession>(`${base}/session${dirQuery(directory)}`, {
        method: "POST",
        body: JSON.stringify({
          ...(opts?.title ? { title: opts.title } : {}),
          ...(sessionPermissions ? { permission: sessionPermissions } : {}),
        }),
      });
    },
    updatePermissionConfig: (directory: string, mode: TrustMode) =>
      reqJson<unknown>(`${base}/config${dirQuery(directory)}`, {
        method: "PATCH",
        body: JSON.stringify({ permission: buildPermissionConfig(mode) }),
      }),
    updateCompactionConfig: (directory: string, compaction: OcCompactionConfig) =>
      reqJson<unknown>(`${base}/config${dirQuery(directory)}`, {
        method: "PATCH",
        body: JSON.stringify({ compaction }),
      }),
    deleteSession: (directory: string, sessionId: string) =>
      reqJson<boolean>(`${base}/session/${encodeURIComponent(sessionId)}${dirQuery(directory)}`, {
        method: "DELETE",
      }),
    renameSession: (directory: string, sessionId: string, title: string) =>
      reqJson<OcSession>(`${base}/session/${encodeURIComponent(sessionId)}${dirQuery(directory)}`, {
        method: "PATCH",
        body: JSON.stringify({ title }),
      }),
    forkSession: (directory: string, sessionId: string, messageID?: string) =>
      reqJson<OcSession>(
        `${base}/session/${encodeURIComponent(sessionId)}/fork${dirQuery(directory)}`,
        {
          method: "POST",
          body: JSON.stringify(messageID ? { messageID } : {}),
        }
      ),
    revertSession: (directory: string, sessionId: string, messageID: string) =>
      reqJson<OcSession>(
        `${base}/session/${encodeURIComponent(sessionId)}/revert${dirQuery(directory)}`,
        {
          method: "POST",
          body: JSON.stringify({ messageID }),
        }
      ),
    unrevertSession: (directory: string, sessionId: string) =>
      reqJson<OcSession>(
        `${base}/session/${encodeURIComponent(sessionId)}/unrevert${dirQuery(directory)}`,
        { method: "POST" }
      ),
    summarizeSession: (directory: string, sessionId: string, model: SelectedModel) =>
      reqJson<boolean>(
        `${base}/session/${encodeURIComponent(sessionId)}/summarize${dirQuery(directory)}`,
        {
          method: "POST",
          body: JSON.stringify({ providerID: model.providerID, modelID: model.modelID }),
          // Deep context compaction on 100K-500K+ tokens can legitimately take 1-5 minutes
          timeoutMs: 600_000,
        }
      ),
    abortSession: (directory: string, sessionId: string) =>
      reqJson<boolean>(
        `${base}/session/${encodeURIComponent(sessionId)}/abort${dirQuery(directory)}`,
        { method: "POST" }
      ),
    listMessages: (directory: string, sessionId: string, opts?: { signal?: AbortSignal }) =>
      reqJson<OcMessageBundle[]>(
        `${base}/session/${encodeURIComponent(sessionId)}/message${dirQuery(directory)}`,
        opts?.signal ? { signal: opts.signal } : undefined
      ),
    getSessionTodos: (directory: string, sessionId: string) =>
      reqJson<OcTodoItem[]>(
        `${base}/session/${encodeURIComponent(sessionId)}/todo${dirQuery(directory)}`
      ).catch(() => [] as OcTodoItem[]),
    sendPromptAsync: async (
      directory: string,
      sessionId: string,
      payload: {
        model?: SelectedModel;
        agent?: string;
        variant?: string;
        tools?: Record<string, boolean>;
        /** Per-chat tool filter; resolved into `tools` and never sent raw. */
        chatTools?: {
          preset: ChatToolsPreset;
          disabledTools?: string[];
          catalog?: ToolsCatalog;
        };
        parts: Array<
          | {
              type: "text";
              text: string;
              synthetic?: boolean;
              ignored?: boolean;
              metadata?: Record<string, unknown>;
            }
          | { type: "file"; mime: string; url: string; filename?: string }
        >;
      }
    ) => {
      // `chatTools` is UI-only: resolve it here and strip it from the HTTP body.
      const { chatTools, tools: rawTools, ...rest } = payload;
      const enforcedTools = getAgentPromptToolsOverride(payload.agent);
      const isOrchestrator =
        String(payload.agent ?? "").trim().toLowerCase() === "orchestrator";

      let mergedTools: Record<string, boolean> | undefined;
      // FINAL guard: never send a per-message tools map on orchestrator turns —
      // OpenCode leaks `tools:false` into child subagents. Even a caller-supplied
      // false map is dropped.
      if (!isOrchestrator) {
        const built = chatTools
          ? buildPerChatToolsOverride({
              agent: payload.agent,
              preset: chatTools.preset,
              disabledTools: chatTools.disabledTools,
              catalog: chatTools.catalog,
            })
          : undefined;
        const combined: Record<string, boolean> = {
          ...(rawTools || {}),
          ...(built?.tools || {}),
          ...(enforcedTools || {}),
        };
        mergedTools = Object.keys(combined).length > 0 ? combined : undefined;
      }

      // Transport cleanup for OpenCode 1.19.6 sticky `tools:false` denies. The marker
      // is persisted BEFORE any false map; unrestricted sends on an ever-filtered
      // session then replace the whole permission map with a true-only baseline.
      const studio = getStudioApi(machine);
      const transport: ToolsResetTransport = {
        loadAppliedMarker: async () => {
          const res = await studio.getSessionPrefs(sessionId);
          return res?.prefs?.toolsFilterApplied === true;
        },
        saveAppliedMarker: async () => {
          const res = await studio.saveSessionPrefs({
            sessionId,
            toolsFilterApplied: true,
          });
          if (res && res.ok === false) {
            throw new Error("session-prefs rejected the sticky tools marker");
          }
          if (res?.prefs && res.prefs.toolsFilterApplied !== true) {
            throw new Error("session-prefs did not persist the sticky tools marker");
          }
        },
        checkResetSafe: async (dir: string) => {
          const res = await studio.getToolsResetSafety(dir);
          return res?.safe === true;
        },
      };

      const outcome = await toolsReset.resolve(
        {
          machine,
          directory,
          sessionId,
          isOrchestrator,
          tools: mergedTools,
        },
        transport
      );

      return reqJson<void>(
        `${base}/session/${encodeURIComponent(sessionId)}/prompt_async${dirQuery(directory)}`,
        {
          method: "POST",
          body: JSON.stringify({
            ...rest,
            ...(outcome.tools ? { tools: outcome.tools } : {}),
          }),
        }
      );
    },
    listPermissions: (directory: string) =>
      reqJson<OcPermissionRequest[]>(`${base}/permission${dirQuery(directory)}`),
    replyPermission: (
      directory: string,
      requestId: string,
      reply: "once" | "always" | "reject",
      message?: string
    ) =>
      reqJson<boolean>(
        `${base}/permission/${encodeURIComponent(requestId)}/reply${dirQuery(directory)}`,
        {
          method: "POST",
          body: JSON.stringify(message ? { reply, message } : { reply }),
        }
      ),
    listQuestions: (directory: string) =>
      reqJson<OcQuestionRequest[]>(`${base}/question${dirQuery(directory)}`),
    replyQuestion: (directory: string, requestId: string, answers: string[][]) =>
      reqJson<boolean>(
        `${base}/question/${encodeURIComponent(requestId)}/reply${dirQuery(directory)}`,
        {
          method: "POST",
          body: JSON.stringify({ answers }),
        }
      ),
    rejectQuestion: (directory: string, requestId: string) =>
      reqJson<boolean>(
        `${base}/question/${encodeURIComponent(requestId)}/reject${dirQuery(directory)}`,
        { method: "POST" }
      ),
    listProviders: async (directory?: string) => {
      const catalog = await reqJson<OcProviderCatalog>(`${base}/provider${dirQuery(directory)}`, {
        // First-run OpenCode catalog bootstrap (models.dev download) can take 10-40s on clean PCs
        timeoutMs: 60_000,
      });
      // OpenCode marks a configured proxy URL as connected even before authentication.
      const command = catalog.all.find(p => p.id === "commandcode") as
        (OcProviderCatalog["all"][number] & { key?: string; options?: { apiKey?: string } }) | undefined;
      if (command) {
        if (!command.key && !command.options?.apiKey && command.source === "config") {
          catalog.connected = catalog.connected.filter(id => id !== command.id);
        }
        delete command.key;
        if (command.options) delete command.options.apiKey;
      }
      return catalog;
    },
    listProviderAuthMethods: (directory?: string) =>
      reqJson<Record<string, ProviderAuthMethod[]>>(
        `${base}/provider/auth${dirQuery(directory)}`,
        { timeoutMs: 60_000 }
      ),
    setApiKey: (providerId: string, key: string) =>
      reqJson<boolean>(`${base}/auth/${encodeURIComponent(providerId)}`, {
        method: "PUT",
        body: JSON.stringify({ type: "api", key }),
      }),
    deleteAuth: (providerId: string) =>
      reqJson<boolean>(`${base}/auth/${encodeURIComponent(providerId)}`, {
        method: "DELETE",
      }),
    // NOTE: raw `/global/dispose` and `/instance/dispose` are intentionally NOT
    // exposed here. In OpenCode 1.19.6 they cancel every running session
    // (including subagents). Use studioApi.requestEngineReload() instead, which
    // defers the reload until the engine is idle.
    oauthAuthorize: (providerId: string, method: number, inputs?: Record<string, string>) =>
      reqJson<ProviderAuthAuthorization>(
        `${base}/provider/${encodeURIComponent(providerId)}/oauth/authorize`,
        {
          method: "POST",
          body: JSON.stringify(inputs ? { method, inputs } : { method }),
        }
      ),
    oauthCallback: (providerId: string, method: number, code?: string) =>
      reqJson<boolean>(`${base}/provider/${encodeURIComponent(providerId)}/oauth/callback`, {
        method: "POST",
        body: JSON.stringify(code ? { method, code } : { method }),
      }),
    listAgents: (directory?: string) => reqJson<OcAgent[]>(`${base}/agent${dirQuery(directory)}`),
    listMcp: (directory?: string) =>
      reqJson<Record<string, OcMcpStatus>>(`${base}/mcp${dirQuery(directory)}`),
    connectMcp: (name: string, directory?: string) =>
      reqJson<boolean>(`${base}/mcp/${encodeURIComponent(name)}/connect${dirQuery(directory)}`, {
        method: "POST",
      }),
    disconnectMcp: (name: string, directory?: string) =>
      reqJson<boolean>(`${base}/mcp/${encodeURIComponent(name)}/disconnect${dirQuery(directory)}`, {
        method: "POST",
      }),
  };
}

export const studioApi = getStudioApi("local");
export const ocApi = getOcApi("local");
