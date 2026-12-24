export type MachineTarget = "local" | "peer";
export type TrustMode = "ask" | "auto-review" | "full-access";

export type AutoReviewDecision = "approve" | "ask" | "reject";
export type AutoReviewRisk = "low" | "medium" | "high";
export type AutoReviewRejectMode = "auto-reject" | "escalate";

export interface AutoReviewVerdict {
  decision: AutoReviewDecision;
  risk: AutoReviewRisk;
  reason: string;
  source: "policy" | "subagent" | "fallback";
  model?: string;
  durationMs: number;
}

export interface AutoReviewUiState {
  status: "reviewing" | "escalated";
  risk?: AutoReviewRisk;
  reason?: string;
  model?: string;
  durationMs?: number;
}

export interface AutoReviewLogEntry extends AutoReviewVerdict {
  id: string;
  timestamp: string;
  permission: string;
  patterns: string[];
  directory?: string;
  sessionID?: string;
}

export interface VoiceStatus {
  available: boolean;
  engine: "whisper-cpp" | null;
  modelName: string | null;
  reason?: string;
}

export interface VoiceTranscribeResponse {
  ok: boolean;
  text?: string;
  durationMs?: number;
  model?: string;
  language?: string;
  error?: string;
}

export interface MemoryItem {
  content: string;
  content_hash: string;
  tags: string[];
  memory_type: string;
  created_at_iso: string;
  updated_at_iso?: string;
}

export interface MemoryHealthSummary {
  available: boolean;
  status: "healthy" | "degraded" | "unhealthy" | "unavailable";
  message: string;
  totalMemories: number;
  missingEmbeddings: number;
  embeddingModel: string | null;
  backend: string | null;
  version: string | null;
}

export interface MemoryListResponse {
  memories: MemoryItem[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
  tags: string[];
}

export interface TerminalSessionInfo {
  ok: true;
  id: string;
  cwd: string;
  shell: string;
}

export type SubagentRoleId =
  | "explore"
  | "researcher"
  | "coder"
  | "senior-coder"
  | "architect"
  | "reviewer"
  | "tester"
  | "general"
  | "local-coder";

export type SubagentPresetId =
  | "opencode-go-smart"
  | "cache-smart-venice"
  | "cache-smart-google"
  | "quota-saver"
  | "zero-cost"
  | "max-quality";

export interface SubagentRoleConfig {
  id: SubagentRoleId;
  label: string;
  tagline: string;
  toolsScope: "read-only" | "web-docs" | "edit-only" | "edit-shell" | "shell-test" | "full";
  model: string;
  /** Optional provider/model variant (e.g. reasoning effort) supplied by the server. */
  variant?: string;
  steps: number;
  description: string;
}

export interface SubagentPresetDef {
  id: SubagentPresetId;
  name: string;
  tagline: string;
  quotaNote: string;
  models: Record<SubagentRoleId, string>;
}

export interface SubagentsConfigResponse {
  roles: SubagentRoleConfig[];
  presets: SubagentPresetDef[];
  activePreset: SubagentPresetId | "custom";
}

export type SubagentLivePhase =
  | "tool"
  | "preparing-tool"
  | "thinking"
  | "writing"
  | "waiting";

export interface SubagentLiveStats {
  sessionId: string;
  model?: { providerID: string; modelID: string };
  toolIds: string[];
  toolCount: number;
  readToolCount?: number;
  writeToolCount?: number;
  activeTool?: {
    id?: string;
    name: string;
    summary: string;
    status: string;
    startedAt?: number;
  };
  phase?: SubagentLivePhase;
  phaseStartedAt?: number;
  phaseDetail?: string;
  activePartId?: string;
  lastDeltaAt?: number;
  streamChars?: number;
  tokensByMsg: Record<
    string,
    { input: number; output: number; reasoning: number; cacheRead: number }
  >;
  totalTokens: number;
  lastUpdatedAt: number;
}

export interface AutoCompactSettings {
  enabled: boolean;
  /** Context fill percentage (5..90) at which auto-compaction triggers. */
  thresholdPct: number;
}

/** Per-chat tool filter preset. */
export type ChatToolsPreset = "all" | "no-mcp" | "lite" | "custom";

export interface ToolsCatalogMcpServer {
  name: string;
  status: string;
  prefix: string;
}

export interface ToolsCatalogGroup {
  id: string;
  label: string;
  patterns: string[];
}

/** Catalog of MCP servers / tool groups used to build per-chat tool filters. */
export interface ToolsCatalog {
  mcpServers: ToolsCatalogMcpServer[];
  groups: ToolsCatalogGroup[];
}

/** Tool-filter fields persisted alongside the rest of a chat's preferences. */
export interface ChatToolsPreferences {
  toolsPreset?: ChatToolsPreset;
  disabledTools?: string[];
}

export interface SessionPrefs extends ChatToolsPreferences {
  sessionId: string;
  model?: SelectedModel | null;
  reasoningEffort?: string;
  agent?: string;
  /** Per-chat trust mode (Full Access is auto-approved by the gateway for this chat only). */
  trustMode?: TrustMode;
  /** Legacy single auto-compact field (only applied when `model` matches). */
  autoCompact?: AutoCompactSettings;
  /** Per-model auto-compact settings keyed by `providerID/modelID`. */
  autoCompactByModel?: Record<string, AutoCompactSettings>;
  /**
   * Internal bookkeeping flag: this session has ever had a per-message `tools` map with
   * `false` entries applied. Once true it is never cleared; it tells the transport that
   * an unrestricted prompt must first emit a true-only reset map to clear sticky denies.
   */
  toolsFilterApplied?: boolean;
  updatedAt: number;
}

export interface OcCompactionConfig {
  auto?: boolean;
  prune?: boolean;
  tail_turns?: number;
  preserve_recent_tokens?: number;
  reserved?: number;
}

export interface PeerStatus {
  configured: boolean;
  online: boolean;
  name: string;
  platform?: string | null;
  url: string | null;
  projectsRoot?: string;
  engine?: { healthy?: boolean; version?: string | null } | null;
}

export interface StudioHealth {
  ok: boolean;
  studioVersion: string;
  portable?: boolean;
  machineName?: string;
  platform?: string;
  port: number;
  tailscaleIp: string | null;
  tailscaleUrl: string | null;
  peer?: { name: string; url: string } | null;
  projectsRoot: string;
  skillsDir: string;
  engine: {
    running: boolean;
    healthy: boolean;
    version: string | null;
    pid: number | null;
    startedAt: string | null;
    restarts: number;
    lastError: string | null;
    url: string;
    recentLogs: string[];
  };
}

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

export interface CreateProjectPayload {
  name: string;
  directory?: string;
  createSubfolder?: boolean;
  subfolderName?: string;
  initGit?: boolean;
}

export interface OcTokenUsage {
  total?: number;
  input?: number;
  output?: number;
  reasoning?: number;
  cache?: { read?: number; write?: number };
}

export interface OcSession {
  id: string;
  slug?: string;
  projectID?: string;
  directory: string;
  parentID?: string;
  title: string;
  agent?: string;
  mode?: string;
  summary?: boolean | Record<string, unknown>;
  model?: { providerID: string; modelID: string };
  cost?: number;
  tokens?: OcTokenUsage;
  time: {
    created: number;
    updated: number;
    compacting?: number;
  };
  revert?: { messageID?: string; partID?: string };
}

export type SessionStatus =
  | { type: "idle" }
  | { type: "busy" }
  | { type: "retry"; attempt: number; message: string; next: number };

export interface OcMessageInfo {
  id: string;
  sessionID: string;
  role: "user" | "assistant";
  time: { created: number; completed?: number };
  agent?: string;
  mode?: string;
  summary?: boolean | Record<string, unknown>;
  model?: { providerID: string; modelID: string };
  providerID?: string;
  modelID?: string;
  variant?: string;
  cost?: number;
  finish?: string;
  error?: { name?: string; message?: string; data?: { message?: string } };
  tokens?: OcTokenUsage;
}

export interface OcTextPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "text";
  text: string;
  synthetic?: boolean;
  ignored?: boolean;
  metadata?: Record<string, unknown>;
}

export interface OcReasoningPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "reasoning";
  text: string;
  time?: { start: number; end?: number };
}

export type OcToolState =
  | { status: "pending"; input: Record<string, unknown>; raw?: string }
  | { status: "running"; input: Record<string, unknown>; title?: string; metadata?: Record<string, unknown>; time: { start: number } }
  | { status: "completed"; input: Record<string, unknown>; output: string; title?: string; metadata?: Record<string, unknown>; time: { start: number; end: number } }
  | { status: "error"; input: Record<string, unknown>; error: string; metadata?: Record<string, unknown>; time: { start: number; end: number } };

export interface OcToolPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "tool";
  callID: string;
  tool: string;
  state: OcToolState;
  metadata?: Record<string, unknown>;
}

export interface OcFilePart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "file";
  mime: string;
  filename?: string;
  url: string;
}

export interface OcPatchPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "patch";
  hash?: string;
  files?: string[];
}

export interface OcStepFinishPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "step-finish";
  reason?: string;
  snapshot?: string;
  cost?: number;
  tokens?: OcTokenUsage;
}

export interface OcGenericPart {
  id: string;
  sessionID: string;
  messageID: string;
  type: "step-start" | "snapshot" | "subtask" | "agent" | "retry" | "compaction";
  [key: string]: unknown;
}

export type OcPart =
  | OcTextPart
  | OcReasoningPart
  | OcToolPart
  | OcFilePart
  | OcPatchPart
  | OcStepFinishPart
  | OcGenericPart;

export interface OcMessageBundle {
  info: OcMessageInfo;
  parts: OcPart[];
}

export interface OcModel {
  id: string;
  providerID: string;
  name: string;
  family?: string;
  status?: string;
  limit?: { context?: number; output?: number; input?: number };
  cost?: { input?: number; output?: number };
  capabilities?: {
    reasoning?: boolean;
    toolcall?: boolean;
    attachment?: boolean;
    input?: { image?: boolean; pdf?: boolean };
  };
  variants?: Record<string, unknown>;
}

export interface OcProvider {
  id: string;
  name: string;
  source?: string;
  env?: string[];
  models: Record<string, OcModel>;
}

export interface OcProviderCatalog {
  all: OcProvider[];
  default: Record<string, string>;
  connected: string[];
}

export interface ProviderAuthMethod {
  type: "oauth" | "api";
  label: string;
  prompts?: Array<{
    type: "text" | "select";
    key: string;
    message: string;
    placeholder?: string;
    options?: Array<{ label: string; value: string; hint?: string }>;
  }>;
}

export interface ProviderAuthAuthorization {
  url: string;
  method: "auto" | "code";
  instructions: string;
}

export interface OcAgent {
  name: string;
  description?: string;
  mode: string;
  native?: boolean;
  hidden?: boolean;
  color?: string;
  model?: { providerID: string; modelID: string };
  steps?: number;
}

export interface OcMcpStatus {
  status: "connected" | "disabled" | "failed" | "needs_auth" | "needs_client_registration" | string;
  error?: string;
}

export interface OcPermissionRequest {
  id: string;
  sessionID: string;
  permission: string;
  patterns: string[];
  metadata: Record<string, unknown>;
  always: string[];
}

export interface OcQuestionOption {
  label: string;
  description?: string;
}

export interface OcQuestionInfo {
  question: string;
  header: string;
  options: OcQuestionOption[];
  multiple?: boolean;
  custom?: boolean;
}

export interface OcQuestionRequest {
  id: string;
  sessionID: string;
  questions: OcQuestionInfo[];
}

export interface SkillEntry {
  id: string;
  name: string;
  description: string;
  filePath: string;
  preview: string;
  tags: string[];
  lineCount: number;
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
  files: Array<{ status: string; path: string; staged: boolean }>;
  diffText: string;
}

export interface TelemetrySnapshot {
  timestamp: string;
  host: {
    hostname: string;
    platform: string;
    tailscaleIp: string | null;
    studioUrlTailscale: string | null;
    cpuCount: number;
    ramUsedGb: number;
    ramTotalGb: number;
  };
  gpu: {
    name: string;
    utilizationPct: number | null;
    vramUsedMb: number | null;
    vramTotalMb: number | null;
    source: string;
  };
  lmStudio: {
    online: boolean;
    loadedModels: Array<{ id: string; sizeGb?: number; contextLength?: number }>;
  };
  rtk: {
    available: boolean;
    summary: string | null;
    savedTokens: string | null;
    savedPct: string | null;
  };
  contextMode: {
    available: boolean;
    dbCount: number;
    totalKb: number;
  };
  queue: {
    available: boolean;
    pendingCount: number;
    lastJob: { file?: string; exitCode?: number; finishedAt?: string } | null;
  };
}

export interface QuotaWindow {
  label: string;
  used: number | null;
  limit: number | null;
  remaining: number | null;
  percentUsed: number;
  unit: "percent" | "tokens" | "images" | "usd";
  resetAt: string | null;
}

export interface QuotaBalance {
  label: string;
  amount: number | null;
  currency: string;
  formatted: string;
}

export interface ProviderLocalUsage {
  messages24h: number;
  messages7d: number;
  freshInput7d: number;
  cachedRead7d: number;
  output7d: number;
  reasoning7d: number;
  cost24h: number;
  cost7d: number;
  cacheHitPct: number;
}

export interface ProviderQuotaCard {
  providerId: string;
  name: string;
  machineName: string;
  activeSubscription?: { id: string; label: string; maskedKey: string } | null;
  connected: boolean;
  authType: "api" | "oauth" | "local" | "free" | "unknown";
  plan: string | null;
  status: "live" | "local_only" | "needs_admin_key" | "error";
  note: string | null;
  billingUrl: string | null;
  balances: QuotaBalance[];
  windows: QuotaWindow[];
  loadedModels?: string[];
  localUsage: ProviderLocalUsage;
}

export interface QuotasSnapshot {
  timestamp: string;
  machineName: string;
  providers: ProviderQuotaCard[];
  totals: {
    connectedCount: number;
    cost24h: number;
    cost7d: number;
    tokens7d: number;
    cachedRead7d: number;
    cacheHitPct: number;
  };
}

export interface GoPoolKeyView {
  id: string;
  label: string;
  maskedKey: string;
  active: boolean;
  plan: string | null;
  windows: QuotaWindow[];
  note: string | null;
  exhaustedUntil: string | null;
  lastCheckedAt: string | null;
  lastError: string | null;
}

export interface GoPoolStatus {
  enabled: boolean;
  thresholdPct: number;
  activeId: string | null;
  keys: GoPoolKeyView[];
  lastRefreshAt: string | null;
  nextResetAt: string | null;
}

export interface GoPoolResponse {
  ok: boolean;
  pool: GoPoolStatus;
  reload: {
    pendingReasons: string[];
    busy: boolean;
    lastReloadAt?: number | null;
    reloadCount?: number;
  };
}

export interface SelectedModel {
  providerID: string;
  modelID: string;
}

export type InspectorTab =
  | "files"
  | "memory"
  | "review"
  | "quotas"
  | "harness"
  | "telemetry"
  | "mcp"
  | "providers";

export type HookEvent = "PreToolUse" | "PostToolUse" | "Stop";

export interface CustomHookRule {
  id: string;
  name: string;
  event: HookEvent;
  toolMatcher: string;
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

export interface WorktreeInfo {
  path: string;
  branch: string;
  head: string;
  isMain: boolean;
  isManaged: boolean;
  dirtyCount: number;
  baseBranch?: string;
}

export interface BackgroundTaskSummary {
  id: string;
  label: string;
  command: string;
  cwd: string;
  status: "running" | "completed" | "failed" | "killed";
  exitCode: number | null;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number;
  tail: string;
}

export interface OcTodoItem {
  id?: string;
  content: string;
  status: "pending" | "in_progress" | "completed" | "cancelled" | string;
  priority?: "high" | "medium" | "low" | string;
}

export interface VerifyGateReport {
  ok: boolean;
  steps: Array<{
    name: string;
    command: string;
    ok: boolean;
    exitCode: number;
    durationMs: number;
    output: string;
  }>;
}

export interface DroppedFileReadResult {
  ok: boolean;
  filename?: string;
  mime?: string;
  url?: string;
  error?: string;
}

export interface StudioDesktopBridge {
  isDesktop: boolean;
  isPortable?: boolean;
  platform: string;
  hostUrl: string;
  setHostUrl: (url: string) => Promise<void>;
  openExternal: (url: string) => Promise<void>;
  pickFolder?: (opts?: {
    title?: string;
    defaultPath?: string;
    buttonLabel?: string;
  }) => Promise<string | null>;
  getPathForFile?: (file: File) => string;
  readDroppedFile?: (pathOrUrl: string) => Promise<DroppedFileReadResult>;
}

declare global {
  interface Window {
    studioDesktop?: StudioDesktopBridge;
  }
}
