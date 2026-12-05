import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getOcApi, getStudioApi } from "./lib/api";
import {
  AUTO_COMPACT_CHANGED_EVENT,
  AutoCompactByModelMap,
  extractContextMetrics,
  extractSessionRunSettings,
  getModelKey,
  hasActiveToolCall,
  loadAutoCompactByModel,
  normalizeAutoCompactSettings,
  pickDefaultModel,
  resolveActiveVariant,
  resolveAutoCompactForModel,
  resolveSupportedVariants,
  sanitizeAutoCompactMap,
  saveAutoCompactByModel,
  shouldTriggerAutoCompact,
  STORAGE_AUTO_COMPACT_BY_MODEL,
} from "./lib/contextMetrics";
import {
  addDraftTab,
  bindSessionToActiveTab,
  closeTabInState,
  DragChatPayload,
  getActiveDragPayload,
  hasChatDragData,
  insertSessionAtInTabs,
  moveTabBetweenPanes,
  openSessionInTabs,
  PaneTabsState,
  readDragPayload,
  removeSessionFromTabs,
  reorderTabInState,
  setActiveDragPayload,
  syncTabTitlesFromSessions,
  updateActiveTabTarget,
} from "./lib/paneTabs";
import {
  abortAndWaitUntilIdle,
  dequeuePrompt,
  enqueuePrompt,
  makeQueueKey,
  PromptQueueMap,
  removeQueuedPrompt,
  shouldDispatchQueuedPrompt,
  updateQueuedPrompt,
} from "./lib/promptQueue";
import { useSessionEvents } from "./hooks/useSessionEvents";
import {
  applySubagentLiveEvent,
  buildBackgroundCancelNotice,
  collectChildSessionLabels,
} from "./lib/subagentTelemetry";
import {
  loadWatchdogMode,
  nextWatchdogMode,
  saveWatchdogMode,
  type WatchdogMode,
} from "./lib/subagentWatchdog";
import {
  appendTodosToContinuePayload,
  buildCompactionResumeParts,
  type ContinuePromptPayload,
} from "./lib/abortedResume";
import {
  AutoCompactSettings,
  AutoReviewLogEntry,
  AutoReviewRejectMode,
  AutoReviewUiState,
  ChatToolsPreset,
  CreateProjectPayload,
  FileTreeNode,
  GitDiffSummary,
  InspectorTab,
  MachineTarget,
  OcAgent,
  OcMcpStatus,
  OcMessageBundle,
  OcPermissionRequest,
  OcProviderCatalog,
  OcQuestionRequest,
  OcSession,
  OcTodoItem,
  SubagentLiveStats,
  PeerStatus,
  ProjectInfo,
  ProjectPermissionRule,
  ProviderAuthMethod,
  QuotasSnapshot,
  SelectedModel,
  SessionStatus,
  SkillEntry,
  StudioHealth,
  TelemetrySnapshot,
  TrustMode,
} from "./lib/types";
import {
  APPEARANCE_CHANGED_EVENT,
  AppearanceSettings,
  applyAppearanceToDom,
  loadAppearance,
  saveAppearance,
  STORAGE_APPEARANCE,
  STUDIO_THEMES,
} from "./lib/appearance";
import {
  loadPromptLibrary,
  PROMPT_LIBRARY_CHANGED_EVENT,
  PromptTemplate,
} from "./lib/promptLibrary";
import {
  buildExportFilename,
  downloadMarkdownFile,
  formatChatToMarkdown,
} from "./lib/chatExport";
import {
  hideProjectKey,
  loadHiddenProjects,
  makeHiddenProjectKey,
  saveHiddenProjects,
  unhideProjectKey,
} from "./lib/hiddenProjects";
import { CommandItem } from "./lib/commandPalette";
import { formatShortcut, matchesKeyOrCode } from "./lib/shortcuts";
import {
  buildAutoReviewRejectFeedback,
  extractLatestUserGoal,
  formatAutoReviewToast,
  resolveAutoReviewOutcome,
} from "./lib/autoReview";
import { filterMessagesForSession, sharedMessageCache } from "./lib/messageCache";
import { machineDirKey, Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { ChatModeControls } from "./components/ChatModeControls";
import { ModelPicker } from "./components/ModelPicker";
import { ContextReasoningPill } from "./components/ContextReasoningPill";
import { TargetPicker } from "./components/TargetPicker";
import { PaneTabBar } from "./components/PaneTabBar";
import { ImagePlus } from "lucide-react";
import { hasExternalFileDrag } from "./lib/fileDrop";
import { ChatStream } from "./components/ChatStream";
import { Composer, ComposerAttachment, ComposerHandle } from "./components/Composer";
import { SplitPane, SplitPaneTarget } from "./components/SplitPane";
import { InspectorDrawer } from "./components/InspectorDrawer";
import { SettingsModal, SettingsTab } from "./components/SettingsModal";
import { CommandPalette } from "./components/CommandPalette";
import { PromptLibraryModal } from "./components/PromptLibraryModal";
import { CreateProjectModal } from "./components/CreateProjectModal";
import { TerminalDrawer } from "./components/TerminalDrawer";
import { PlanActionBar } from "./components/PlanActionBar";
import { RewindModal, RewindScope } from "./components/RewindModal";
import { TodoTrackerBar } from "./components/TodoTrackerBar";
import {
  buildSessionCheckpoints,
  CheckpointEntry,
  evaluateClientProjectPermission,
  extractLatestPlanText,
} from "./lib/harnessHelpers";
import {
  ChatToolsSessionController,
  normalizeChatToolsPreferences,
  toChatToolsPayload,
  type ChatToolsIdentity,
} from "./lib/chatToolsSession";

const STORAGE_TARGET = "ocs.activeTarget";
const STORAGE_MODEL = "ocs.selectedModel";
const STORAGE_AGENT = "ocs.selectedAgent.v2";
const STORAGE_TRUST = "ocs.trustMode";
const STORAGE_EFFORT = "ocs.reasoningEffort";
const STORAGE_SPLIT_RATIO = "ocs.splitRatio";
const STORAGE_PRIMARY_TABS = "ocs.primaryTabs.v1";
const STORAGE_SECONDARY_TABS = "ocs.secondaryTabs.v1";

function loadStoredTabs(key: string): PaneTabsState {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "null") as Partial<PaneTabsState> | null;
    if (parsed && Array.isArray(parsed.tabs)) {
      const valid = parsed.tabs.filter(
        (t) =>
          t &&
          typeof t.id === "string" &&
          (t.machine === "local" || t.machine === "peer") &&
          typeof t.directory === "string" &&
          (t.sessionId === null || typeof t.sessionId === "string")
      );
      if (valid.length > 0) {
        const activeTabId =
          typeof parsed.activeTabId === "string" && valid.some((t) => t.id === parsed.activeTabId)
            ? parsed.activeTabId
            : valid[0].id;
        return { tabs: valid.slice(-14), activeTabId };
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return { tabs: [], activeTabId: null };
}

export default function App() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("files");

  const [splitOpen, setSplitOpen] = useState(false);
  const [splitTarget, setSplitTarget] = useState<SplitPaneTarget | null>(null);
  const [focusedPane, setFocusedPane] = useState<"primary" | "secondary">("primary");
  const [primaryTabs, setPrimaryTabs] = useState<PaneTabsState>(() =>
    loadStoredTabs(STORAGE_PRIMARY_TABS)
  );
  const [secondaryTabs, setSecondaryTabs] = useState<PaneTabsState>(() =>
    loadStoredTabs(STORAGE_SECONDARY_TABS)
  );
  const [primaryDragOver, setPrimaryDragOver] = useState(false);
  const [primaryFileDragOver, setPrimaryFileDragOver] = useState(false);
  const [splitDockDragOver, setSplitDockDragOver] = useState(false);
  const [chatDragActive, setChatDragActive] = useState(false);
  const primaryComposerRef = useRef<ComposerHandle>(null);
  const [sessionTodos, setSessionTodos] = useState<OcTodoItem[]>([]);
  const [projectPermissionRules, setProjectPermissionRules] = useState<ProjectPermissionRule[]>([]);
  const projectPermissionRulesRef = useRef<ProjectPermissionRule[]>([]);
  projectPermissionRulesRef.current = projectPermissionRules;
  const [rewindOpen, setRewindOpen] = useState(false);

  // Track global drag start/end so single-pane Split View dock hint appears ONLY during chat drags,
  // and prevent Electron/browser default navigation when dropping external files/images anywhere.
  useEffect(() => {
    const onDragStart = (e: DragEvent) => {
      if (hasChatDragData(e.dataTransfer)) {
        setChatDragActive(true);
      }
    };
    const onWindowDragOver = (e: DragEvent) => {
      if (hasExternalFileDrag(e.dataTransfer, Boolean(getActiveDragPayload()))) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      }
    };
    const onWindowDropCapture = (e: DragEvent) => {
      if (hasExternalFileDrag(e.dataTransfer, Boolean(getActiveDragPayload()))) {
        e.preventDefault();
      }
      setPrimaryFileDragOver(false);
    };
    const clearDrag = () => {
      setChatDragActive(false);
      setPrimaryDragOver(false);
      setPrimaryFileDragOver(false);
      setSplitDockDragOver(false);
      setActiveDragPayload(null);
    };
    window.addEventListener("dragstart", onDragStart, false);
    window.addEventListener("dragover", onWindowDragOver, false);
    window.addEventListener("drop", onWindowDropCapture, true);
    window.addEventListener("dragend", clearDrag, true);
    window.addEventListener("drop", clearDrag, false);
    return () => {
      window.removeEventListener("dragstart", onDragStart, false);
      window.removeEventListener("dragover", onWindowDragOver, false);
      window.removeEventListener("drop", onWindowDropCapture, true);
      window.removeEventListener("dragend", clearDrag, true);
      window.removeEventListener("drop", clearDrag, false);
    };
  }, []);
  const [splitRatio, setSplitRatio] = useState<number>(() => {
    const saved = Number.parseFloat(localStorage.getItem(STORAGE_SPLIT_RATIO) || "50");
    return Number.isFinite(saved) && saved >= 28 && saved <= 72 ? saved : 50;
  });
  const splitContainerRef = useRef<HTMLDivElement>(null);
  const draggingSplitRef = useRef(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("providers");
  const [createProjectModalMachine, setCreateProjectModalMachine] =
    useState<MachineTarget | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [autoReviewModel, setAutoReviewModel] = useState<SelectedModel | null>(null);
  const [autoReviewRejectMode, setAutoReviewRejectMode] =
    useState<AutoReviewRejectMode>("auto-reject");
  const autoReviewRejectModeRef = useRef<AutoReviewRejectMode>("auto-reject");
  autoReviewRejectModeRef.current = autoReviewRejectMode;
  const [autoReviewLog, setAutoReviewLog] = useState<AutoReviewLogEntry[]>([]);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [promptLibraryOpen, setPromptLibraryOpen] = useState(false);
  const [promptLibraryDraft, setPromptLibraryDraft] = useState("");
  const [promptTemplates, setPromptTemplates] = useState<PromptTemplate[]>(() =>
    loadPromptLibrary()
  );
  const [hiddenProjectKeys, setHiddenProjectKeys] = useState<string[]>(() =>
    loadHiddenProjects()
  );
  const [chatSearchOpen, setChatSearchOpen] = useState(false);
  const [splitChatSearchOpen, setSplitChatSearchOpen] = useState(false);
  const [splitInsertPrompt, setSplitInsertPrompt] = useState<{ id: number; text: string } | null>(
    null
  );

  const hiddenProjectKeysSet = useMemo(() => new Set(hiddenProjectKeys), [hiddenProjectKeys]);

  useEffect(() => {
    const sync = () => setPromptTemplates(loadPromptLibrary());
    window.addEventListener(PROMPT_LIBRARY_CHANGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(PROMPT_LIBRARY_CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const [localHealth, setLocalHealth] = useState<StudioHealth | null>(null);
  const [peerStatus, setPeerStatus] = useState<PeerStatus | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const [localProjectsRoot, setLocalProjectsRoot] = useState<string>("");
  const [localProjects, setLocalProjects] = useState<ProjectInfo[]>([]);
  const [peerProjectsRoot, setPeerProjectsRoot] = useState<string>("");
  const [peerProjects, setPeerProjects] = useState<ProjectInfo[]>([]);

  const [activeMachine, setActiveMachine] = useState<MachineTarget>("local");
  const [activeDirectory, setActiveDirectory] = useState<string>("");
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  const [sessionsByKey, setSessionsByKey] = useState<Record<string, OcSession[]>>({});
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [sessionStatuses, setSessionStatuses] = useState<Record<string, SessionStatus>>({});
  const [messages, setMessages] = useState<OcMessageBundle[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const primaryTabsRef = useRef(primaryTabs);
  primaryTabsRef.current = primaryTabs;
  const lastProvidersFetchRef = useRef<{ machine: MachineTarget; at: number } | null>(null);

  const [permissions, setPermissions] = useState<OcPermissionRequest[]>([]);
  const [permissionReviews, setPermissionReviews] = useState<Record<string, AutoReviewUiState>>({});
  const reviewingPermIdsRef = useRef<Set<string>>(new Set());
  const manuallyRepliedPermIdsRef = useRef<Set<string>>(new Set());
  const [questions, setQuestions] = useState<OcQuestionRequest[]>([]);

  const [catalog, setCatalog] = useState<OcProviderCatalog | null>(null);
  const [authMethods, setAuthMethods] = useState<Record<string, ProviderAuthMethod[]>>({});
  const [selectedModel, setSelectedModel] = useState<SelectedModel | null>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_MODEL);
      return raw ? (JSON.parse(raw) as SelectedModel) : null;
    } catch {
      return null;
    }
  });
  const [agents, setAgents] = useState<OcAgent[]>([]);
  const [subagentLiveById, setSubagentLiveById] = useState<Record<string, SubagentLiveStats>>({});
  const [selectedAgent, setSelectedAgent] = useState<string>(
    () => localStorage.getItem(STORAGE_AGENT) || "orchestrator"
  );
  const [trustMode, setTrustMode] = useState<TrustMode>(() => {
    const saved = localStorage.getItem(STORAGE_TRUST);
    if (saved === "full-access" || saved === "ask" || saved === "auto-review") return saved;
    return "auto-review";
  });
  const [reasoningEffort, setReasoningEffort] = useState<string>(
    () => localStorage.getItem(STORAGE_EFFORT) || "auto"
  );
  const [appearance, setAppearance] = useState<AppearanceSettings>(() => loadAppearance());

  useEffect(() => {
    applyAppearanceToDom(appearance);
  }, [appearance]);

  useEffect(() => {
    const syncAppearance = () => {
      const next = loadAppearance();
      setAppearance(next);
      applyAppearanceToDom(next);
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_APPEARANCE) syncAppearance();
    };
    window.addEventListener(APPEARANCE_CHANGED_EVENT, syncAppearance);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(APPEARANCE_CHANGED_EVENT, syncAppearance);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const handleChangeAppearance = useCallback((next: AppearanceSettings) => {
    const saved = saveAppearance(next);
    setAppearance(saved);
  }, []);

  const [localAutoCompactByModel, setLocalAutoCompactByModel] = useState<AutoCompactByModelMap>(
    () => loadAutoCompactByModel()
  );
  const [sessionAutoCompactByModel, setSessionAutoCompactByModel] =
    useState<AutoCompactByModelMap>({});
  const [legacySessionAutoCompact, setLegacySessionAutoCompact] = useState<{
    model?: SelectedModel | null;
    autoCompact?: AutoCompactSettings;
  } | null>(null);

  useEffect(() => {
    const syncLocalMap = () => setLocalAutoCompactByModel(loadAutoCompactByModel());
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_AUTO_COMPACT_BY_MODEL) syncLocalMap();
    };
    window.addEventListener(AUTO_COMPACT_CHANGED_EVENT, syncLocalMap);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(AUTO_COMPACT_CHANGED_EVENT, syncLocalMap);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  const autoCompact = useMemo(
    () =>
      resolveAutoCompactForModel({
        model: selectedModel,
        sessionByModel: sessionAutoCompactByModel,
        localByModel: localAutoCompactByModel,
        legacySessionAutoCompact: legacySessionAutoCompact?.autoCompact,
        legacySessionModel: legacySessionAutoCompact?.model,
      }),
    [selectedModel, sessionAutoCompactByModel, localAutoCompactByModel, legacySessionAutoCompact]
  );
  const lastSyncedSessionMsgRef = useRef<string | null>(null);
  const lastPrefsUpdatedAtRef = useRef<number>(0);
  const catalogRef = useRef<OcProviderCatalog | null>(null);
  catalogRef.current = catalog;
  const agentsRef = useRef<OcAgent[]>([]);
  agentsRef.current = agents;
  const lastAutoCompactedKeyRef = useRef<string | null>(null);
  const lastAutoCompactAtRef = useRef<number>(0);
  const compactingInFlightRef = useRef<boolean>(false);
  const pendingAutoResumeRef = useRef<{
    machine: MachineTarget;
    directory: string;
    sessionId: string;
    model: SelectedModel;
    agent: string;
    variant?: string;
  } | null>(null);

  const [mcpMap, setMcpMap] = useState<Record<string, OcMcpStatus>>({});
  const [lastAbortedSessionId, setLastAbortedSessionId] = useState<string | null>(null);
  const [watchdogMode, setWatchdogMode] = useState<WatchdogMode>(() => loadWatchdogMode());
  const [skills, setSkills] = useState<SkillEntry[]>([]);
  const [fileTree, setFileTree] = useState<FileTreeNode[]>([]);
  const [projectFilesFlat, setProjectFilesFlat] = useState<string[]>([]);
  const [gitDiff, setGitDiff] = useState<GitDiffSummary | null>(null);
  const [filesLoading, setFilesLoading] = useState(false);

  const [telemetry, setTelemetry] = useState<TelemetrySnapshot | null>(null);
  const [telemetryLoading, setTelemetryLoading] = useState(false);
  const [localQuotas, setLocalQuotas] = useState<QuotasSnapshot | null>(null);
  const [peerQuotas, setPeerQuotas] = useState<QuotasSnapshot | null>(null);
  const [quotasLoading, setQuotasLoading] = useState(false);

  const [composerText, setComposerText] = useState("");
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [compactingState, setCompactingState] = useState<{
    sessionId: string;
    fromTokens: number;
    willAutoResume: boolean;
  } | null>(null);
  const [queuedPromptsBySession, setQueuedPromptsBySession] = useState<PromptQueueMap>({});
  const [pausedQueueKeys, setPausedQueueKeys] = useState<Record<string, boolean>>({});
  const [isEditingQueued, setIsEditingQueued] = useState(false);
  const dispatchingQueueRef = useRef(false);
  const activeSessionIdRef = useRef<string | null>(null);
  activeSessionIdRef.current = activeSessionId;
  const activeMachineRef = useRef<MachineTarget>("local");
  activeMachineRef.current = activeMachine;
  const activeDirRef = useRef<string>("");
  activeDirRef.current = activeDirectory;
  const trustModeRef = useRef<TrustMode>(trustMode);
  trustModeRef.current = trustMode;
  const messagesRef = useRef<OcMessageBundle[]>(messages);
  messagesRef.current = messages;
  const selectedModelRef = useRef<SelectedModel | null>(selectedModel);
  selectedModelRef.current = selectedModel;
  // Per-chat Tools (MCP/group) filters. Bound to machine+directory+session during
  // render so switching chats resolves to `all` before any send can run.
  const toolsControllerRef = useRef(new ChatToolsSessionController());
  const [, setToolsRevision] = useState(0);
  const bumpTools = useCallback(() => setToolsRevision((v) => v + 1), []);
  // Tools identity uses the same directory resolution as sends (an empty active dir falls
  // back to the machine's projects root). Kept tools-only so unrelated features never
  // inherit this fallback via the global activeDirRef.
  const activeToolsDirectory =
    activeDirectory || (activeMachine === "peer" ? peerProjectsRoot : localProjectsRoot);
  const activeToolsDirRef = useRef(activeToolsDirectory);
  activeToolsDirRef.current = activeToolsDirectory;
  // Stable id of the MAIN pane's active tab. The controller only consults this for
  // null-session drafts, so two "New chat" tabs in one directory keep separate filters.
  const activeToolsDraftKey = primaryTabs.activeTabId ?? undefined;
  const activeToolsDraftKeyRef = useRef(activeToolsDraftKey);
  activeToolsDraftKeyRef.current = activeToolsDraftKey;
  const activeToolsIdentity: ChatToolsIdentity = {
    machine: activeMachine,
    directory: activeToolsDirectory,
    sessionId: activeSessionId,
    ...(activeSessionId === null && activeToolsDraftKey
      ? { draftKey: activeToolsDraftKey }
      : {}),
  };
  const activeToolsPreferences = toolsControllerRef.current.bind(activeToolsIdentity);
  const activeToolsCatalog = toolsControllerRef.current.catalogFor({
    machine: activeMachine,
    directory: activeToolsDirectory,
  });

  const localMachineName =
    localHealth?.machineName || (localHealth?.platform === "darwin" ? "Mac" : "This PC");
  const localPlatform = localHealth?.platform || "win32";
  const activeMachineName =
    activeMachine === "peer" ? peerStatus?.name || "Remote" : localMachineName;
  const activeMachineIsMac =
    activeMachine === "peer"
      ? peerStatus?.platform === "darwin" || /mac/i.test(peerStatus?.name || "")
      : localPlatform === "darwin";

  const activeProjectsRoot =
    activeMachine === "peer" ? peerProjectsRoot : localProjectsRoot;

  const activeProject = useMemo(() => {
    const list = activeMachine === "peer" ? peerProjects : localProjects;
    return list.find((p) => p.path === activeDirectory) || null;
  }, [activeMachine, peerProjects, localProjects, activeDirectory]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((cur) => (cur === msg ? null : cur));
    }, 3600);
  }, []);

  const openSettings = useCallback((tab: SettingsTab = "providers") => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);

  const loadSessionsFor = useCallback(
    async (machine: MachineTarget, dir: string): Promise<OcSession[]> => {
      if (!dir) return [];
      try {
        const list = await getOcApi(machine).listSessions(dir);
        const key = machineDirKey(machine, dir);
        setSessionsByKey((prev) => ({ ...prev, [key]: list }));
        return list;
      } catch {
        return [];
      }
    },
    []
  );

  const refreshPeerMachine = useCallback(async () => {
    try {
      const pStatus = await getStudioApi("local").getPeerStatus();
      setPeerStatus(pStatus);
      if (pStatus.online) {
        const pProj = await getStudioApi("peer").listProjects();
        setPeerProjectsRoot(pProj.root);
        setPeerProjects(pProj.projects);
        // Preload peer General Chats + top 3 remote projects
        void Promise.all([
          loadSessionsFor("peer", pProj.root),
          ...pProj.projects.slice(0, 3).map((p) => loadSessionsFor("peer", p.path)),
        ]);
      } else {
        setPeerProjects([]);
      }
    } catch {
      // ignore
    }
  }, [loadSessionsFor]);

  // Initial bootstrap: load local host + bidirectional peer host
  useEffect(() => {
    void (async () => {
      try {
        const localStudio = getStudioApi("local");
        const [h, projRes, pStatus] = await Promise.all([
          localStudio.getHealth(),
          localStudio.listProjects(),
          localStudio.getPeerStatus().catch(() => null),
        ]);
        setLocalHealth(h);
        setLocalProjectsRoot(projRes.root);
        setLocalProjects(projRes.projects);
        setPeerStatus(pStatus);

        let remoteProjs: ProjectInfo[] = [];
        let remoteRoot = "";
        if (pStatus?.online) {
          try {
            const pProj = await getStudioApi("peer").listProjects();
            remoteProjs = pProj.projects;
            remoteRoot = pProj.root;
            setPeerProjectsRoot(remoteRoot);
            setPeerProjects(remoteProjs);
          } catch {
            // peer went offline mid-flight
          }
        }

        // Restore last active machine + directory if still valid
        let initMachine: MachineTarget = "local";
        let initDir = projRes.projects[0]?.path || projRes.root;
        try {
          const saved = JSON.parse(localStorage.getItem(STORAGE_TARGET) || "null") as {
            machine?: MachineTarget;
            dir?: string;
          } | null;
          if (saved?.machine === "peer" && pStatus?.online && saved.dir) {
            if (saved.dir === remoteRoot || remoteProjs.some((p) => p.path === saved.dir)) {
              initMachine = "peer";
              initDir = saved.dir;
            }
          } else if (saved?.machine === "local" && saved.dir) {
            if (saved.dir === projRes.root || projRes.projects.some((p) => p.path === saved.dir)) {
              initMachine = "local";
              initDir = saved.dir;
            }
          }
        } catch {
          // ignore
        }

        setActiveMachine(initMachine);
        setActiveDirectory(initDir);
        if (initDir !== projRes.root && initDir !== remoteRoot) {
          setExpandedKeys((prev) => ({
            ...prev,
            [machineDirKey(initMachine, initDir)]: true,
          }));
        }

        // Preload local General Chats + peer General Chats + top projects on both machines
        const tasks: Array<Promise<unknown>> = [
          loadSessionsFor("local", projRes.root),
          ...(remoteRoot ? [loadSessionsFor("peer", remoteRoot)] : []),
          ...projRes.projects.slice(0, 4).map((p) => loadSessionsFor("local", p.path)),
          ...remoteProjs.slice(0, 3).map((p) => loadSessionsFor("peer", p.path)),
        ];
        void Promise.all(tasks);
      } catch (err) {
        showToast(err instanceof Error ? err.message : "Failed to connect to Studio Gateway");
      }
    })();
  }, [showToast, loadSessionsFor]);

  // Periodic peer heartbeat check (every 20s)
  useEffect(() => {
    const id = setInterval(() => {
      void refreshPeerMachine();
    }, 20000);
    return () => clearInterval(id);
  }, [refreshPeerMachine]);

  const refreshProviders = useCallback(async () => {
    const dir = activeDirectory || activeProjectsRoot || undefined;
    const oc = getOcApi(activeMachine);
    try {
      let prov = await oc.listProviders(dir).catch(() => null);
      // If a directory-scoped lookup failed or returned empty (e.g. brand-new install
      // or stale project path), fall back once to the global unscoped /provider endpoint.
      if ((!prov || !Array.isArray(prov.all) || prov.all.length === 0) && dir) {
        prov = await oc.listProviders(undefined).catch(() => null);
      }
      if (!prov || !Array.isArray(prov.all)) return;

      const methods = await oc
        .listProviderAuthMethods(dir)
        .catch(() => (dir ? oc.listProviderAuthMethods(undefined).catch(() => ({})) : {}));
      setCatalog(prov);
      setAuthMethods(methods);

      setSelectedModel((prev) => {
        if (prev) {
          const exists = prov.all.some(
            (p) => p.id === prev.providerID && Boolean(p.models?.[prev.modelID])
          );
          if (exists) return prev;
        }
        return pickDefaultModel(prov) || prev;
      });
    } catch {
      // Engine may be restarting
    }
  }, [activeMachine, activeDirectory, activeProjectsRoot]);

  const refreshProjectFilesAndDiff = useCallback(
    async (machine: MachineTarget, dir: string) => {
      const root = machine === "peer" ? peerProjectsRoot : localProjectsRoot;
      if (!dir || dir === root) {
        setFileTree([]);
        setProjectFilesFlat([]);
        setGitDiff(null);
        return;
      }
      setFilesLoading(true);
      try {
        const st = getStudioApi(machine);
        const [treeRes, diffRes] = await Promise.all([
          st.getFilesTree(dir, 3),
          st.getGitDiff(dir),
        ]);
        setFileTree(treeRes.tree);
        setProjectFilesFlat(treeRes.flat);
        setGitDiff(diffRes);
      } catch {
        // ignore
      } finally {
        setFilesLoading(false);
      }
    },
    [localProjectsRoot, peerProjectsRoot]
  );

  const refreshMcpSkillsTelemetry = useCallback(async (machine: MachineTarget, dir: string) => {
    const oc = getOcApi(machine);
    const st = getStudioApi(machine);
    const fetchMcp = async () => {
      try {
        return await oc.listMcp(dir);
      } catch {
        // NEVER call /instance/dispose here: in OpenCode 1.19.6 it cancels every
        // running session in that directory (killing live subagents). Retry instead.
        await new Promise((resolve) => setTimeout(resolve, 400));
        return await oc.listMcp(dir).catch(() => ({}));
      }
    };
    try {
      const [mcpRes, agentsRes, skillsRes, telRes] = await Promise.all([
        fetchMcp(),
        oc.listAgents(dir).catch(() => []),
        st.listSkills().catch(() => ({ skills: [] as SkillEntry[] })),
        st.getTelemetry().catch(() => null),
      ]);
      setMcpMap(mcpRes);
      setAgents(agentsRes);
      setSkills(skillsRes.skills);
      if (telRes) setTelemetry(telRes);
    } catch {
      // ignore
    }
  }, []);

  const refreshQuotas = useCallback(
    async (force = false) => {
      setQuotasLoading(true);
      try {
        const [loc, peer] = await Promise.all([
          getStudioApi("local")
            .getQuotas(force)
            .catch(() => null),
          peerStatus?.online
            ? getStudioApi("peer")
                .getQuotas(force)
                .catch(() => null)
            : Promise.resolve(null),
        ]);
        if (loc) setLocalQuotas(loc);
        setPeerQuotas(peer);
      } finally {
        setQuotasLoading(false);
      }
    },
    [peerStatus?.online]
  );

  // Refresh live quotas when the Quotas inspector tab is visible
  useEffect(() => {
    if (!inspectorOpen || inspectorTab !== "quotas") return;
    void refreshQuotas(false);
    const id = setInterval(() => {
      void refreshQuotas(false);
    }, 60_000);
    return () => clearInterval(id);
  }, [inspectorOpen, inspectorTab, refreshQuotas]);

  // Periodic telemetry refresh when visible
  useEffect(() => {
    const visible =
      (inspectorOpen && inspectorTab === "telemetry") ||
      (settingsOpen && settingsTab === "telemetry");
    if (!visible) return;
    const id = setInterval(() => {
      getStudioApi(activeMachine)
        .getTelemetry()
        .then(setTelemetry)
        .catch(() => {});
    }, 8000);
    return () => clearInterval(id);
  }, [activeMachine, inspectorOpen, inspectorTab, settingsOpen, settingsTab]);

  // Auto-retry loading provider catalog on cold startup until providers appear
  // (e.g. first launch on a clean Windows PC while OpenCode warms up models.dev).
  // Runs even before any project directory exists so a brand-new install always populates models.
  useEffect(() => {
    if (catalog && catalog.all.length > 0) return;
    const id = setInterval(() => {
      void refreshProviders();
    }, 3_000);
    return () => clearInterval(id);
  }, [catalog, refreshProviders]);

  // Keep local LM Studio context window & loaded models fresh automatically when using lmstudio
  useEffect(() => {
    if (selectedModel?.providerID !== "lmstudio") return;
    const id = setInterval(() => {
      void refreshProviders();
    }, 15_000);
    return () => clearInterval(id);
  }, [selectedModel?.providerID, refreshProviders]);

  // Reload scoped workspace data whenever activeMachine or activeDirectory changes.
  // Deferred slightly (120ms) and cancellable so high-priority `listMessages` gets the
  // browser HTTP/1.1 connection pool first and rapid tab switching never triggers a network storm
  // or overwrites the user's newly selected tab/draft with stale responses.
  useEffect(() => {
    if (!activeDirectory) return;
    localStorage.setItem(
      STORAGE_TARGET,
      JSON.stringify({ machine: activeMachine, dir: activeDirectory })
    );
    let cancelled = false;
    const machine = activeMachine;
    const dir = activeDirectory;
    const oc = getOcApi(machine);

    const timer = window.setTimeout(() => {
      if (cancelled) return;

      void (async () => {
        const [sessList, statusMap, permList, qList] = await Promise.all([
          loadSessionsFor(machine, dir),
          oc.getSessionStatuses(dir).catch(() => ({})),
          oc.listPermissions(dir).catch(() => []),
          oc.listQuestions(dir).catch(() => []),
        ]);
        if (cancelled) return;
        setSessionStatuses((prev) => ({ ...prev, ...statusMap }));
        setPermissions(permList);
        setQuestions(qList);

        // Only auto-pick latest session on initial empty boot (never hijack an explicit tab
        // or a "New chat" draft tab whose sessionId is intentionally null).
        setActiveSessionId((cur) => {
          if (cur) return cur;
          const activeTab = primaryTabsRef.current.tabs.find(
            (t) => t.id === primaryTabsRef.current.activeTabId
          );
          if (activeTab && activeTab.machine === machine && activeTab.directory === dir) {
            return cur;
          }
          const top = sessList
            .filter((s) => !s.parentID)
            .sort((a, b) => (b.time?.updated || 0) - (a.time?.updated || 0));
          return top[0]?.id || null;
        });
      })();

      const lastProv = lastProvidersFetchRef.current;
      if (!lastProv || lastProv.machine !== machine || Date.now() - lastProv.at > 30_000) {
        lastProvidersFetchRef.current = { machine, at: Date.now() };
        void refreshProviders();
      }
      void refreshMcpSkillsTelemetry(machine, dir);
      void refreshProjectFilesAndDiff(machine, dir);
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    activeMachine,
    activeDirectory,
    loadSessionsFor,
    refreshProviders,
    refreshMcpSkillsTelemetry,
    refreshProjectFilesAndDiff,
  ]);

  // Load messages for active session with instant LRU cache + AbortController cancellation
  useEffect(() => {
    if (!activeDirectory || !activeSessionId) {
      setMessages([]);
      setMessagesLoading(false);
      return;
    }
    const machine = activeMachine;
    const dir = activeDirectory;
    const sid = activeSessionId;

    const cached = sharedMessageCache.get(machine, dir, sid);
    if (cached) {
      setMessages(cached);
      setMessagesLoading(false);
    } else {
      setMessages([]);
      setMessagesLoading(true);
    }

    let cancelled = false;
    const controller = new AbortController();
    getOcApi(machine)
      .listMessages(dir, sid, { signal: controller.signal })
      .then((list) => {
        if (cancelled) return;
        sharedMessageCache.set(machine, dir, sid, list);
        setMessages(list);
        setMessagesLoading(false);
      })
      .catch((err) => {
        if (cancelled || (err instanceof Error && err.name === "AbortError")) return;
        if (!cached) setMessages([]);
        setMessagesLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [activeMachine, activeDirectory, activeSessionId]);

  // Live SSE event stream routed through the pure, unit-tested applyOpenCodeEvent reducer
  useSessionEvents({
    machine: activeMachine,
    directory: activeDirectory,
    trustMode,
    state: {
      sessionsByKey,
      activeSessionId,
      sessionStatuses,
      messages,
      permissions,
      questions,
    },
    onApplyState: (next) => {
      if (next.sessionsByKey !== sessionsByKey) setSessionsByKey(next.sessionsByKey);
      if (next.activeSessionId !== activeSessionId) setActiveSessionId(next.activeSessionId);
      if (next.sessionStatuses !== sessionStatuses) setSessionStatuses(next.sessionStatuses);
      if (next.messages !== messages) {
        setMessages(next.messages);
        if (activeDirRef.current && next.activeSessionId) {
          sharedMessageCache.set(
            activeMachineRef.current,
            activeDirRef.current,
            next.activeSessionId,
            next.messages
          );
        }
      }
      if (next.permissions !== permissions) setPermissions(next.permissions);
      if (next.questions !== questions) setQuestions(next.questions);
    },
    onRawEvent: (evt) => {
      setSubagentLiveById((prev) =>
        applySubagentLiveEvent(prev, evt, activeSessionIdRef.current)
      );
      if (evt.type === "todo.updated" && evt.properties) {
        const props = evt.properties as { sessionID?: string; todos?: OcTodoItem[] };
        if (
          (!props.sessionID || props.sessionID === activeSessionIdRef.current) &&
          Array.isArray(props.todos)
        ) {
          setSessionTodos(props.todos);
        }
      }
      if (evt.type === "permission.asked" && evt.properties) {
        const perm = evt.properties as unknown as OcPermissionRequest;
        const dir = activeDirRef.current;
        const mach = activeMachineRef.current;
        if (perm?.id && dir && projectPermissionRulesRef.current.length > 0) {
          const hit = evaluateClientProjectPermission(
            projectPermissionRulesRef.current,
            perm.permission,
            perm.patterns || []
          );
          if (hit?.action === "allow") {
            manuallyRepliedPermIdsRef.current.add(perm.id);
            void getOcApi(mach)
              .replyPermission(dir, perm.id, "once")
              .then(() => {
                setPermissions((prev) => prev.filter((p) => p.id !== perm.id));
                showToast(`Auto-allowed by project rule: ${hit.rule.permission}(${hit.rule.pattern})`);
              })
              .catch(() => {});
          } else if (hit?.action === "deny") {
            manuallyRepliedPermIdsRef.current.add(perm.id);
            const msg = `Blocked by project rule: deny ${hit.rule.permission}(${hit.rule.pattern})`;
            void getOcApi(mach)
              .replyPermission(dir, perm.id, "reject", msg)
              .then(() => {
                setPermissions((prev) => prev.filter((p) => p.id !== perm.id));
                showToast(msg);
              })
              .catch(() => {});
          }
        }
      }
    },
    onSseConnectedChange: setSseConnected,
    onRefreshDiff: (m, d) => void refreshProjectFilesAndDiff(m, d),
    onRefreshMessages: (m, d, sid) => {
      void getOcApi(m)
        .listMessages(d, sid)
        .then((list) => {
          sharedMessageCache.set(m, d, sid, list);
          if (
            activeMachineRef.current === m &&
            activeDirRef.current === d &&
            activeSessionIdRef.current === sid
          ) {
            setMessages(list);
            setMessagesLoading(false);
          }
        })
        .catch(() => {});
    },
    onAutoApprovePermission: (m, d, permId) => {
      void getOcApi(m).replyPermission(d, permId, "always").catch(() => {});
    },
    onAutoReviewPermission: (m, d, perm) => {
      void handleAutoReviewPermission(m, d, perm);
    },
  });

  const handleAutoReviewPermission = useCallback(
    async (machine: MachineTarget, dir: string, perm: OcPermissionRequest) => {
      if (!perm?.id || !dir) return;
      if (reviewingPermIdsRef.current.has(perm.id) || manuallyRepliedPermIdsRef.current.has(perm.id)) {
        return;
      }
      reviewingPermIdsRef.current.add(perm.id);
      setPermissionReviews((prev) => ({
        ...prev,
        [perm.id]: { status: "reviewing" },
      }));

      try {
        const userGoal = extractLatestUserGoal(messagesRef.current);
        const verdict = await getStudioApi(machine).autoReviewPermission({
          permission: perm.permission,
          patterns: perm.patterns || [],
          metadata: perm.metadata || {},
          directory: dir,
          sessionID: perm.sessionID,
          userGoal,
          model: selectedModelRef.current,
        });

        // If user already manually replied or switched modes while subagent was running, ignore late verdict
        if (manuallyRepliedPermIdsRef.current.has(perm.id)) return;
        if (trustModeRef.current !== "auto-review") return;

        const rejectMode = autoReviewRejectModeRef.current;
        const resolved = resolveAutoReviewOutcome(verdict, rejectMode);

        if (resolved.action === "approve") {
          await getOcApi(machine).replyPermission(dir, perm.id, "once");
          setPermissions((prev) => prev.filter((p) => p.id !== perm.id));
          setPermissionReviews((prev) => {
            const next = { ...prev };
            delete next[perm.id];
            return next;
          });
          showToast(formatAutoReviewToast(perm, verdict, rejectMode));
        } else if (resolved.action === "reject") {
          await getOcApi(machine).replyPermission(dir, perm.id, "reject", resolved.feedback);
          setPermissions((prev) => prev.filter((p) => p.id !== perm.id));
          setPermissionReviews((prev) => {
            const next = { ...prev };
            delete next[perm.id];
            return next;
          });
          showToast(formatAutoReviewToast(perm, verdict, rejectMode));
        } else {
          setPermissionReviews((prev) => ({
            ...prev,
            [perm.id]: {
              status: "escalated",
              risk: verdict.risk,
              reason: verdict.reason,
              model: verdict.model,
              durationMs: verdict.durationMs,
            },
          }));
        }
      } catch {
        if (manuallyRepliedPermIdsRef.current.has(perm.id)) return;
        if (
          trustModeRef.current === "auto-review" &&
          autoReviewRejectModeRef.current === "auto-reject"
        ) {
          const reason = "Auto-Review subagent was unavailable to verify this action";
          await getOcApi(machine)
            .replyPermission(dir, perm.id, "reject", buildAutoReviewRejectFeedback(reason))
            .catch(() => {});
          setPermissions((prev) => prev.filter((p) => p.id !== perm.id));
          setPermissionReviews((prev) => {
            const next = { ...prev };
            delete next[perm.id];
            return next;
          });
          showToast(`Auto-Review cancelled (${perm.permission}): ${reason}`);
        } else {
          setPermissionReviews((prev) => ({
            ...prev,
            [perm.id]: {
              status: "escalated",
              risk: "medium",
              reason: "Auto-Review subagent unreachable — please confirm manually",
            },
          }));
        }
      } finally {
        reviewingPermIdsRef.current.delete(perm.id);
        void refreshAutoReviewLog();
      }
    },
    [showToast]
  );

  const refreshAutoReviewLog = useCallback(async () => {
    try {
      const res = await getStudioApi(activeMachineRef.current).getAutoReviewLog();
      setAutoReviewLog(res.entries || []);
    } catch {
      // ignore
    }
  }, []);

  const handleChangeAutoReviewModel = useCallback(
    async (model: SelectedModel | null) => {
      try {
        const res = await getStudioApi(activeMachineRef.current).saveAutoReviewConfig({ model });
        setAutoReviewModel(res.model);
        showToast(
          res.model
            ? `Auto-Review model: ${res.model.providerID}/${res.model.modelID}`
            : "Auto-Review model: Auto (active chat model)"
        );
      } catch (e) {
        showToast(e instanceof Error ? e.message : "Failed to save Auto-Review model");
      }
    },
    [showToast]
  );

  const handleChangeAutoReviewRejectMode = useCallback(
    async (rejectMode: AutoReviewRejectMode) => {
      try {
        const res = await getStudioApi(activeMachineRef.current).saveAutoReviewConfig({
          rejectMode,
        });
        setAutoReviewRejectMode(res.rejectMode);
        showToast(
          res.rejectMode === "auto-reject"
            ? "Auto-Review: Auto-Cancel & Continue (autonomous mode)"
            : "Auto-Review: Pause & Ask Me on escalated actions"
        );
      } catch (e) {
        showToast(e instanceof Error ? e.message : "Failed to save Auto-Review mode");
      }
    },
    [showToast]
  );

  const handleClearAutoReviewLog = useCallback(async () => {
    try {
      await getStudioApi(activeMachineRef.current).clearAutoReviewLog();
      setAutoReviewLog([]);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const api = getStudioApi(activeMachine);
    void Promise.all([
      api
        .getAutoReviewConfig()
        .catch(() => ({ model: null, rejectMode: "auto-reject" as AutoReviewRejectMode })),
      api.getAutoReviewLog().catch(() => ({ entries: [] })),
    ]).then(([cfgRes, logRes]) => {
      if (!alive) return;
      setAutoReviewModel(cfgRes.model || null);
      setAutoReviewRejectMode(cfgRes.rejectMode === "escalate" ? "escalate" : "auto-reject");
      setAutoReviewLog(logRes.entries || []);
    });
    return () => {
      alive = false;
    };
  }, [activeMachine]);

  const handleChangeTrustMode = useCallback(
    async (mode: TrustMode) => {
      setTrustMode(mode);
      localStorage.setItem(STORAGE_TRUST, mode);
      const dir = activeDirRef.current;
      const machine = activeMachineRef.current;
      // Per-chat trust: stored in this chat's session prefs; the gateway auto-approves
      // Full Access for this chat only (no project-wide PATCH /config anymore).
      const trustSid = activeSessionIdRef.current;
      if (trustSid) {
        lastPrefsUpdatedAtRef.current = Math.max(lastPrefsUpdatedAtRef.current, Date.now() + 500);
        void getStudioApi(machine)
          .saveSessionPrefs({ sessionId: trustSid, trustMode: mode })
          .catch(() => {});
      }
      if (dir) {
        // If switching to Full Access while pending permissions exist, auto-approve them
        if (mode === "full-access" && permissions.length > 0) {
          for (const p of permissions) {
            manuallyRepliedPermIdsRef.current.add(p.id);
            void getOcApi(machine).replyPermission(dir, p.id, "always").catch(() => {});
          }
          setPermissions([]);
          setPermissionReviews({});
        } else if (mode === "auto-review" && permissions.length > 0) {
          for (const p of permissions) {
            void handleAutoReviewPermission(machine, dir, p);
          }
        }
      }
      showToast(
        mode === "full-access"
          ? "Trust Mode: Full Access (autonomous execution)"
          : mode === "auto-review"
            ? "Trust Mode: Auto-Review (AI subagent reviews edits & commands)"
            : "Trust Mode: Ask (manual confirmation for edits & shell commands)"
      );
    },
    [permissions, showToast, handleAutoReviewPermission]
  );

  const createSessionInDir = useCallback(
    async (machine: MachineTarget, dir: string) => {
      if (!dir) return;
      try {
        setActiveMachine(machine);
        setActiveDirectory(dir);
        const created = await getOcApi(machine).createSession(dir, {
          trustMode: trustModeRef.current,
        });
        const key = machineDirKey(machine, dir);
        setSessionsByKey((prev) => ({
          ...prev,
          [key]: [created, ...(prev[key] || []).filter((s) => s.id !== created.id)],
        }));
        setActiveSessionId(created.id);
        setMessages([]);
      } catch (e) {
        showToast(e instanceof Error ? e.message : "Failed to create chat");
      }
    },
    [showToast]
  );

  const findSessionTitle = useCallback(
    (machine: MachineTarget, dir: string, sessionId: string | null): string => {
      if (!sessionId) return "New chat";
      const list = sessionsByKey[machineDirKey(machine, dir)] || [];
      const found = list.find((s) => s.id === sessionId);
      return found?.title?.trim() || `Chat ${sessionId.slice(0, 6)}`;
    },
    [sessionsByKey]
  );

  // Persist primary & secondary pane tab strips
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_PRIMARY_TABS, JSON.stringify(primaryTabs));
    } catch {
      // ignore
    }
  }, [primaryTabs]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SECONDARY_TABS, JSON.stringify(secondaryTabs));
    } catch {
      // ignore
    }
  }, [secondaryTabs]);

  // Keep all tab titles live-synced with OpenCode session titles
  useEffect(() => {
    setPrimaryTabs((prev) => {
      const nextTabs = syncTabTitlesFromSessions(prev.tabs, sessionsByKey);
      return nextTabs === prev.tabs ? prev : { ...prev, tabs: nextTabs };
    });
    setSecondaryTabs((prev) => {
      const nextTabs = syncTabTitlesFromSessions(prev.tabs, sessionsByKey);
      return nextTabs === prev.tabs ? prev : { ...prev, tabs: nextTabs };
    });
  }, [sessionsByKey]);

  // Ensure primary pane always has an active tab synchronized with (activeMachine, activeDirectory, activeSessionId)
  useEffect(() => {
    if (!activeDirectory) return;
    setPrimaryTabs((prev) => {
      const active = prev.tabs.find((t) => t.id === prev.activeTabId);
      if (
        active &&
        active.machine === activeMachine &&
        active.directory === activeDirectory &&
        active.sessionId === activeSessionId
      ) {
        return prev;
      }
      if (activeSessionId) {
        return openSessionInTabs(prev, {
          machine: activeMachine,
          directory: activeDirectory,
          sessionId: activeSessionId,
          title: findSessionTitle(activeMachine, activeDirectory, activeSessionId),
        });
      }
      if (prev.tabs.length === 0) {
        return addDraftTab(prev, activeMachine, activeDirectory, "New chat");
      }
      return prev;
    });
  }, [activeMachine, activeDirectory, activeSessionId, findSessionTitle]);

  // Ensure secondary pane always has an active tab synchronized with splitTarget
  useEffect(() => {
    if (!splitTarget || !splitTarget.directory) return;
    setSecondaryTabs((prev) => {
      const active = prev.tabs.find((t) => t.id === prev.activeTabId);
      if (
        active &&
        active.machine === splitTarget.machine &&
        active.directory === splitTarget.directory &&
        active.sessionId === splitTarget.sessionId
      ) {
        return prev;
      }
      if (splitTarget.sessionId) {
        return openSessionInTabs(prev, {
          machine: splitTarget.machine,
          directory: splitTarget.directory,
          sessionId: splitTarget.sessionId,
          title: findSessionTitle(
            splitTarget.machine,
            splitTarget.directory,
            splitTarget.sessionId
          ),
        });
      }
      if (prev.tabs.length === 0) {
        return addDraftTab(prev, splitTarget.machine, splitTarget.directory, "New chat");
      }
      return prev;
    });
  }, [splitTarget, findSessionTitle]);

  const selectPrimaryTab = useCallback(
    (tabId: string) => {
      const tab = primaryTabsRef.current.tabs.find((t) => t.id === tabId);
      if (!tab) return;
      setPrimaryTabs((prev) => ({ ...prev, activeTabId: tabId }));
      setActiveMachine(tab.machine);
      setActiveDirectory(tab.directory);
      setActiveSessionId(tab.sessionId);
      if (!tab.sessionId) {
        setMessages([]);
        setMessagesLoading(false);
      } else {
        const cached = sharedMessageCache.get(tab.machine, tab.directory, tab.sessionId);
        if (cached) {
          setMessages(cached);
          setMessagesLoading(false);
        } else {
          setMessages([]);
          setMessagesLoading(true);
        }
      }
      setFocusedPane("primary");
    },
    []
  );

  const newPrimaryTab = useCallback(() => {
    const dir = activeDirRef.current || localProjectsRoot;
    const machine = activeMachineRef.current;
    if (!dir) return;
    setPrimaryTabs((prev) => addDraftTab(prev, machine, dir, "New chat"));
    setActiveMachine(machine);
    setActiveDirectory(dir);
    setActiveSessionId(null);
    setMessages([]);
    setFocusedPane("primary");
  }, [localProjectsRoot]);

  const closePrimaryTab = useCallback(
    (tabId: string) => {
      setPrimaryTabs((prev) => {
        const next = closeTabInState(prev, tabId);
        if (next.tabs.length === 0) {
          const dir = activeDirRef.current || localProjectsRoot;
          const machine = activeMachineRef.current;
          setActiveSessionId(null);
          setMessages([]);
          return dir ? addDraftTab(next, machine, dir, "New chat") : next;
        }
        const nextActive = next.tabs.find((t) => t.id === next.activeTabId);
        if (nextActive && prev.activeTabId === tabId) {
          setActiveMachine(nextActive.machine);
          setActiveDirectory(nextActive.directory);
          setActiveSessionId(nextActive.sessionId);
          if (!nextActive.sessionId) setMessages([]);
        }
        return next;
      });
    },
    [localProjectsRoot]
  );

  const selectSecondaryTab = useCallback(
    (tabId: string) => {
      const tab = secondaryTabs.tabs.find((t) => t.id === tabId);
      if (!tab) return;
      setSecondaryTabs((prev) => ({ ...prev, activeTabId: tabId }));
      setSplitTarget({
        machine: tab.machine,
        directory: tab.directory,
        sessionId: tab.sessionId,
      });
      setFocusedPane("secondary");
    },
    [secondaryTabs.tabs]
  );

  const newSecondaryTab = useCallback(() => {
    const machine = splitTarget?.machine || activeMachineRef.current;
    const dir = splitTarget?.directory || activeDirRef.current || localProjectsRoot;
    if (!dir) return;
    setSecondaryTabs((prev) => addDraftTab(prev, machine, dir, "New chat"));
    setSplitTarget({ machine, directory: dir, sessionId: null });
    setFocusedPane("secondary");
  }, [splitTarget, localProjectsRoot]);

  const closeSecondaryTab = useCallback((tabId: string) => {
    setSecondaryTabs((prev) => {
      const next = closeTabInState(prev, tabId);
      if (next.tabs.length === 0) {
        setSplitOpen(false);
        setSplitTarget(null);
        setFocusedPane("primary");
        return next;
      }
      const nextActive = next.tabs.find((t) => t.id === next.activeTabId);
      if (nextActive && prev.activeTabId === tabId) {
        setSplitTarget({
          machine: nextActive.machine,
          directory: nextActive.directory,
          sessionId: nextActive.sessionId,
        });
      }
      return next;
    });
  }, []);

  const handleDropChatOnPane = useCallback(
    (
      targetPane: "primary" | "secondary",
      payload: DragChatPayload,
      insertIndex?: number
    ) => {
      // 1. Sidebar session dropped onto either pane (or right-edge split dock)
      if (payload.kind === "sidebar-session") {
        if (targetPane === "primary") {
          setPrimaryTabs((prev) =>
            insertSessionAtInTabs(
              prev,
              {
                machine: payload.machine,
                directory: payload.directory,
                sessionId: payload.sessionId,
                title: payload.title,
              },
              insertIndex
            )
          );
          setActiveMachine(payload.machine);
          setActiveDirectory(payload.directory);
          setActiveSessionId(payload.sessionId);
          setFocusedPane("primary");
        } else {
          setSecondaryTabs((prev) =>
            insertSessionAtInTabs(
              prev,
              {
                machine: payload.machine,
                directory: payload.directory,
                sessionId: payload.sessionId,
                title: payload.title,
              },
              insertIndex
            )
          );
          setSplitTarget({
            machine: payload.machine,
            directory: payload.directory,
            sessionId: payload.sessionId,
          });
          setSplitOpen(true);
          setFocusedPane("secondary");
        }
        return;
      }

      // 2. Reordering a tab within the same pane
      if (payload.sourcePane === targetPane) {
        if (insertIndex === undefined) return;
        if (targetPane === "primary") {
          setPrimaryTabs((prev) => reorderTabInState(prev, payload.tabId, insertIndex));
        } else {
          setSecondaryTabs((prev) => reorderTabInState(prev, payload.tabId, insertIndex));
        }
        return;
      }

      // 3. Moving a tab from Primary -> Secondary
      if (payload.sourcePane === "primary" && targetPane === "secondary") {
        const { source, target, movedTab } = moveTabBetweenPanes(
          primaryTabs,
          secondaryTabs,
          payload.tabId,
          insertIndex
        );
        if (!movedTab) return;

        let nextPrimary = source;
        if (nextPrimary.tabs.length === 0) {
          const fallbackDir = activeDirRef.current || localProjectsRoot;
          const fallbackMachine = activeMachineRef.current;
          nextPrimary = fallbackDir
            ? addDraftTab(nextPrimary, fallbackMachine, fallbackDir, "New chat")
            : nextPrimary;
          setActiveSessionId(null);
          setMessages([]);
        } else {
          const nextPrimaryActive = nextPrimary.tabs.find(
            (t) => t.id === nextPrimary.activeTabId
          );
          if (nextPrimaryActive) {
            setActiveMachine(nextPrimaryActive.machine);
            setActiveDirectory(nextPrimaryActive.directory);
            setActiveSessionId(nextPrimaryActive.sessionId);
            if (!nextPrimaryActive.sessionId) setMessages([]);
          }
        }

        setPrimaryTabs(nextPrimary);
        setSecondaryTabs(target);
        setSplitTarget({
          machine: movedTab.machine,
          directory: movedTab.directory,
          sessionId: movedTab.sessionId,
        });
        setSplitOpen(true);
        setFocusedPane("secondary");
        return;
      }

      // 4. Moving a tab from Secondary -> Primary
      if (payload.sourcePane === "secondary" && targetPane === "primary") {
        const { source, target, movedTab } = moveTabBetweenPanes(
          secondaryTabs,
          primaryTabs,
          payload.tabId,
          insertIndex
        );
        if (!movedTab) return;

        setSecondaryTabs(source);
        setPrimaryTabs(target);
        setActiveMachine(movedTab.machine);
        setActiveDirectory(movedTab.directory);
        setActiveSessionId(movedTab.sessionId);
        if (!movedTab.sessionId) setMessages([]);

        if (source.tabs.length === 0) {
          setSplitOpen(false);
          setSplitTarget(null);
          setFocusedPane("primary");
        } else {
          const nextSecActive = source.tabs.find((t) => t.id === source.activeTabId);
          if (nextSecActive) {
            setSplitTarget({
              machine: nextSecActive.machine,
              directory: nextSecActive.directory,
              sessionId: nextSecActive.sessionId,
            });
          }
          setFocusedPane("primary");
        }
      }
    },
    [primaryTabs, secondaryTabs, localProjectsRoot]
  );

  const openInSplit = useCallback(
    (machine: MachineTarget, dir: string, sessionId: string | null) => {
      const title = findSessionTitle(machine, dir, sessionId);
      setSecondaryTabs((prev) =>
        sessionId
          ? openSessionInTabs(prev, { machine, directory: dir, sessionId, title })
          : addDraftTab(prev, machine, dir, "New chat")
      );
      setSplitTarget({ machine, directory: dir, sessionId });
      setSplitOpen(true);
      setFocusedPane("secondary");
    },
    [findSessionTitle]
  );

  const toggleSplitView = useCallback(() => {
    if (splitOpen) {
      setSplitOpen(false);
      setFocusedPane("primary");
      return;
    }
    const dir = activeDirRef.current || localProjectsRoot;
    const machine = activeMachineRef.current;
    // Reuse active secondary tab if already present; otherwise pick another recent session or fresh draft
    const activeSec = secondaryTabs.tabs.find((t) => t.id === secondaryTabs.activeTabId);
    let nextTarget: SplitPaneTarget | null = activeSec
      ? { machine: activeSec.machine, directory: activeSec.directory, sessionId: activeSec.sessionId }
      : splitTarget;
    if (!nextTarget || !nextTarget.directory) {
      const candidates: Array<{ machine: MachineTarget; dir: string; sess: OcSession }> = [];
      for (const [key, list] of Object.entries(sessionsByKey)) {
        const sep = key.indexOf(":");
        if (sep === -1) continue;
        const m = key.slice(0, sep) as MachineTarget;
        const d = key.slice(sep + 1);
        for (const s of list) {
          if (s.parentID) continue;
          if (s.id === activeSessionIdRef.current) continue;
          candidates.push({ machine: m, dir: d, sess: s });
        }
      }
      candidates.sort((a, b) => (b.sess.time?.updated || 0) - (a.sess.time?.updated || 0));
      if (candidates.length > 0) {
        const pick = candidates[0];
        nextTarget = { machine: pick.machine, directory: pick.dir, sessionId: pick.sess.id };
      } else {
        nextTarget = { machine, directory: dir, sessionId: null };
      }
    }
    setSplitTarget(nextTarget);
    setSplitOpen(true);
    setFocusedPane("secondary");
  }, [splitOpen, splitTarget, secondaryTabs, sessionsByKey, localProjectsRoot]);

  const swapSplitPanes = useCallback(() => {
    if (!splitTarget) return;
    const prevPrimary: SplitPaneTarget = {
      machine: activeMachine,
      directory: activeDirectory,
      sessionId: activeSessionId,
    };
    const prevPrimaryTabs = primaryTabs;
    const prevSecondaryTabs = secondaryTabs;
    setPrimaryTabs(prevSecondaryTabs);
    setSecondaryTabs(prevPrimaryTabs);
    setActiveMachine(splitTarget.machine);
    setActiveDirectory(splitTarget.directory);
    setActiveSessionId(splitTarget.sessionId);
    setSplitTarget(prevPrimary);
  }, [splitTarget, activeMachine, activeDirectory, activeSessionId, primaryTabs, secondaryTabs]);

  // Drag-resize handler for split divider
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingSplitRef.current || !splitContainerRef.current) return;
      const rect = splitContainerRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      const clamped = Math.min(72, Math.max(28, Math.round(pct * 10) / 10));
      setSplitRatio(clamped);
    };
    const onUp = () => {
      if (!draggingSplitRef.current) return;
      draggingSplitRef.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setSplitRatio((cur) => {
        localStorage.setItem(STORAGE_SPLIT_RATIO, String(cur));
        return cur;
      });
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;
      if (matchesKeyOrCode(e, "k", "KeyK")) {
        e.preventDefault();
        setCommandPaletteOpen((v) => !v);
      } else if (e.shiftKey && matchesKeyOrCode(e, "l", "KeyL")) {
        e.preventDefault();
        setPromptLibraryDraft("");
        setPromptLibraryOpen((v) => !v);
      } else if (!e.shiftKey && matchesKeyOrCode(e, "f", "KeyF")) {
        if (splitOpen && focusedPane === "secondary") {
          e.preventDefault();
          setSplitChatSearchOpen((v) => !v);
        } else if (messages.length > 0) {
          e.preventDefault();
          setChatSearchOpen((v) => !v);
        }
      } else if (!e.shiftKey && matchesKeyOrCode(e, "n", "KeyN")) {
        e.preventDefault();
        void createSessionInDir(activeMachineRef.current, activeDirRef.current || localProjectsRoot);
      } else if (!e.shiftKey && matchesKeyOrCode(e, "b", "KeyB")) {
        e.preventDefault();
        setSidebarOpen((v) => !v);
      } else if (matchesKeyOrCode(e, "\\", "Backslash")) {
        e.preventDefault();
        toggleSplitView();
      } else if (matchesKeyOrCode(e, "`", "Backquote")) {
        e.preventDefault();
        setTerminalOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [createSessionInDir, localProjectsRoot, toggleSplitView, splitOpen, focusedPane, messages.length]);

  // Tools catalog is read lazily per machine+directory only (never per session).
  // The controller caches/dedupes and never applies a stale directory response.
  useEffect(() => {
    if (!activeToolsDirectory) return;
    const machine = activeMachine;
    const directory = activeToolsDirectory;
    if (toolsControllerRef.current.catalogFor({ machine, directory })) return;
    let cancelled = false;
    void toolsControllerRef.current
      .ensureCatalog({ machine, directory }, (dir) => getStudioApi(machine).getToolsCatalog(dir))
      .then(() => {
        if (!cancelled) bumpTools();
      });
    return () => {
      cancelled = true;
    };
  }, [activeMachine, activeToolsDirectory, activeToolsCatalog, bumpTools]);

  const persistSessionPrefs = useCallback(
    (
      sid: string | null,
      partial: {
        model?: SelectedModel | null;
        reasoningEffort?: string;
        agent?: string;
        trustMode?: TrustMode;
        autoCompact?: AutoCompactSettings;
        autoCompactByModel?: AutoCompactByModelMap;
        toolsPreset?: ChatToolsPreset;
        disabledTools?: string[];
      },
      machineOverride?: MachineTarget
    ) => {
      if (!sid) return;
      const targetMachine = machineOverride || activeMachineRef.current;
      // Snapshot the exact target this save belongs to. lastPrefsUpdatedAtRef is a single
      // watermark for the *visible* chat, so a background save for another chat (A) must
      // never bump it and suppress the current chat's (B) prefs poll.
      const saveTarget = toolsControllerRef.current.beginSave({
        machine: targetMachine,
        directory: activeToolsDirRef.current,
        sessionId: sid,
      });
      const isCurrentTarget = () => toolsControllerRef.current.isSaveCurrent(saveTarget);
      const savesTools =
        partial.toolsPreset !== undefined || partial.disabledTools !== undefined;
      const savedTools = savesTools ? normalizeChatToolsPreferences(partial) : null;
      // Reserve timestamp slightly ahead so an in-flight GET poll cannot overwrite this local edit
      if (isCurrentTarget()) {
        lastPrefsUpdatedAtRef.current = Math.max(lastPrefsUpdatedAtRef.current, Date.now() + 500);
      }
      void getStudioApi(targetMachine)
        .saveSessionPrefs({ sessionId: sid, ...partial })
        .then((res) => {
          // Release the controller's local-dirty guard only after a confirmed tools save,
          // and only if the picker still holds exactly the values we persisted (a newer
          // local edit must win over this older response).
          if (savesTools && savedTools && isCurrentTarget()) {
            const current = toolsControllerRef.current.snapshotFor({
              machine: targetMachine,
              directory: activeToolsDirRef.current,
              sessionId: sid,
            });
            const unchanged =
              current.toolsPreset === savedTools.toolsPreset &&
              current.disabledTools.length === savedTools.disabledTools.length &&
              current.disabledTools.every((t, i) => t === savedTools.disabledTools[i]);
            if (unchanged) {
              toolsControllerRef.current.acknowledgeSave(saveTarget, res?.prefs);
            }
          }
          // Only the save whose identity is still active may advance the watermark.
          if (isCurrentTarget() && res?.prefs?.updatedAt) {
            lastPrefsUpdatedAtRef.current = Math.max(
              lastPrefsUpdatedAtRef.current,
              res.prefs.updatedAt
            );
          }
        })
        .catch(() => {});
    },
    []
  );

  const handleSelectModel = useCallback(
    (m: SelectedModel) => {
      lastAutoCompactAtRef.current = 0;
      lastAutoCompactedKeyRef.current = null;
      setSelectedModel(m);
      localStorage.setItem(STORAGE_MODEL, JSON.stringify(m));
      const prov = catalogRef.current?.all.find((p) => p.id === m.providerID);
      const nextVariants = resolveSupportedVariants(prov?.models?.[m.modelID]);
      let nextEffort = reasoningEffort;
      if (nextEffort !== "auto" && !nextVariants.includes(nextEffort)) {
        nextEffort = "auto";
        setReasoningEffort("auto");
        localStorage.setItem(STORAGE_EFFORT, "auto");
      }
      persistSessionPrefs(activeSessionIdRef.current, {
        model: m,
        reasoningEffort: nextEffort,
      });
    },
    [reasoningEffort, persistSessionPrefs]
  );

  const handleSelectEffort = useCallback(
    (eff: string) => {
      setReasoningEffort(eff);
      localStorage.setItem(STORAGE_EFFORT, eff);
      persistSessionPrefs(activeSessionIdRef.current, { reasoningEffort: eff });
    },
    [persistSessionPrefs]
  );

  const handleSelectAgent = useCallback(
    (name: string) => {
      setSelectedAgent(name);
      localStorage.setItem(STORAGE_AGENT, name);
      persistSessionPrefs(activeSessionIdRef.current, { agent: name });
    },
    [persistSessionPrefs]
  );

  const handleToolsChange = useCallback(
    (value: { toolsPreset: ChatToolsPreset; disabledTools: string[] }) => {
      const sessionId = activeSessionIdRef.current;
      const input: ChatToolsIdentity = {
        machine: activeMachineRef.current,
        directory: activeToolsDirRef.current,
        sessionId,
        ...(sessionId === null && activeToolsDraftKeyRef.current
          ? { draftKey: activeToolsDraftKeyRef.current }
          : {}),
      };
      const next = toolsControllerRef.current.applyPicker(input, value);
      if (!next) return;
      bumpTools();
      // Persist to the chat the change was made in (never to a stale/other session).
      persistSessionPrefs(input.sessionId, {
        toolsPreset: next.toolsPreset,
        disabledTools: next.disabledTools,
      });
    },
    [bumpTools, persistSessionPrefs]
  );

  const handleChangeAutoCompact = useCallback(
    (next: AutoCompactSettings) => {
      const normalized = normalizeAutoCompactSettings(next);
      const modelKey = getModelKey(selectedModel);
      if (!modelKey) return;
      lastAutoCompactAtRef.current = 0;
      lastAutoCompactedKeyRef.current = null;
      setLocalAutoCompactByModel((prev) => {
        const updated = { ...prev, [modelKey]: normalized };
        saveAutoCompactByModel(updated);
        return updated;
      });
      setSessionAutoCompactByModel((prev) => ({ ...prev, [modelKey]: normalized }));
      persistSessionPrefs(activeSessionIdRef.current, {
        model: selectedModel,
        autoCompactByModel: { [modelKey]: normalized },
      });
    },
    [selectedModel, persistSessionPrefs]
  );

  const handleSend = useCallback(
    async (
      text: string,
      attachments: ComposerAttachment[],
      opts?: {
        agentOverride?: string;
        forceNewSession?: boolean;
        sessionTitle?: string;
        rawParts?: ContinuePromptPayload["parts"];
      }
    ) => {
      const machine = activeMachine;
      const dir = activeToolsDirectory;
      if (!dir) return;
      const oc = getOcApi(machine);
      const effectiveAgent = opts?.agentOverride || selectedAgent;
      let sid = opts?.forceNewSession ? null : activeSessionId;
      // Capture the originating chat/draft identity BEFORE any await. The draft identity
      // carries the stable MAIN-pane tab id so switching "New chat" tabs invalidates the
      // token instead of letting a stale create rebind the newly visible draft.
      const capturedToolsTabId = primaryTabs.activeTabId;
      const originIdentity: ChatToolsIdentity = {
        machine,
        directory: dir,
        sessionId: activeSessionId,
        ...(activeSessionId === null && activeToolsDraftKey
          ? { draftKey: activeToolsDraftKey }
          : {}),
      };
      const originToken = toolsControllerRef.current.activeToken(originIdentity);
      setLastAbortedSessionId(null);
      try {
        const prepared = await toolsControllerRef.current.prepareForSend(
          originIdentity,
          () =>
            originIdentity.sessionId
              ? getStudioApi(machine)
                  .getSessionPrefs(originIdentity.sessionId)
                  .then((r) => r.prefs)
              : Promise.resolve(null),
          () => getStudioApi(machine).getToolsCatalog(originIdentity.directory)
        );
        // Authoritative tools filter for this request (draft/origin selection).
        let sendTools = normalizeChatToolsPreferences(prepared.preferences);
        const sendToolsCatalog = prepared.catalog;
        if (!sid) {
          const created = await oc.createSession(dir, {
            title: opts?.sessionTitle,
            trustMode: trustModeRef.current,
          });
          sid = created.id;
          const key = machineDirKey(machine, dir);
          setSessionsByKey((prev) => ({
            ...prev,
            [key]: [created, ...(prev[key] || []).filter((s) => s.id !== created.id)],
          }));
          const createdIdentity: ChatToolsIdentity = {
            machine,
            directory: dir,
            sessionId: created.id,
          };
          // Whether the MAIN pane still shows the draft that started this send. Checked
          // BEFORE adopt() (which bumps the controller generation) so a user who switched
          // tab while create was in flight is never rebound to the new session.
          const originStillCurrent =
            originToken !== null &&
            toolsControllerRef.current.isCurrent(originToken) &&
            primaryTabsRef.current.activeTabId === capturedToolsTabId &&
            activeMachineRef.current === machine &&
            activeToolsDirRef.current === originIdentity.directory;
          if (originStillCurrent) {
            // The user may have edited the picker while the session was being created:
            // adopt the latest draft/origin selection, never an older snapshot.
            const latestOriginTools = toolsControllerRef.current.snapshotFor(originIdentity);
            toolsControllerRef.current.adopt(createdIdentity, latestOriginTools, originToken);
            sendTools = latestOriginTools;
            setPrimaryTabs((prev) =>
              opts?.forceNewSession
                ? openSessionInTabs(prev, {
                    machine,
                    directory: dir,
                    sessionId: created.id,
                    title: created.title,
                  })
                : bindSessionToActiveTab(prev, {
                    machine,
                    directory: dir,
                    sessionId: created.id,
                    title: created.title,
                  })
            );
            setActiveSessionId(created.id);
            bumpTools();
          }
        }

        const parts: Array<
          | {
              type: "text";
              text: string;
              synthetic?: boolean;
              ignored?: boolean;
              metadata?: Record<string, unknown>;
            }
          | { type: "file"; mime: string; url: string; filename?: string }
        > = [];
        if (opts?.rawParts && opts.rawParts.length > 0) {
          parts.push(...opts.rawParts);
        } else if (text) {
          parts.push({ type: "text", text });
        }
        for (const att of attachments) {
          parts.push({
            type: "file",
            mime: att.mime,
            url: att.url,
            filename: att.filename,
          });
        }

        const provMeta = catalog?.all.find((p) => p.id === selectedModel?.providerID);
        const validVariants = resolveSupportedVariants(
          provMeta?.models?.[selectedModel?.modelID || ""]
        );
        const safeVariant = resolveActiveVariant(validVariants, reasoningEffort) ?? undefined;

        setConnectionError(null);
        setSessionStatuses((prev) => ({ ...prev, [sid!]: { type: "busy" } }));
        const sendModelKey = getModelKey(selectedModel);
        persistSessionPrefs(
          sid,
          {
            model: selectedModel,
            reasoningEffort,
            agent: effectiveAgent,
            trustMode: trustModeRef.current,
            ...(sendModelKey ? { autoCompactByModel: { [sendModelKey]: autoCompact } } : {}),
            toolsPreset: sendTools.toolsPreset,
            disabledTools: sendTools.disabledTools,
          },
          machine
        );
        await oc.sendPromptAsync(dir, sid, {
          model: selectedModel || undefined,
          agent: effectiveAgent || undefined,
          variant: safeVariant,
          parts,
          chatTools: toChatToolsPayload(sendTools, sendToolsCatalog),
        });
      } catch (e) {
        if (sid) {
          setSessionStatuses((prev) => ({ ...prev, [sid!]: { type: "idle" } }));
        }
        const msg = e instanceof Error ? e.message : "Failed to send prompt";
        setConnectionError(msg);
        showToast(msg);
      }
    },
    [
      activeMachine,
      activeToolsDirectory,
      activeToolsDraftKey,
      primaryTabs.activeTabId,
      activeSessionId,
      selectedModel,
      selectedAgent,
      reasoningEffort,
      autoCompact,
      catalog,
      persistSessionPrefs,
      showToast,
    ]
  );

  const handleInterruptAndSend = useCallback(
    async (text: string, attachments: ComposerAttachment[]) => {
      const machine = activeMachine;
      const dir = activeDirectory || activeProjectsRoot;
      const sid = activeSessionId;
      if (!dir || !sid) {
        await handleSend(text, attachments);
        return;
      }
      dispatchingQueueRef.current = true;
      pendingAutoResumeRef.current = null;
      try {
        const oc = getOcApi(machine);
        showToast("Interrupting current step and sending your prompt…");
        await abortAndWaitUntilIdle({
          sessionId: sid,
          abort: () => oc.abortSession(dir, sid),
          getStatuses: () => oc.getSessionStatuses(dir),
        });
        await handleSend(text, attachments);
      } finally {
        dispatchingQueueRef.current = false;
      }
    },
    [activeMachine, activeDirectory, activeProjectsRoot, activeSessionId, handleSend, showToast]
  );

  // Shift+Tab toggles Plan Mode (read-only) <-> Orchestrator
  useEffect(() => {
    const onPlanToggle = (e: KeyboardEvent) => {
      if (e.key === "Tab" && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag !== "SELECT") {
          if (splitOpen && focusedPane === "secondary") return; // right pane handles its own
          e.preventDefault();
          const next = selectedAgent === "plan" ? "orchestrator" : "plan";
          handleSelectAgent(next);
          showToast(
            next === "plan"
              ? "Plan Mode (Read-Only) active — Shift+Tab to switch back"
              : "Orchestrator active"
          );
        }
      }
    };
    window.addEventListener("keydown", onPlanToggle);
    return () => window.removeEventListener("keydown", onPlanToggle);
  }, [selectedAgent, handleSelectAgent, showToast, splitOpen, focusedPane]);

  // Load session todo checklist whenever active session changes
  useEffect(() => {
    if (!activeDirectory || !activeSessionId) {
      setSessionTodos([]);
      return;
    }
    let cancelled = false;
    void getOcApi(activeMachine)
      .getSessionTodos(activeDirectory, activeSessionId)
      .then((list) => {
        if (!cancelled) setSessionTodos(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!cancelled) setSessionTodos([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeMachine, activeDirectory, activeSessionId]);

  // Load per-project permission rules whenever project changes
  useEffect(() => {
    if (!activeDirectory) {
      setProjectPermissionRules([]);
      return;
    }
    let cancelled = false;
    void getStudioApi(activeMachine)
      .getProjectPermissions(activeDirectory)
      .then((res) => {
        if (!cancelled) setProjectPermissionRules(res.rules || []);
      })
      .catch(() => {
        if (!cancelled) setProjectPermissionRules([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeMachine, activeDirectory]);

  const handleSaveProjectAllowRule = useCallback(
    async (perm: OcPermissionRequest, pattern: string) => {
      if (!activeDirectory) return;
      try {
        const res = await getStudioApi(activeMachine).addProjectPermission({
          directory: activeDirectory,
          permission: perm.permission,
          pattern,
          action: "allow",
          note: "Saved from permission banner",
        });
        setProjectPermissionRules(res.rules || []);
        showToast(`Saved project rule: allow ${perm.permission}(${pattern})`);
      } catch (e) {
        showToast(e instanceof Error ? e.message : "Failed to save permission rule");
      }
    },
    [activeMachine, activeDirectory, showToast]
  );

  const handleResolveSmartMention = useCallback(
    async (kind: "terminal" | "diff" | "errors" | "rules"): Promise<string> => {
      const api = getStudioApi(activeMachine);
      if (kind === "terminal") {
        const recent = await api.getTerminalRecent(60);
        if (!recent.hasSession || !recent.text) {
          showToast("No active terminal output yet");
          return "";
        }
        return `Recent terminal output (${recent.shell || "shell"} in ${recent.cwd || ""}):\n\`\`\`\n${recent.text.slice(-3000)}\n\`\`\``;
      }
      if (kind === "diff") {
        if (!activeDirectory) return "";
        const d = await api.getGitDiff(activeDirectory);
        if (!d.diffText) {
          showToast("Working tree is clean (no git diff)");
          return "";
        }
        return `Current git diff on branch \`${d.branch}\`:\n\`\`\`diff\n${d.diffText.slice(0, 4000)}\n\`\`\``;
      }
      if (kind === "errors") {
        const [hooks, bg] = await Promise.all([
          api.getHarnessHooks(activeDirectory || undefined),
          api.listBgTasks(),
        ]);
        const failedHooks = (hooks.log || []).filter((l) => !l.ok).slice(0, 4);
        const failedBg = (bg.tasks || []).filter((t) => t.status === "failed").slice(0, 3);
        const sections: string[] = [];
        for (const fh of failedHooks) {
          sections.push(`[Hook ${fh.hookName} failed (${fh.target || ""})]\n${fh.output}`);
        }
        for (const fb of failedBg) {
          sections.push(`[BG task "${fb.command}" exit ${fb.exitCode}]\n${fb.tail}`);
        }
        if (sections.length === 0) {
          showToast("No recent hook or background-task errors");
          return "";
        }
        return `Recent errors/diagnostics:\n\`\`\`\n${sections.join("\n\n").slice(0, 3500)}\n\`\`\``;
      }
      if (kind === "rules") {
        if (!activeDirectory) return "";
        const res = await api.listProjectRules(activeDirectory);
        if (!res.rules.length) {
          showToast("No .opencode/rules/*.md files in this project");
          return "";
        }
        return `Active project rules:\n${res.rules
          .map((r) => `- **${r.title}** (${r.paths.join(", ") || "all files"}): ${r.body}`)
          .join("\n")}`;
      }
      return "";
    },
    [activeMachine, activeDirectory, showToast]
  );

  const handleApproveExecutePlan = useCallback(
    async (planText: string) => {
      handleSelectAgent("orchestrator");
      await handleSend(
        `Plan approved. Execute the following implementation plan step-by-step via parallel subagents and verify with tests/build:\n\n${planText}`,
        [],
        { agentOverride: "orchestrator" }
      );
      showToast("Switched to Orchestrator — executing approved plan");
    },
    [handleSelectAgent, handleSend, showToast]
  );

  const handleCleanContextExecutePlan = useCallback(
    async (planText: string) => {
      handleSelectAgent("orchestrator");
      await handleSend(
        `Execute this approved implementation plan on a clean context window via parallel subagents. Follow every step, keep edits focused, and verify with tests/build:\n\n${planText}`,
        [],
        {
          agentOverride: "orchestrator",
          forceNewSession: true,
          sessionTitle: "Execute Approved Plan",
        }
      );
      showToast("Started clean session in Orchestrator with approved plan");
    },
    [handleSelectAgent, handleSend, showToast]
  );

  const handleVisualRewind = useCallback(
    async (cp: CheckpointEntry, scope: RewindScope) => {
      if (!activeDirectory || !activeSessionId) return;
      const oc = getOcApi(activeMachine);
      const key = machineDirKey(activeMachine, activeDirectory);
      if (scope === "chat-only") {
        const forked = await oc.forkSession(activeDirectory, activeSessionId, cp.messageId);
        setSessionsByKey((prev) => ({
          ...prev,
          [key]: [forked, ...(prev[key] || [])],
        }));
        setActiveSessionId(forked.id);
        showToast(`Forked chat at Turn #${cp.turnIndex} (files untouched)`);
        return;
      }
      const updatedSess = await oc.revertSession(activeDirectory, activeSessionId, cp.messageId);
      setSessionsByKey((prev) => ({
        ...prev,
        [key]: (prev[key] || []).map((s) =>
          s.id === activeSessionId
            ? { ...s, ...updatedSess, revert: updatedSess?.revert || { messageID: cp.messageId } }
            : s
        ),
      }));
      if (scope === "code-only" || scope === "both") {
        setComposerText(cp.promptPreview);
      }
      void refreshProjectFilesAndDiff(activeMachine, activeDirectory);
      showToast(`Rewound to Turn #${cp.turnIndex}`);
    },
    [activeMachine, activeDirectory, activeSessionId, refreshProjectFilesAndDiff, showToast]
  );

  const handleOpenWorktreeDir = useCallback(
    (worktreePath: string, label: string) => {
      setActiveDirectory(worktreePath);
      setActiveSessionId(null);
      setPrimaryTabs((prev) =>
        addDraftTab(prev, activeMachine, worktreePath, `Worktree: ${label}`)
      );
      void refreshProjectFilesAndDiff(activeMachine, worktreePath);
      showToast(`Switched to isolated worktree: ${label}`);
    },
    [activeMachine, refreshProjectFilesAndDiff, showToast]
  );

  const isBusy = Boolean(
    activeSessionId &&
      (sessionStatuses[activeSessionId]?.type === "busy" ||
        sessionStatuses[activeSessionId]?.type === "retry")
  );

  const handleContinueInterrupted = useCallback(
    (payload: ContinuePromptPayload) => {
      if (isBusy) return;
      showToast("Continuing interrupted work…");
      const enriched = appendTodosToContinuePayload(payload, sessionTodos);
      void handleSend(enriched.visibleText, [], { rawParts: enriched.parts });
    },
    [isBusy, handleSend, showToast, sessionTodos]
  );

  // Reconcile busy state against server every 10s so a missed SSE session.idle
  // (e.g. during MCP reconnect or network blip) can never leave "Processing prompt..." stuck.
  useEffect(() => {
    if (!isBusy || !activeSessionId || !activeDirectory) return;
    let cancelled = false;
    const sid = activeSessionId;
    const dir = activeDirectory;
    const machine = activeMachine;
    const id = setInterval(() => {
      const oc = getOcApi(machine);
      oc.getSessionStatuses(dir)
        .then((statusMap) => {
          if (cancelled) return;
          const live = statusMap[sid];
          if (!live || live.type === "idle") {
            setSessionStatuses((prev) => ({ ...prev, [sid]: { type: "idle" } }));
            void oc
              .listMessages(dir, sid)
              .then((list) => {
                sharedMessageCache.set(machine, dir, sid, list);
                if (
                  !cancelled &&
                  activeMachineRef.current === machine &&
                  activeDirRef.current === dir &&
                  activeSessionIdRef.current === sid
                ) {
                  setMessages(list);
                }
              })
              .catch(() => {});
          } else {
            setSessionStatuses((prev) => ({ ...prev, [sid]: live }));
          }
        })
        .catch(() => {});
    }, 10_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [isBusy, activeSessionId, activeDirectory, activeMachine]);

  // Subagent (child session) requests belong to the parent chat: a background
  // worker blocked on `ask` would otherwise hang invisibly until the Watchdog.
  const activeChildSessionIds = useMemo(
    () => new Set(Object.keys(collectChildSessionLabels(messages))),
    [messages]
  );
  const activePermissions = useMemo(
    () =>
      permissions.filter(
        (p) => !activeSessionId || p.sessionID === activeSessionId || activeChildSessionIds.has(p.sessionID)
      ),
    [permissions, activeSessionId, activeChildSessionIds]
  );
  const activeQuestions = useMemo(
    () =>
      questions.filter(
        (q) => !activeSessionId || q.sessionID === activeSessionId || activeChildSessionIds.has(q.sessionID)
      ),
    [questions, activeSessionId, activeChildSessionIds]
  );

  const activeSession = useMemo(() => {
    if (!activeSessionId || !activeDirectory) return null;
    const list = sessionsByKey[machineDirKey(activeMachine, activeDirectory)] || [];
    return list.find((s) => s.id === activeSessionId) || null;
  }, [sessionsByKey, activeMachine, activeDirectory, activeSessionId]);

  const { visibleMessages, revertedCount } = useMemo(() => {
    const scoped = filterMessagesForSession(messages, activeSessionId);
    const revId = activeSession?.revert?.messageID;
    if (!revId) return { visibleMessages: scoped, revertedCount: 0 };
    const idx = scoped.findIndex((m) => m.info.id === revId || m.info.id >= revId);
    if (idx === -1) return { visibleMessages: scoped, revertedCount: 0 };
    return {
      visibleMessages: scoped.slice(0, idx),
      revertedCount: scoped.length - idx,
    };
  }, [messages, activeSessionId, activeSession?.revert?.messageID]);

  const {
    contextUsed,
    contextLimit,
    breakdown: contextBreakdown,
    latestAssistantId,
    isPostCompaction,
    compactionFromTokens,
  } = useMemo(
    () => extractContextMetrics(visibleMessages, catalog, selectedModel, isBusy),
    [visibleMessages, catalog, selectedModel, isBusy]
  );

  const runningToolNow = useMemo(() => hasActiveToolCall(visibleMessages), [visibleMessages]);

  const handleCompactSession = useCallback(
    async (opts?: { autoReason?: string; midRun?: boolean }) => {
      if (!activeDirectory || !activeSessionId || !selectedModel) return;
      if (compactingInFlightRef.current) return;
      compactingInFlightRef.current = true;
      const machine = activeMachine;
      const dir = activeDirectory;
      const sid = activeSessionId;
      const model = selectedModel;
      const oc = getOcApi(machine);
      setCompactingState({
        sessionId: sid,
        fromTokens: contextUsed,
        willAutoResume: Boolean(opts?.midRun),
      });

      try {
        if (opts?.midRun) {
          // Pause the active agent step cleanly between tool calls, then resume after compaction
          const provMeta = catalog?.all.find((p) => p.id === model.providerID);
          const validVariants = resolveSupportedVariants(provMeta?.models?.[model.modelID]);
          const safeVariant = resolveActiveVariant(validVariants, reasoningEffort) ?? undefined;
          pendingAutoResumeRef.current = {
            machine,
            directory: dir,
            sessionId: sid,
            model,
            agent: selectedAgent,
            variant: safeVariant,
          };
          await oc.abortSession(dir, sid).catch(() => {});
          await new Promise((r) => setTimeout(r, 450));
        } else {
          pendingAutoResumeRef.current = null;
        }

        showToast(opts?.autoReason || "Deep context compaction started…");
        await oc.summarizeSession(dir, sid, model);
        // Reconcile messages right after summarize resolves so isPostCompaction updates
        // immediately even if the final SSE message.updated arrived out-of-order.
        const refreshed = await oc.listMessages(dir, sid).catch(() => null);
        if (
          refreshed &&
          activeMachineRef.current === machine &&
          activeDirRef.current === dir &&
          activeSessionIdRef.current === sid
        ) {
          setMessages(refreshed);
          const newest = refreshed[refreshed.length - 1];
          if (newest?.info.role === "assistant" && newest.info.error) {
            pendingAutoResumeRef.current = null;
            const errMsg =
              newest.info.error.data?.message ||
              newest.info.error.message ||
              newest.info.error.name ||
              "Compaction failed";
            showToast(`Compaction failed: ${errMsg}`);
          }
        }
      } catch (e) {
        const isClientTimeout =
          e instanceof Error && (e.name === "AbortError" || /abort|timeout/i.test(e.message));
        if (!isClientTimeout) {
          pendingAutoResumeRef.current = null;
          showToast(e instanceof Error ? e.message : "Compaction failed");
        } else {
          showToast("Compaction is still running on server — will resume when finished…");
        }
      } finally {
        compactingInFlightRef.current = false;
        setCompactingState((cur) => (cur?.sessionId === sid ? null : cur));
      }
    },
    [
      activeMachine,
      activeDirectory,
      activeSessionId,
      selectedModel,
      selectedAgent,
      reasoningEffort,
      catalog,
      contextUsed,
      showToast,
    ]
  );

  const activeQueueKey = makeQueueKey(activeMachine, activeSessionId);
  const activeQueuedPrompts = activeQueueKey ? queuedPromptsBySession[activeQueueKey] || [] : [];
  const activeQueuePaused = activeQueueKey ? Boolean(pausedQueueKeys[activeQueueKey]) : false;
  const isPrimaryCompacting = Boolean(
    compactingState && compactingState.sessionId === activeSessionId
  );

  // Auto-dispatch queued follow-up prompts as soon as the agent finishes its current turn
  useEffect(() => {
    if (!activeQueueKey) return;
    if (dispatchingQueueRef.current) return;
    const ready = shouldDispatchQueuedPrompt({
      queueLength: activeQueuedPrompts.length,
      isBusy,
      isCompacting: isPrimaryCompacting,
      hasPendingAutoResume: Boolean(pendingAutoResumeRef.current),
      hasPendingInteraction: activePermissions.length > 0 || activeQuestions.length > 0,
      isPaused: activeQueuePaused,
      isEditingQueue: isEditingQueued,
      hasActiveSession: Boolean(activeSessionId && activeDirectory),
    });
    if (!ready) return;

    const timer = setTimeout(() => {
      if (dispatchingQueueRef.current) return;
      const list = queuedPromptsBySession[activeQueueKey] || [];
      if (list.length === 0) return;
      dispatchingQueueRef.current = true;
      const { map: nextMap, item } = dequeuePrompt(queuedPromptsBySession, activeQueueKey);
      if (!item) {
        dispatchingQueueRef.current = false;
        return;
      }
      setQueuedPromptsBySession(nextMap);
      showToast("Running queued follow-up prompt…");
      void handleSend(item.text, item.attachments).finally(() => {
        dispatchingQueueRef.current = false;
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [
    activeQueueKey,
    activeQueuedPrompts.length,
    queuedPromptsBySession,
    isBusy,
    isPrimaryCompacting,
    activePermissions.length,
    activeQuestions.length,
    activeQueuePaused,
    isEditingQueued,
    activeSessionId,
    activeDirectory,
    handleSend,
    showToast,
  ]);

  // Resume an interrupted autonomous loop right after mid-run auto-compaction finishes
  useEffect(() => {
    const pending = pendingAutoResumeRef.current;
    if (!pending) return;
    if (isBusy || isPrimaryCompacting || !isPostCompaction) return;
    if (pending.sessionId !== activeSessionId) return;

    pendingAutoResumeRef.current = null;
    const oc = getOcApi(pending.machine);
    setSessionStatuses((prev) => ({ ...prev, [pending.sessionId]: { type: "busy" } }));
    void oc
      .getSessionTodos(pending.directory, pending.sessionId)
      .then(async (freshTodos) => {
        const effectiveTodos = freshTodos.length > 0 ? freshTodos : sessionTodos;
        const resumeIdentity: ChatToolsIdentity = {
          machine: pending.machine,
          directory: pending.directory,
          sessionId: pending.sessionId,
        };
        // Fail closed: prepareForSend rejects when saved prefs or a restrictive catalog
        // cannot be loaded, so we never resume with an accidental permissive `all` filter.
        const prepared = await toolsControllerRef.current.prepareForSend(
          resumeIdentity,
          () =>
            getStudioApi(pending.machine)
              .getSessionPrefs(pending.sessionId)
              .then((r) => r.prefs),
          () => getStudioApi(pending.machine).getToolsCatalog(pending.directory)
        );
        return oc.sendPromptAsync(pending.directory, pending.sessionId, {
          model: pending.model,
          agent: pending.agent || undefined,
          variant: pending.variant,
          parts: buildCompactionResumeParts(effectiveTodos),
          chatTools: toChatToolsPayload(
            normalizeChatToolsPreferences(prepared.preferences),
            prepared.catalog
          ),
        });
      })
      .then(() => {
        showToast("Auto-compact finished — resuming agent");
      })
      .catch((e) => {
        // Fail closed: the resume prompt was NOT sent (prefs/catalog unavailable).
        setSessionStatuses((prev) => ({ ...prev, [pending.sessionId]: { type: "idle" } }));
        showToast(e instanceof Error ? e.message : "Failed to resume after auto-compact");
      });
  }, [isBusy, isPrimaryCompacting, isPostCompaction, activeSessionId, sessionTodos, showToast]);

  // Trigger automatic compaction both between turns AND safely mid-run (between tool calls)
  useEffect(() => {
    if (Date.now() - lastAutoCompactAtRef.current < 30_000) return;
    const decision = shouldTriggerAutoCompact({
      settings: autoCompact,
      sessionId: activeSessionId,
      latestAssistantId,
      contextUsed,
      contextLimit,
      isBusy,
      hasRunningTool: runningToolNow,
      isPostCompaction,
      isCompactingInProgress: compactingInFlightRef.current,
      lastTriggeredKey: lastAutoCompactedKeyRef.current,
    });
    if (!decision || !activeDirectory || !selectedModel) return;
    lastAutoCompactedKeyRef.current = decision.key;
    lastAutoCompactAtRef.current = Date.now();
    const pct = Math.round((contextUsed / contextLimit) * 100);
    void handleCompactSession({
      midRun: decision.midRun,
      autoReason: decision.midRun
        ? `Auto-compacting mid-run (${pct}% ≥ ${autoCompact.thresholdPct}%) — will resume automatically…`
        : `Auto-compacting context (${pct}% ≥ ${autoCompact.thresholdPct}%)…`,
    });
  }, [
    autoCompact,
    activeSessionId,
    activeDirectory,
    selectedModel,
    latestAssistantId,
    contextUsed,
    contextLimit,
    isBusy,
    runningToolNow,
    isPostCompaction,
    handleCompactSession,
  ]);

  // Sync per-session preferences (model, reasoning, agent, auto-compact) from the host
  // Studio Gateway whenever opening a session, focusing the window, or working in parallel
  // across Mac and PC on the exact same session.
  useEffect(() => {
    lastPrefsUpdatedAtRef.current = 0;
    lastSyncedSessionMsgRef.current = null;
    setSessionAutoCompactByModel({});
    setLegacySessionAutoCompact(null);
    if (!activeSessionId) return;
    const sid = activeSessionId;
    const machine = activeMachine;
    let cancelled = false;

    const pullPrefs = async () => {
      try {
        const toolsInput: ChatToolsIdentity = {
          machine,
          directory: activeToolsDirectory,
          sessionId: sid,
        };
        const toolsToken = toolsControllerRef.current.activeToken(toolsInput);
        const res = await getStudioApi(machine).getSessionPrefs(sid);
        const prefs = res?.prefs;
        if (cancelled || !prefs || prefs.sessionId !== activeSessionIdRef.current) return;
        if (prefs.updatedAt <= lastPrefsUpdatedAtRef.current) return;
        lastPrefsUpdatedAtRef.current = prefs.updatedAt;

        let targetModel = prefs.model || null;
        if (targetModel) {
          const cat = catalogRef.current;
          const exists =
            !cat ||
            cat.all.some(
              (p) =>
                p.id === targetModel!.providerID && Boolean(p.models?.[targetModel!.modelID])
            );
          if (exists) {
            setSelectedModel(targetModel);
          } else {
            targetModel = null;
          }
        }
        if (prefs.reasoningEffort) {
          const cat = catalogRef.current;
          if (prefs.reasoningEffort === "auto" || !cat || !targetModel) {
            setReasoningEffort(prefs.reasoningEffort);
          } else {
            const prov = cat.all.find((p) => p.id === targetModel!.providerID);
            const valid = resolveSupportedVariants(prov?.models?.[targetModel!.modelID]);
            setReasoningEffort(
              valid.includes(prefs.reasoningEffort) ? prefs.reasoningEffort : "auto"
            );
          }
        }
        if (prefs.agent) {
          const list = agentsRef.current;
          if (
            list.length === 0 ||
            list.some((a) => a.name === prefs.agent && a.mode !== "subagent")
          ) {
            setSelectedAgent(prefs.agent);
          }
        }
        if (prefs.trustMode) {
          setTrustMode(prefs.trustMode);
        } else if (prefs.sessionId === activeSessionIdRef.current) {
          // Legacy chat without its own trust mode: pin the pane's current one to it
          persistSessionPrefs(sid, { trustMode: trustModeRef.current }, machine);
        }
        if (prefs.autoCompactByModel && typeof prefs.autoCompactByModel === "object") {
          setSessionAutoCompactByModel(sanitizeAutoCompactMap(prefs.autoCompactByModel));
        }
        if (prefs.autoCompact) {
          setLegacySessionAutoCompact({
            model: prefs.model || null,
            autoCompact: normalizeAutoCompactSettings(prefs.autoCompact),
          });
        } else {
          setLegacySessionAutoCompact(null);
        }
        // Legacy prefs without tools fields normalize to `all`; stale/other-chat
        // responses are rejected by the controller's identity token.
        const appliedTools = toolsControllerRef.current.applyPrefs(toolsInput, toolsToken, prefs);
        if (appliedTools) bumpTools();
      } catch {
        // Older gateway without /session-prefs gracefully falls back to message-based sync below
      }
    };

    void pullPrefs();
    const onFocus = () => {
      void pullPrefs();
    };
    window.addEventListener("focus", onFocus);
    const id = setInterval(() => {
      if (document.visibilityState === "visible") {
        void pullPrefs();
      }
    }, 4_000);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      clearInterval(id);
    };
  }, [activeMachine, activeSessionId, activeToolsDirectory, bumpTools]);

  const sessionRunSettings = useMemo(
    () => extractSessionRunSettings(visibleMessages),
    [visibleMessages]
  );

  // Sync model, reasoning effort, and agent from the session's actual OpenCode messages
  // whenever opening an existing session or when another device sends a new turn.
  useEffect(() => {
    if (!activeSessionId || !catalog || !sessionRunSettings.sourceMessageId) return;
    const msgKey = `${activeSessionId}:${sessionRunSettings.sourceMessageId}`;
    if (lastSyncedSessionMsgRef.current === msgKey) return;
    const matchingMsgs = visibleMessages.filter((m) => m.info.sessionID === activeSessionId);
    if (matchingMsgs.length === 0) return;

    const latestMsg = matchingMsgs[matchingMsgs.length - 1];
    const rawTs = latestMsg.info.time?.completed || latestMsg.info.time?.created || 0;
    const latestMsgMs = rawTs > 1e12 ? rawTs : rawTs * 1000;
    // If host session-prefs has a newer explicit user selection than the latest message, keep it
    if (lastPrefsUpdatedAtRef.current > 0 && lastPrefsUpdatedAtRef.current > latestMsgMs) {
      lastSyncedSessionMsgRef.current = msgKey;
      return;
    }

    let resolvedModel = selectedModel;
    if (sessionRunSettings.model) {
      const prov = catalog.all.find((p) => p.id === sessionRunSettings.model!.providerID);
      if (prov?.models?.[sessionRunSettings.model.modelID]) {
        resolvedModel = sessionRunSettings.model;
        setSelectedModel(sessionRunSettings.model);
      }
    }

    if (sessionRunSettings.variant && resolvedModel) {
      const prov = catalog.all.find((p) => p.id === resolvedModel.providerID);
      const valid = resolveSupportedVariants(prov?.models?.[resolvedModel.modelID]);
      if (valid.includes(sessionRunSettings.variant)) {
        setReasoningEffort(sessionRunSettings.variant);
      } else if (
        reasoningEffort !== "auto" &&
        !valid.includes(reasoningEffort)
      ) {
        setReasoningEffort("auto");
      }
    }

    if (sessionRunSettings.agent) {
      const list = agentsRef.current;
      if (
        list.length === 0 ||
        list.some((a) => a.name === sessionRunSettings.agent && a.mode !== "subagent")
      ) {
        setSelectedAgent(sessionRunSettings.agent);
      }
    }

    lastSyncedSessionMsgRef.current = msgKey;
  }, [activeSessionId, catalog, sessionRunSettings, visibleMessages, selectedModel, reasoningEffort]);

  const modelLabel = selectedModel
    ? `${selectedModel.providerID}/${selectedModel.modelID}`
    : "No model";

  const connectedMcpCount = Object.values(mcpMap).filter((m) => m.status === "connected").length;
  const activeEngineHealthy =
    activeMachine === "peer"
      ? Boolean(peerStatus?.online)
      : Boolean(localHealth?.engine.healthy);

  const primaryTargetPicker = useMemo(
    () => ({
      activeMachine,
      activeDirectory,
      activeProject,
      localMachineName,
      localIsMac: localPlatform === "darwin",
      localProjectsRoot,
      localProjects,
      peerMachineName: peerStatus?.name || "Remote",
      peerIsMac: peerStatus?.platform === "darwin" || /mac/i.test(peerStatus?.name || ""),
      peerOnline: Boolean(peerStatus?.online),
      peerProjectsRoot,
      peerProjects,
      onSelectTarget: (machine: MachineTarget, directory: string, label: string) => {
        if (visibleMessages.length === 0) {
          setPrimaryTabs((prev) =>
            updateActiveTabTarget(prev, { machine, directory, title: label })
          );
        } else {
          setPrimaryTabs((prev) => addDraftTab(prev, machine, directory, label));
        }
        setActiveMachine(machine);
        setActiveDirectory(directory);
        setActiveSessionId(null);
        setMessages([]);
        setFocusedPane("primary");
        void loadSessionsFor(machine, directory);
      },
    }),
    [
      activeMachine,
      activeDirectory,
      activeProject,
      localMachineName,
      localPlatform,
      localProjectsRoot,
      localProjects,
      peerStatus?.name,
      peerStatus?.platform,
      peerStatus?.online,
      peerProjectsRoot,
      peerProjects,
      visibleMessages.length,
      loadSessionsFor,
    ]
  );

  const handleHideProject = useCallback(
    (machine: MachineTarget, proj: ProjectInfo) => {
      const key = makeHiddenProjectKey(machine, proj.path);
      setHiddenProjectKeys((prev) => {
        const next = hideProjectKey(prev, key);
        saveHiddenProjects(next);
        return next;
      });
      showToast(`Hidden "${proj.name}" from sidebar (files untouched)`);
    },
    [showToast]
  );

  const handleUnhideProject = useCallback(
    (machine: MachineTarget, proj: ProjectInfo) => {
      const key = makeHiddenProjectKey(machine, proj.path);
      setHiddenProjectKeys((prev) => {
        const next = unhideProjectKey(prev, key);
        saveHiddenProjects(next);
        return next;
      });
      showToast(`Restored "${proj.name}" in sidebar`);
    },
    [showToast]
  );

  const handleUnhideAllProjects = useCallback(() => {
    setHiddenProjectKeys([]);
    saveHiddenProjects([]);
    showToast("All hidden projects restored");
  }, [showToast]);

  const activeSessionTitle = useMemo(() => {
    if (!activeSessionId || !activeDirectory) return undefined;
    const list = sessionsByKey[machineDirKey(activeMachine, activeDirectory)] || [];
    return list.find((s) => s.id === activeSessionId)?.title;
  }, [activeSessionId, activeDirectory, activeMachine, sessionsByKey]);

  const handleExportChatMarkdown = useCallback(() => {
    if (visibleMessages.length === 0) {
      showToast("No messages to export yet");
      return;
    }
    const md = formatChatToMarkdown(visibleMessages, {
      title: activeSessionTitle || activeProject?.name || "Studio for OpenCode Chat",
      projectName: activeProject?.name,
      machineName: activeMachineName,
    });
    const filename = buildExportFilename(activeSessionTitle, activeProject?.name);
    downloadMarkdownFile(filename, md);
    showToast(`Exported ${filename}`);
  }, [visibleMessages, activeSessionTitle, activeProject?.name, activeMachineName, showToast]);

  const handleCopyChatMarkdown = useCallback(async () => {
    if (visibleMessages.length === 0) {
      showToast("No messages to copy yet");
      return;
    }
    const md = formatChatToMarkdown(visibleMessages, {
      title: activeSessionTitle || activeProject?.name || "Studio for OpenCode Chat",
      projectName: activeProject?.name,
      machineName: activeMachineName,
    });
    try {
      await navigator.clipboard.writeText(md);
      showToast("Chat copied as Markdown");
    } catch {
      showToast("Could not copy to clipboard");
    }
  }, [visibleMessages, activeSessionTitle, activeProject?.name, activeMachineName, showToast]);

  const openPromptLibrary = useCallback((draftContent = "") => {
    setPromptLibraryDraft(draftContent);
    setPromptLibraryOpen(true);
  }, []);

  const handleInsertPromptTemplate = useCallback(
    (content: string) => {
      if (splitOpen && focusedPane === "secondary") {
        setSplitInsertPrompt({ id: Date.now() + Math.random(), text: content });
        return;
      }
      setComposerText((cur) => (cur ? `${cur}\n${content}` : content));
    },
    [splitOpen, focusedPane]
  );

  const commandPaletteItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = [];

    // 1. Core Actions
    items.push(
      {
        id: "act-new-chat",
        group: "action",
        title: "New Chat",
        subtitle: `Start a fresh session in ${activeProject?.name || "Quick Chat"}`,
        keywords: "new session create chat clear",
        shortcut: formatShortcut("mod+N"),
        onSelect: () => {
          void createSessionInDir(activeMachine, activeDirectory || localProjectsRoot);
        },
      },
      {
        id: "act-new-project",
        group: "action",
        title: "New Project…",
        subtitle: "Create a project with custom name and folder",
        keywords: "new project folder create workspace directory",
        onSelect: () => {
          setCreateProjectModalMachine("local");
        },
      },
      {
        id: "act-prompt-library",
        group: "action",
        title: "Open Prompt Library",
        subtitle: "Manage reusable /templates and insert into chat",
        keywords: "prompts templates slash snippets library",
        shortcut: formatShortcut("mod+shift+L"),
        onSelect: () => openPromptLibrary(""),
      },
      {
        id: "act-toggle-split",
        group: "action",
        title: splitOpen ? "Close Split View" : "Open Split View (2 Parallel Chats)",
        subtitle: "Work side-by-side in two independent panes",
        keywords: "split pane columns dual side",
        shortcut: formatShortcut("mod+\\"),
        onSelect: () => toggleSplitView(),
      },
      {
        id: "act-appearance",
        group: "action",
        title: "Appearance & Themes",
        subtitle: "Customize theme, accent color, backdrop, font size, density",
        keywords: "theme color appearance style palette dark",
        onSelect: () => openSettings("appearance"),
      },
      {
        id: "act-providers",
        group: "action",
        title: "Manage AI Providers & API Keys",
        subtitle: "Connect OpenAI, Anthropic, Google, OpenRouter, LM Studio",
        keywords: "providers api keys oauth models settings",
        onSelect: () => openSettings("providers"),
      },
      {
        id: "act-toggle-sidebar",
        group: "action",
        title: sidebarOpen ? "Collapse Sidebar" : "Expand Sidebar",
        keywords: "sidebar left panel toggle",
        shortcut: formatShortcut("mod+B"),
        onSelect: () => setSidebarOpen((v) => !v),
      },
      {
        id: "act-toggle-inspector",
        group: "action",
        title: inspectorOpen ? "Close Inspector" : "Open Inspector (Files / Memory / Review / Quotas)",
        keywords: "inspector diff git quotas telemetry mcp memory review",
        onSelect: () => setInspectorOpen((v) => !v),
      },
      {
        id: "act-toggle-terminal",
        group: "action",
        title: terminalOpen ? "Hide Integrated Terminal" : "Open Integrated Terminal",
        subtitle: `Interactive shell in ${activeDirectory || localProjectsRoot}`,
        keywords: "terminal shell zsh bash console command line pty",
        shortcut: formatShortcut("mod+`"),
        onSelect: () => setTerminalOpen((v) => !v),
      },
      {
        id: "act-memory-explorer",
        group: "action",
        title: "Open Memory Explorer",
        subtitle: "Search, browse, add, and clean memory-sqlite facts",
        keywords: "memory sqlite brain facts search tags explorer",
        onSelect: () => {
          setInspectorOpen(true);
          setInspectorTab("memory");
        },
      },
      {
        id: "act-auto-review-log",
        group: "action",
        title: "Auto-Review Subagent & Decision Log",
        subtitle: "Choose fast reviewer model & inspect approved/blocked actions",
        keywords: "auto review subagent log model security audit",
        onSelect: () => {
          setInspectorOpen(true);
          setInspectorTab("review");
        },
      },
      {
        id: "act-orchestrator-subagents",
        group: "action",
        title: "Orchestrator & Subagent Models",
        subtitle: "Configure parallel subagent roles (Explore, Coder, Architect, Reviewer, Tester) & quota presets",
        keywords: "orchestrator subagents swarm parallel models quota preset explorer coder reviewer",
        onSelect: () => openSettings("subagents"),
      },
      {
        id: "act-harness-hooks",
        group: "action",
        title: "Harness, Hooks, Permissions & Rules",
        subtitle: "Auto-Typecheck hooks, per-project permission rules, path-scoped .opencode/rules & LSP status",
        keywords: "harness hooks typecheck verify permissions rules learn lsp",
        onSelect: () => openSettings("harness"),
      },
      {
        id: "act-toggle-plan-mode",
        group: "action",
        title: selectedAgent === "plan" ? "Switch to Orchestrator" : "Switch to Plan Mode (Read-Only)",
        subtitle: "Toggle read-only planning vs pure parallel orchestration (Shift+Tab)",
        shortcut: "Shift+Tab",
        keywords: "plan mode orchestrator build readonly shift tab",
        onSelect: () => handleSelectAgent(selectedAgent === "plan" ? "orchestrator" : "plan"),
      },
      {
        id: "act-checkpoint-rewind",
        group: "action",
        title: "Checkpoint Rewind",
        subtitle: "Rewind code, chat, or both to an earlier turn (Esc × 2)",
        shortcut: "Esc×2",
        keywords: "rewind undo checkpoint revert fork restore",
        onSelect: () => setRewindOpen(true),
      }
    );

    if (composerText.trim()) {
      items.push({
        id: "act-save-draft-template",
        group: "action",
        title: "Save Current Draft as Prompt Template",
        subtitle: composerText.trim().slice(0, 80),
        keywords: "save template prompt library draft",
        onSelect: () => openPromptLibrary(composerText),
      });
    }

    if (visibleMessages.length > 0) {
      items.push(
        {
          id: "act-search-chat",
          group: "action",
          title: "Find in Current Chat",
          subtitle: `Search across ${visibleMessages.length} messages`,
          keywords: "search find grep chat messages",
          shortcut: formatShortcut("mod+F"),
          onSelect: () => {
            if (splitOpen && focusedPane === "secondary") setSplitChatSearchOpen(true);
            else setChatSearchOpen(true);
          },
        },
        {
          id: "act-export-md",
          group: "action",
          title: "Export Chat to Markdown (.md)",
          subtitle: activeSessionTitle || activeProject?.name || "Download conversation",
          keywords: "export download markdown md save transcript",
          onSelect: () => handleExportChatMarkdown(),
        },
        {
          id: "act-copy-md",
          group: "action",
          title: "Copy Chat as Markdown",
          subtitle: "Copy formatted conversation to clipboard",
          keywords: "copy markdown clipboard transcript",
          onSelect: () => void handleCopyChatMarkdown(),
        }
      );
    }

    if (hiddenProjectKeys.length > 0) {
      items.push({
        id: "act-unhide-all",
        group: "action",
        title: `Show All Hidden Projects (${hiddenProjectKeys.length})`,
        subtitle: "Restore hidden projects back into the sidebar",
        keywords: "unhide restore show projects sidebar",
        onSelect: () => handleUnhideAllProjects(),
      });
    }

    // 2. Prompt Templates
    for (const tpl of promptTemplates) {
      items.push({
        id: `tpl-${tpl.id}`,
        group: "template",
        title: tpl.title,
        subtitle: tpl.description || tpl.content.slice(0, 90),
        keywords: `/${tpl.slug} ${tpl.slug} ${tpl.category} template prompt`,
        badge: `/${tpl.slug}`,
        onSelect: () => handleInsertPromptTemplate(tpl.content),
      });
    }

    // 3. Projects (local + online peer)
    const addProjectCmd = (machine: MachineTarget, proj: ProjectInfo, machineLabel: string) => {
      const hidden = hiddenProjectKeysSet.has(makeHiddenProjectKey(machine, proj.path));
      const isActive = activeMachine === machine && activeDirectory === proj.path;
      items.push({
        id: `proj-${machine}-${proj.path}`,
        group: "project",
        title: proj.name,
        subtitle: `${machineLabel} · ${proj.path}`,
        keywords: `${machineLabel} project folder ${hidden ? "hidden" : ""}`,
        badge: hidden ? "hidden" : machine === "peer" ? machineLabel : undefined,
        active: isActive,
        onSelect: () => {
          if (hidden) handleUnhideProject(machine, proj);
          setActiveMachine(machine);
          setActiveDirectory(proj.path);
          setActiveSessionId(null);
          setMessages([]);
          setPrimaryTabs((prev) =>
            visibleMessages.length === 0
              ? updateActiveTabTarget(prev, { machine, directory: proj.path, title: proj.name })
              : addDraftTab(prev, machine, proj.path, proj.name)
          );
          setFocusedPane("primary");
          void loadSessionsFor(machine, proj.path);
        },
      });
    };

    for (const proj of localProjects) addProjectCmd("local", proj, localMachineName);
    if (peerStatus?.online) {
      for (const proj of peerProjects) addProjectCmd("peer", proj, peerStatus.name || "Remote");
    }

    // 4. Recent Sessions across all projects
    const allSessions: Array<{
      machine: MachineTarget;
      dir: string;
      sess: OcSession;
      projectLabel: string;
    }> = [];
    for (const [key, list] of Object.entries(sessionsByKey)) {
      const sep = key.indexOf(":");
      if (sep < 0) continue;
      const machine = key.slice(0, sep) as MachineTarget;
      const dir = key.slice(sep + 1);
      const projList = machine === "local" ? localProjects : peerProjects;
      const matchedProj = projList.find((p) => p.path === dir);
      const projectLabel =
        matchedProj?.name || (machine === "local" ? "Quick Chat" : peerStatus?.name || "Remote");
      for (const sess of list) {
        if (sess.parentID) continue;
        allSessions.push({ machine, dir, sess, projectLabel });
      }
    }
    allSessions.sort((a, b) => (b.sess.time?.updated || 0) - (a.sess.time?.updated || 0));
    for (const entry of allSessions.slice(0, 30)) {
      items.push({
        id: `sess-${entry.machine}-${entry.sess.id}`,
        group: "session",
        title: entry.sess.title || "Untitled chat",
        subtitle: `${entry.projectLabel} · ${entry.machine === "local" ? localMachineName : peerStatus?.name || "Remote"}`,
        keywords: `${entry.projectLabel} chat session`,
        active: activeSessionId === entry.sess.id && activeMachine === entry.machine,
        onSelect: () => {
          setActiveMachine(entry.machine);
          setActiveDirectory(entry.dir);
          setActiveSessionId(entry.sess.id);
          setPrimaryTabs((prev) =>
            openSessionInTabs(prev, {
              machine: entry.machine,
              directory: entry.dir,
              sessionId: entry.sess.id,
              title: entry.sess.title || entry.projectLabel,
            })
          );
          setFocusedPane("primary");
        },
      });
    }

    // 5. Curated Themes (instant live switch)
    for (const theme of STUDIO_THEMES) {
      items.push({
        id: `theme-${theme.id}`,
        group: "theme",
        title: `Theme: ${theme.name}`,
        subtitle: theme.tagline,
        keywords: `theme color dark palette ${theme.name}`,
        swatch: theme.preview.accent,
        active: appearance.themeId === theme.id,
        onSelect: () => {
          handleChangeAppearance({ ...appearance, themeId: theme.id });
          showToast(`Theme: ${theme.name}`);
        },
      });
    }

    // 6. Connected AI Models
    if (catalog) {
      const connectedSet = new Set(catalog.connected || []);
      const providers = [...(catalog.all || [])].sort((a, b) => {
        const ac = connectedSet.has(a.id) ? 0 : 1;
        const bc = connectedSet.has(b.id) ? 0 : 1;
        return ac - bc;
      });
      for (const prov of providers) {
        if (!connectedSet.has(prov.id) && prov.id !== "opencode" && prov.id !== "lmstudio") {
          continue;
        }
        for (const model of Object.values(prov.models || {})) {
          const isCurrent =
            selectedModel?.providerID === prov.id && selectedModel?.modelID === model.id;
          items.push({
            id: `model-${prov.id}-${model.id}`,
            group: "model",
            title: model.name || model.id,
            subtitle: `${prov.name || prov.id} · ${model.id}`,
            keywords: `model llm ${prov.id} ${prov.name} ${model.id}`,
            badge: prov.id,
            active: isCurrent,
            onSelect: () => {
              handleSelectModel({ providerID: prov.id, modelID: model.id });
              showToast(`Model: ${model.name || model.id}`);
            },
          });
        }
      }
    }

    return items;
  }, [
    activeProject,
    activeMachine,
    activeDirectory,
    localProjectsRoot,
    createSessionInDir,
    openPromptLibrary,
    splitOpen,
    toggleSplitView,
    openSettings,
    sidebarOpen,
    inspectorOpen,
    terminalOpen,
    composerText,
    visibleMessages.length,
    focusedPane,
    activeSessionTitle,
    handleExportChatMarkdown,
    handleCopyChatMarkdown,
    hiddenProjectKeys.length,
    handleUnhideAllProjects,
    promptTemplates,
    handleInsertPromptTemplate,
    hiddenProjectKeysSet,
    handleUnhideProject,
    loadSessionsFor,
    localProjects,
    localMachineName,
    peerStatus?.online,
    peerStatus?.name,
    peerProjects,
    sessionsByKey,
    activeSessionId,
    appearance,
    handleChangeAppearance,
    showToast,
    catalog,
    selectedModel,
    handleSelectModel,
  ]);

  return (
    <div className="h-screen w-screen overflow-hidden bg-[#0b0c0f] text-[#edf0f5] flex">
      {sidebarOpen && (
        <Sidebar
          localMachineName={localMachineName}
          localPlatform={localPlatform}
          localProjectsRoot={localProjectsRoot}
          localProjects={localProjects}
          peerStatus={peerStatus}
          peerProjectsRoot={peerProjectsRoot}
          peerProjects={peerProjects}
          onRefreshPeer={() => void refreshPeerMachine()}
          activeMachine={activeMachine}
          activeDirectory={activeDirectory}
          activeProject={activeProject}
          sessionsByKey={sessionsByKey}
          activeSessionId={activeSessionId}
          secondarySessionId={splitOpen ? splitTarget?.sessionId || null : null}
          sessionStatuses={sessionStatuses}
          expandedKeys={expandedKeys}
          onToggleExpand={(machine, dir) => {
            const key = machineDirKey(machine, dir);
            setExpandedKeys((prev) => {
              const next = !prev[key];
              if (next) void loadSessionsFor(machine, dir);
              return { ...prev, [key]: next };
            });
          }}
          onSelectProject={(machine, proj) => {
            if (splitOpen && focusedPane === "secondary") {
              setSecondaryTabs((prev) => addDraftTab(prev, machine, proj.path, proj.name));
              setSplitTarget({ machine, directory: proj.path, sessionId: null });
              void loadSessionsFor(machine, proj.path);
              return;
            }
            setPrimaryTabs((prev) => addDraftTab(prev, machine, proj.path, proj.name));
            setActiveMachine(machine);
            setActiveDirectory(proj.path);
            setActiveSessionId(null);
            setMessages([]);
            void loadSessionsFor(machine, proj.path);
          }}
          onSelectSession={(machine, dir, sessionId) => {
            if (splitOpen && focusedPane === "secondary") {
              setSplitTarget({ machine, directory: dir, sessionId });
              return;
            }
            setActiveMachine(machine);
            setActiveDirectory(dir);
            setActiveSessionId(sessionId);
          }}
          onOpenInSplit={openInSplit}
          onCreateChatInDir={(machine, dir) => void createSessionInDir(machine, dir)}
          onCreateGeneralChat={() => void createSessionInDir("local", localProjectsRoot)}
          onOpenCreateProject={(machine) => setCreateProjectModalMachine(machine)}
          onDeleteSession={async (machine, dir, id) => {
            try {
              await getOcApi(machine).deleteSession(dir, id);
              const key = machineDirKey(machine, dir);
              setSessionsByKey((prev) => ({
                ...prev,
                [key]: (prev[key] || []).filter((s) => s.id !== id),
              }));
              setPrimaryTabs((prev) => removeSessionFromTabs(prev, machine, id));
              setSecondaryTabs((prev) => removeSessionFromTabs(prev, machine, id));
              if (activeSessionId === id) {
                setActiveSessionId(null);
                setMessages([]);
              }
              if (splitTarget?.sessionId === id) {
                setSplitTarget((prev) => (prev ? { ...prev, sessionId: null } : null));
              }
            } catch (e) {
              showToast(e instanceof Error ? e.message : "Delete failed");
            }
          }}
          onForkSession={async (machine, dir, id) => {
            try {
              const forked = await getOcApi(machine).forkSession(dir, id);
              const key = machineDirKey(machine, dir);
              setSessionsByKey((prev) => ({
                ...prev,
                [key]: [forked, ...(prev[key] || [])],
              }));
              setActiveMachine(machine);
              setActiveDirectory(dir);
              setActiveSessionId(forked.id);
              showToast("Session forked");
            } catch (e) {
              showToast(e instanceof Error ? e.message : "Fork failed");
            }
          }}
          sseConnected={sseConnected}
          health={localHealth}
          onPickProjectsFolder={
            window.studioDesktop?.pickFolder
              ? async () => {
                  const picked = await window.studioDesktop?.pickFolder?.();
                  if (!picked) return;
                  try {
                    const res = await getStudioApi("local").setProjectsRoot(picked);
                    setLocalProjectsRoot(res.root);
                    setLocalProjects(res.projects);
                    setActiveMachine("local");
                    setActiveDirectory(res.projects[0]?.path || res.root);
                    setActiveSessionId(null);
                    setMessages([]);
                    void Promise.all([
                      loadSessionsFor("local", res.root),
                      ...res.projects.slice(0, 4).map((p) => loadSessionsFor("local", p.path)),
                    ]);
                    showToast(`Projects folder: ${res.root}`);
                  } catch (err) {
                    showToast(
                      err instanceof Error ? err.message : "Failed to switch projects folder"
                    );
                  }
                }
              : undefined
          }
          onOpenSettings={(tab) => openSettings(tab || "providers")}
          onCollapse={() => setSidebarOpen(false)}
          hiddenProjectKeys={hiddenProjectKeysSet}
          onHideProject={handleHideProject}
          onUnhideProject={handleUnhideProject}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
          onOpenPromptLibrary={() => openPromptLibrary("")}
        />
      )}

      {/* Main workspace column */}
      <main className="flex-1 min-w-0 h-full flex flex-col relative overflow-hidden">
        <TopBar
          sidebarOpen={sidebarOpen}
          onOpenSidebar={() => setSidebarOpen(true)}
          inspectorOpen={inspectorOpen}
          inspectorTab={inspectorTab}
          onToggleInspector={(tab) => {
            if (tab === "providers") {
              openSettings("providers");
              return;
            }
            if (tab) {
              setInspectorOpen(true);
              setInspectorTab(tab);
            } else {
              setInspectorOpen((v) => !v);
            }
          }}
          splitOpen={splitOpen}
          onToggleSplit={toggleSplitView}
          onSwapSplit={swapSplitPanes}
          terminalOpen={terminalOpen}
          onToggleTerminal={() => setTerminalOpen((v) => !v)}
          targetPicker={{ ...primaryTargetPicker, hasMessages: visibleMessages.length > 0 }}
          catalog={catalog}
          selectedModel={selectedModel}
          onSelectModel={handleSelectModel}
          onRefreshModels={refreshProviders}
          onSyncLocal={async () => {
            const res = await getStudioApi(activeMachine).syncLocalProviders();
            await refreshProviders();
            showToast(
              `LM Studio (${activeMachineName}) synced: ${res.lmstudio.models.join(", ") || "no loaded models"}`
            );
          }}
          agents={agents}
          selectedAgent={selectedAgent}
          onSelectAgent={handleSelectAgent}
          trustMode={trustMode}
          onChangeTrustMode={(m) => void handleChangeTrustMode(m)}
          toolsPreferences={activeToolsPreferences}
          toolsCatalog={activeToolsCatalog ?? undefined}
          onToolsChange={handleToolsChange}
          reasoningEffort={reasoningEffort}
          onSelectEffort={handleSelectEffort}
          contextUsed={contextUsed}
          contextLimit={contextLimit}
          contextBreakdown={contextBreakdown}
          isPostCompaction={isPostCompaction}
          compactionFromTokens={compactionFromTokens}
          autoCompact={autoCompact}
          onChangeAutoCompact={handleChangeAutoCompact}
          canCompact={Boolean(activeSessionId && selectedModel)}
          isBusy={isBusy}
          onCompact={() => void handleCompactSession()}
          onOpenCommandPalette={() => setCommandPaletteOpen(true)}
          hasMessages={visibleMessages.length > 0}
          chatSearchOpen={chatSearchOpen}
          onToggleChatSearch={() => setChatSearchOpen((v) => !v)}
          onExportMarkdown={handleExportChatMarkdown}
          activeMachine={activeMachine}
          activeProjectPath={activeDirectory}
          onOpenWorktreeDir={handleOpenWorktreeDir}
          onSendBgOutputToChat={(txt) =>
            setComposerText((prev) => (prev ? `${prev}\n\n${txt}` : txt))
          }
          onOpenRewind={() => setRewindOpen(true)}
        />

        {toast && (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-xl bg-[#182032] border border-[#35466b] text-[12.5px] text-slate-100 shadow-2xl">
            {toast}
          </div>
        )}

        {connectionError && (
          <div className="px-4 sm:px-6 pt-2">
            <div className="max-w-4xl mx-auto flex items-center justify-between gap-3 px-3.5 py-2 rounded-2xl bg-rose-950/35 border border-rose-500/35 text-[12px] text-rose-200">
              <span className="truncate">{connectionError}</span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    setConnectionError(null);
                    await Promise.all([
                      refreshProviders(),
                      refreshPeerMachine(),
                      activeDirectory && activeSessionId
                        ? getOcApi(activeMachine)
                            .listMessages(activeDirectory, activeSessionId)
                            .then(setMessages)
                            .catch(() => {})
                        : Promise.resolve(),
                    ]);
                  }}
                  className="px-2.5 py-1 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-100 font-medium cursor-pointer"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => setConnectionError(null)}
                  className="px-2 py-1 text-rose-300/80 hover:text-white cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        )}

        <div ref={splitContainerRef} className="flex-1 min-h-0 flex relative overflow-hidden">
          <div
            onMouseDown={() => {
              if (splitOpen) setFocusedPane("primary");
            }}
            onDragOver={(e) => {
              if (hasChatDragData(e.dataTransfer)) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                setPrimaryDragOver(true);
                return;
              }
              if (hasExternalFileDrag(e.dataTransfer, Boolean(getActiveDragPayload()))) {
                e.preventDefault();
                e.dataTransfer.dropEffect = "copy";
                setPrimaryFileDragOver(true);
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setPrimaryDragOver(false);
                setPrimaryFileDragOver(false);
              }
            }}
            onDrop={(e) => {
              const payload = readDragPayload(e.dataTransfer);
              setPrimaryDragOver(false);
              setPrimaryFileDragOver(false);
              setActiveDragPayload(null);
              if (payload) {
                e.preventDefault();
                handleDropChatOnPane("primary", payload);
                return;
              }
              if (hasExternalFileDrag(e.dataTransfer, false)) {
                e.preventDefault();
                e.stopPropagation();
                void primaryComposerRef.current?.attachFromDataTransfer(e.dataTransfer);
              }
            }}
            style={splitOpen ? { width: `${splitRatio}%` } : undefined}
            className={`min-w-0 overflow-hidden h-full flex flex-col relative ${
              splitOpen
                ? `shrink-0 border-t-2 transition-colors ${
                    primaryDragOver
                      ? "border-t-[#5b8cff] ring-1 ring-inset ring-[#5b8cff]/45"
                      : focusedPane === "primary"
                        ? "border-t-[#5b8cff]"
                        : "border-t-transparent"
                  }`
                : primaryDragOver
                  ? "flex-1 ring-1 ring-inset ring-[#5b8cff]/40"
                  : "flex-1"
            }`}
          >
            {primaryFileDragOver && (
              <div className="absolute inset-2 z-50 rounded-2xl border-2 border-dashed border-[#5b8cff]/80 bg-[#0b0e18]/75 backdrop-blur-[2px] flex items-center justify-center pointer-events-none">
                <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-[#131826]/95 border border-[#5b8cff]/45 shadow-2xl text-[#b6ceff] text-[13px] font-medium">
                  <ImagePlus className="w-4 h-4 text-[#7aa2ff]" />
                  <span>Drop image or file to attach</span>
                </div>
              </div>
            )}
            <PaneTabBar
              paneId="primary"
              tabs={primaryTabs.tabs}
              activeTabId={primaryTabs.activeTabId}
              accent="blue"
              focused={!splitOpen || focusedPane === "primary"}
              localMachineName={localMachineName}
              peerMachineName={peerStatus?.name || "Remote"}
              localIsMac={localPlatform === "darwin"}
              peerIsMac={
                peerStatus?.platform === "darwin" || /mac/i.test(peerStatus?.name || "")
              }
              sessionStatuses={sessionStatuses}
              onSelectTab={selectPrimaryTab}
              onNewTab={newPrimaryTab}
              onCloseTab={closePrimaryTab}
              onDropChat={(payload, idx) => handleDropChatOnPane("primary", payload, idx)}
            />

            {splitOpen && (
              <div className="@container h-11 shrink-0 px-2 bg-[#0f1219] border-b border-[#1d2331] flex items-center justify-between gap-1.5 overflow-hidden">
                <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      focusedPane === "primary"
                        ? "bg-[#5b8cff] shadow-[0_0_6px_rgba(91,140,255,0.9)]"
                        : "bg-slate-600"
                    }`}
                    title={
                      focusedPane === "primary"
                        ? "Focused pane (sidebar clicks open here)"
                        : "Click pane to focus"
                    }
                  />
                  <ChatModeControls
                    agents={agents}
                    agent={selectedAgent}
                    onSelectAgent={handleSelectAgent}
                    trustMode={trustMode}
                    onChangeTrustMode={(m) => void handleChangeTrustMode(m)}
                    toolsPreferences={activeToolsPreferences}
                    toolsCatalog={activeToolsCatalog ?? undefined}
                    onToolsChange={handleToolsChange}
                  />
                  <ModelPicker
                    catalog={catalog}
                    selected={selectedModel}
                    compact
                    onSelect={handleSelectModel}
                    onOpenProviders={() => openSettings("providers")}
                    onRefreshModels={refreshProviders}
                    onSyncLocal={async () => {
                      const res = await getStudioApi(activeMachine).syncLocalProviders();
                      await refreshProviders();
                      showToast(
                        `LM Studio (${activeMachineName}) synced: ${res.lmstudio.models.join(", ") || "no loaded models"}`
                      );
                    }}
                  />
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <ContextReasoningPill
                    catalog={catalog}
                    selectedModel={selectedModel}
                    reasoningEffort={reasoningEffort}
                    onSelectEffort={handleSelectEffort}
                    contextUsed={contextUsed}
                    contextLimit={contextLimit}
                    contextBreakdown={contextBreakdown}
                    isPostCompaction={isPostCompaction}
                    compactionFromTokens={compactionFromTokens}
                    autoCompact={autoCompact}
                    onChangeAutoCompact={handleChangeAutoCompact}
                    onCompact={() => void handleCompactSession()}
                    canCompact={Boolean(activeSessionId && selectedModel)}
                    isBusy={isBusy}
                    compactLayout
                  />

                  <TargetPicker
                    {...primaryTargetPicker}
                    hasMessages={visibleMessages.length > 0}
                    compact
                  />
                </div>
              </div>
            )}

            <ChatStream
          messages={visibleMessages}
          isLoading={messagesLoading}
          isBusy={isBusy}
          isCompacting={isPrimaryCompacting}
          compactingFromTokens={
            compactingState?.sessionId === activeSessionId
              ? compactingState.fromTokens
              : compactionFromTokens
          }
          compactingAutoResume={Boolean(
            compactingState?.sessionId === activeSessionId
              ? compactingState.willAutoResume
              : pendingAutoResumeRef.current?.sessionId === activeSessionId
          )}
          sessionStatus={activeSessionId ? sessionStatuses[activeSessionId] : null}
          activeMachineName={activeMachineName}
          activeProject={activeProject}
          selectedModel={selectedModel}
          targetPicker={primaryTargetPicker}
          mcpCount={connectedMcpCount}
          skillsCount={skills.length}
          permissions={activePermissions}
          permissionReviews={permissionReviews}
          questions={activeQuestions}
          onReplyPermission={async (id, reply, message) => {
            if (!activeDirectory) return;
            manuallyRepliedPermIdsRef.current.add(id);
            await getOcApi(activeMachine).replyPermission(activeDirectory, id, reply, message);
            setPermissions((prev) => prev.filter((p) => p.id !== id));
            setPermissionReviews((prev) => {
              const next = { ...prev };
              delete next[id];
              return next;
            });
          }}
          onSaveProjectAllowRule={handleSaveProjectAllowRule}
          onReplyQuestion={async (id, answers) => {
            if (!activeDirectory) return;
            await getOcApi(activeMachine).replyQuestion(activeDirectory, id, answers);
            setQuestions((prev) => prev.filter((q) => q.id !== id));
          }}
          onRejectQuestion={async (id) => {
            if (!activeDirectory) return;
            await getOcApi(activeMachine).rejectQuestion(activeDirectory, id);
            setQuestions((prev) => prev.filter((q) => q.id !== id));
          }}
          onForkAt={async (messageId) => {
            if (!activeDirectory || !activeSessionId) return;
            try {
              const forked = await getOcApi(activeMachine).forkSession(
                activeDirectory,
                activeSessionId,
                messageId
              );
              const key = machineDirKey(activeMachine, activeDirectory);
              setSessionsByKey((prev) => ({
                ...prev,
                [key]: [forked, ...(prev[key] || [])],
              }));
              setActiveSessionId(forked.id);
              showToast("Forked from selected message");
            } catch (e) {
              showToast(e instanceof Error ? e.message : "Fork failed");
            }
          }}
          onRevertTo={async (messageId) => {
            if (!activeDirectory || !activeSessionId) return;
            try {
              // Restore reverted user prompt text into composer for quick editing
              const targetMsg = messages.find((m) => m.info.id === messageId);
              const restoredText = targetMsg?.parts
                .filter((p): p is { type: "text"; text: string; id: string; sessionID: string; messageID: string } => p.type === "text")
                .map((p) => p.text)
                .join("\n")
                .trim();

              const updatedSess = await getOcApi(activeMachine).revertSession(
                activeDirectory,
                activeSessionId,
                messageId
              );
              const key = machineDirKey(activeMachine, activeDirectory);
              setSessionsByKey((prev) => ({
                ...prev,
                [key]: (prev[key] || []).map((s) =>
                  s.id === activeSessionId
                    ? { ...s, ...updatedSess, revert: updatedSess?.revert || { messageID: messageId } }
                    : s
                ),
              }));
              if (restoredText) setComposerText(restoredText);
              void refreshProjectFilesAndDiff(activeMachine, activeDirectory);
              showToast("Reverted session & workspace state");
            } catch (e) {
              showToast(e instanceof Error ? e.message : "Revert failed");
            }
          }}
          onQuickPrompt={(promptText) => void handleSend(promptText, [])}
          onContinueInterrupted={handleContinueInterrupted}
          wasRecentlyAborted={Boolean(activeSessionId && lastAbortedSessionId === activeSessionId)}
          searchOpen={chatSearchOpen}
          onCloseSearch={() => setChatSearchOpen(false)}
          agents={agents}
          subagentLiveById={subagentLiveById}
          onLoadChildTrace={async (childSessionId) => {
            if (!activeDirectory) return [];
            return getOcApi(activeMachine).listMessages(activeDirectory, childSessionId);
          }}
          onAbortSubagent={(childSessionId, reason) => {
            if (!activeDirectory) return;
            void getOcApi(activeMachine)
              .abortSession(activeDirectory, childSessionId)
              .then(async () => {
                // Background child: the engine sends no notice on cancel — wake the orchestrator ourselves.
                const notice = buildBackgroundCancelNotice(messagesRef.current, childSessionId, reason);
                if (notice) {
                  const noticeIdentity: ChatToolsIdentity = {
                    machine: activeMachine,
                    directory: activeDirectory,
                    sessionId: notice.parentSessionId,
                  };
                  try {
                    // Preparing an inactive parent must never clobber the visible chat's
                    // picker; the controller scopes prefs/catalog to this identity.
                    const prepared = await toolsControllerRef.current.prepareForSend(
                      noticeIdentity,
                      () =>
                        getStudioApi(activeMachine)
                          .getSessionPrefs(notice.parentSessionId)
                          .then((r) => r.prefs),
                      () => getStudioApi(activeMachine).getToolsCatalog(activeDirectory)
                    );
                    await getOcApi(activeMachine).sendPromptAsync(
                      activeDirectory,
                      notice.parentSessionId,
                      {
                        agent: notice.agent,
                        model: notice.model,
                        variant: notice.variant,
                        parts: [{ type: "text", text: notice.text, synthetic: true }],
                        chatTools: toChatToolsPayload(
                          normalizeChatToolsPreferences(prepared.preferences),
                          prepared.catalog
                        ),
                      }
                    );
                  } catch (e) {
                    // Fail closed: never wake the orchestrator with a permissive `all`
                    // filter when its saved prefs/catalog could not be loaded.
                    showToast(
                      e instanceof Error ? e.message : "Failed to resume background notice"
                    );
                  }
                }
                showToast(
                  reason
                    ? `Watchdog stopped subagent: ${reason}`
                    : "Stopped subagent — returning control to orchestrator"
                );
              })
              .catch(() => {});
          }}
          watchdogMode={watchdogMode}
          onCycleWatchdogMode={() => {
            setWatchdogMode((cur) => {
              const next = nextWatchdogMode(cur);
              saveWatchdogMode(next);
              showToast(`Subagent Watchdog: ${next}`);
              return next;
            });
          }}
        />

        {revertedCount > 0 && activeSessionId && activeDirectory && (
          <div className="px-4 sm:px-6 pb-1">
            <div className="max-w-4xl mx-auto flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-[12px] text-amber-200">
              <span>
                Reverted {revertedCount} message{revertedCount > 1 ? "s" : ""}. Edit &amp; send a new prompt to branch here, or restore:
              </span>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const restored = await getOcApi(activeMachine).unrevertSession(
                      activeDirectory,
                      activeSessionId
                    );
                    const key = machineDirKey(activeMachine, activeDirectory);
                    setSessionsByKey((prev) => ({
                      ...prev,
                      [key]: (prev[key] || []).map((s) =>
                        s.id === activeSessionId ? { ...s, ...restored, revert: undefined } : s
                      ),
                    }));
                    void refreshProjectFilesAndDiff(activeMachine, activeDirectory);
                    showToast("Restored reverted messages");
                  } catch (e) {
                    showToast(e instanceof Error ? e.message : "Undo revert failed");
                  }
                }}
                className="px-2.5 py-1 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-100 font-medium cursor-pointer shrink-0"
              >
                Undo Revert
              </button>
            </div>
          </div>
        )}

            <Composer
              ref={primaryComposerRef}
              value={composerText}
              onChange={setComposerText}
              onSend={(txt, atts) => {
                if (activeQueueKey && pausedQueueKeys[activeQueueKey]) {
                  setPausedQueueKeys((prev) => ({ ...prev, [activeQueueKey]: false }));
                }
                return handleSend(txt, atts);
              }}
              onInterruptAndSend={(txt, atts) => handleInterruptAndSend(txt, atts)}
              onQueuePrompt={(txt, atts) => {
                if (!activeQueueKey) return;
                setQueuedPromptsBySession((prev) => enqueuePrompt(prev, activeQueueKey, txt, atts).map);
                setPausedQueueKeys((prev) => ({ ...prev, [activeQueueKey]: false }));
              }}
              queuedPrompts={activeQueuedPrompts}
              queuePaused={activeQueuePaused}
              onRemoveQueued={(id) => {
                if (!activeQueueKey) return;
                setQueuedPromptsBySession((prev) => removeQueuedPrompt(prev, activeQueueKey, id));
              }}
              onUpdateQueued={(id, nextText) => {
                if (!activeQueueKey) return;
                setQueuedPromptsBySession((prev) =>
                  updateQueuedPrompt(prev, activeQueueKey, id, nextText)
                );
              }}
              onEditQueued={(item) => {
                if (!activeQueueKey) return;
                setQueuedPromptsBySession((prev) => removeQueuedPrompt(prev, activeQueueKey, item.id));
                setComposerText((cur) => (cur ? `${cur}\n${item.text}` : item.text));
              }}
              onEditingQueuedChange={setIsEditingQueued}
              onRunQueuedNow={(id) => {
                if (!activeQueueKey) return;
                const { map: nextMap, item } = dequeuePrompt(queuedPromptsBySession, activeQueueKey, id);
                if (!item) return;
                setQueuedPromptsBySession(nextMap);
                setPausedQueueKeys((prev) => ({ ...prev, [activeQueueKey]: false }));
                if (isBusy) {
                  void handleInterruptAndSend(item.text, item.attachments);
                } else {
                  void handleSend(item.text, item.attachments);
                }
              }}
              onResumeQueue={() => {
                if (!activeQueueKey) return;
                setPausedQueueKeys((prev) => ({ ...prev, [activeQueueKey]: false }));
              }}
              onAbort={() => {
                pendingAutoResumeRef.current = null;
                if (activeSessionId) setLastAbortedSessionId(activeSessionId);
                if (activeQueueKey && activeQueuedPrompts.length > 0) {
                  setPausedQueueKeys((prev) => ({ ...prev, [activeQueueKey]: true }));
                }
                if (activeDirectory && activeSessionId) {
                  void getOcApi(activeMachine).abortSession(activeDirectory, activeSessionId);
                }
              }}
              isBusy={isBusy}
              disabled={!activeDirectory || !activeEngineHealthy}
              skills={skills}
              projectFiles={projectFilesFlat}
              modelLabel={`${activeMachineName} · ${modelLabel}`}
              onOpenPromptLibrary={(draft) => openPromptLibrary(draft || "")}
              onResolveSmartMention={handleResolveSmartMention}
              onOpenRewind={() => setRewindOpen(true)}
              isPlanMode={selectedAgent === "plan"}
              aboveComposer={
                <>
                  <TodoTrackerBar todos={sessionTodos} />
                  {selectedAgent === "plan" &&
                    !isBusy &&
                    (() => {
                      const plan = extractLatestPlanText(visibleMessages);
                      if (!plan) return null;
                      return (
                        <PlanActionBar
                          planText={plan.text}
                          busy={isBusy}
                          onApproveExecute={handleApproveExecutePlan}
                          onCleanContextExecute={handleCleanContextExecutePlan}
                          onExitPlanMode={() => handleSelectAgent("orchestrator")}
                        />
                      );
                    })()}
                </>
              }
            />
          </div>

          {splitOpen && splitTarget && (
            <>
              {/* Draggable split divider (double-click resets 50/50) */}
              <div
                onMouseDown={(e) => {
                  e.preventDefault();
                  draggingSplitRef.current = true;
                  document.body.style.cursor = "col-resize";
                  document.body.style.userSelect = "none";
                }}
                onDoubleClick={() => {
                  setSplitRatio(50);
                  localStorage.setItem(STORAGE_SPLIT_RATIO, "50");
                }}
                title="Drag to resize · Double-click to reset 50/50"
                className="w-1.5 shrink-0 bg-[#141822] hover:bg-[#5b8cff]/45 active:bg-[#5b8cff]/70 border-x border-[#1f2636] cursor-col-resize transition-colors"
              />
              <div className="flex-1 min-w-0 overflow-hidden h-full">
                <SplitPane
                  target={splitTarget}
                  onChangeTarget={(next) => {
                    if (next.sessionId) {
                      setSecondaryTabs((prev) =>
                        bindSessionToActiveTab(prev, {
                          machine: next.machine,
                          directory: next.directory,
                          sessionId: next.sessionId!,
                          title: findSessionTitle(next.machine, next.directory, next.sessionId),
                        })
                      );
                    }
                    setSplitTarget(next);
                  }}
                  tabs={secondaryTabs.tabs}
                  activeTabId={secondaryTabs.activeTabId}
                  globalSessionStatuses={sessionStatuses}
                  onSelectTab={selectSecondaryTab}
                  onNewTab={newSecondaryTab}
                  onCloseTab={closeSecondaryTab}
                  onDropChat={(payload, idx) => handleDropChatOnPane("secondary", payload, idx)}
                  focused={focusedPane === "secondary"}
                  onFocus={() => setFocusedPane("secondary")}
                  localMachineName={localMachineName}
                  localPlatform={localPlatform}
                  peerMachineName={peerStatus?.name || "Remote"}
                  peerPlatform={peerStatus?.platform || null}
                  peerOnline={Boolean(peerStatus?.online)}
                  onSelectPaneTarget={(machine, directory, label, hasMsgs) => {
                    if (!hasMsgs) {
                      setSecondaryTabs((prev) =>
                        updateActiveTabTarget(prev, { machine, directory, title: label })
                      );
                    } else {
                      setSecondaryTabs((prev) => addDraftTab(prev, machine, directory, label));
                    }
                    setSplitTarget({ machine, directory, sessionId: null });
                    setFocusedPane("secondary");
                    void loadSessionsFor(machine, directory);
                  }}
                  localProjects={localProjects}
                  peerProjects={peerProjects}
                  localProjectsRoot={localProjectsRoot}
                  peerProjectsRoot={peerProjectsRoot}
                  defaultModel={selectedModel}
                  defaultAgent={selectedAgent}
                  agents={agents}
                  defaultTrustMode={trustMode}
                  autoReviewRejectMode={autoReviewRejectMode}
                  mcpCount={connectedMcpCount}
                  skills={skills}
                  onSessionListChanged={(m, d, sess) => {
                    const key = machineDirKey(m, d);
                    setSessionsByKey((prev) => ({
                      ...prev,
                      [key]: [sess, ...(prev[key] || []).filter((s) => s.id !== sess.id)],
                    }));
                  }}
                  onOpenProviders={() => openSettings("providers")}
                  onClose={() => {
                    setSplitOpen(false);
                    setFocusedPane("primary");
                  }}
                  showToast={showToast}
                  onOpenPromptLibrary={(draft) => openPromptLibrary(draft || "")}
                  pendingInsertPrompt={splitInsertPrompt}
                  searchOpen={splitChatSearchOpen}
                  onCloseSearch={() => setSplitChatSearchOpen(false)}
                />
              </div>
            </>
          )}

          {/* Single-pane right-edge drop dock: drag any chat or tab here to open Split View */}
          {!splitOpen && chatDragActive && (
            <div
              onDragOver={(e) => {
                if (!hasChatDragData(e.dataTransfer)) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "move";
                setSplitDockDragOver(true);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setSplitDockDragOver(false);
                }
              }}
              onDrop={(e) => {
                const payload = readDragPayload(e.dataTransfer);
                setSplitDockDragOver(false);
                setChatDragActive(false);
                setActiveDragPayload(null);
                if (!payload) return;
                e.preventDefault();
                e.stopPropagation();
                handleDropChatOnPane("secondary", payload);
              }}
              className={`absolute top-9 right-2 bottom-2 w-[32%] max-w-[320px] min-w-[160px] z-40 rounded-2xl border-2 border-dashed flex items-center justify-center transition-all ${
                splitDockDragOver
                  ? "bg-violet-500/18 border-violet-400/85 text-violet-100 shadow-2xl shadow-violet-950/50"
                  : "bg-[#0f1320]/70 border-violet-400/35 text-violet-200/80 backdrop-blur-[2px]"
              }`}
            >
              <div className="px-4 py-2 rounded-xl bg-[#131726]/90 border border-violet-400/30 text-[12px] font-medium text-center">
                Drop here for Split View
              </div>
            </div>
          )}
        </div>

        <TerminalDrawer
          open={terminalOpen}
          machine={activeMachine}
          activeDirectory={activeDirectory || activeProjectsRoot}
          onClose={() => setTerminalOpen(false)}
        />
      </main>

      {inspectorOpen && (
        <InspectorDrawer
          machine={activeMachine}
          activeTab={inspectorTab}
          onSelectTab={setInspectorTab}
          projectPath={activeProject?.path || null}
          fileTree={fileTree}
          gitDiff={gitDiff}
          filesLoading={filesLoading}
          onRefreshFiles={() => {
            if (activeProject) void refreshProjectFilesAndDiff(activeMachine, activeProject.path);
          }}
          onInsertMention={(snippet) => setComposerText((prev) => prev + snippet)}
          localQuotas={localQuotas}
          peerQuotas={peerQuotas}
          quotasLoading={quotasLoading}
          onRefreshQuotas={() => void refreshQuotas(true)}
          telemetry={telemetry}
          telemetryLoading={telemetryLoading}
          onRefreshTelemetry={async () => {
            setTelemetryLoading(true);
            try {
              setTelemetry(await getStudioApi(activeMachine).getTelemetry(true));
            } finally {
              setTelemetryLoading(false);
            }
          }}
          mcpMap={mcpMap}
          skills={skills}
          onToggleMcp={async (name, connect) => {
            if (!activeDirectory) return;
            try {
              const oc = getOcApi(activeMachine);
              if (connect) await oc.connectMcp(name, activeDirectory);
              else await oc.disconnectMcp(name, activeDirectory);
              await refreshMcpSkillsTelemetry(activeMachine, activeDirectory);
            } catch (e) {
              showToast(e instanceof Error ? e.message : `Failed to toggle ${name}`);
            }
          }}
          onRefreshMcpSkills={() => {
            if (activeDirectory) void refreshMcpSkillsTelemetry(activeMachine, activeDirectory);
          }}
          catalog={catalog}
          authMethods={authMethods}
          onRefreshProviders={refreshProviders}
          autoReviewModel={autoReviewModel}
          onChangeAutoReviewModel={handleChangeAutoReviewModel}
          autoReviewRejectMode={autoReviewRejectMode}
          onChangeAutoReviewRejectMode={handleChangeAutoReviewRejectMode}
          autoReviewLog={autoReviewLog}
          onRefreshAutoReviewLog={refreshAutoReviewLog}
          onClearAutoReviewLog={handleClearAutoReviewLog}
          onOpenWorktreeDir={handleOpenWorktreeDir}
          onPermissionsChanged={setProjectPermissionRules}
        />
      )}

      <SettingsModal
        open={settingsOpen}
        initialTab={settingsTab}
        appearance={appearance}
        onChangeAppearance={handleChangeAppearance}
        machine={activeMachine}
        activeMachineLabel={activeMachineName}
        peerStatus={peerStatus}
        onRefreshPeer={() => void refreshPeerMachine()}
        onClose={() => setSettingsOpen(false)}
        health={localHealth}
        catalog={catalog}
        authMethods={authMethods}
        onRefreshProviders={refreshProviders}
        mcpMap={mcpMap}
        skills={skills}
        onToggleMcp={async (name, connect) => {
          if (!activeDirectory) return;
          try {
            const oc = getOcApi(activeMachine);
            if (connect) await oc.connectMcp(name, activeDirectory);
            else await oc.disconnectMcp(name, activeDirectory);
            await refreshMcpSkillsTelemetry(activeMachine, activeDirectory);
          } catch (e) {
            showToast(e instanceof Error ? e.message : `Failed to toggle ${name}`);
          }
        }}
        onRefreshMcpSkills={() => {
          if (activeDirectory) void refreshMcpSkillsTelemetry(activeMachine, activeDirectory);
        }}
        onInsertSkill={(name) => setComposerText((prev) => `${prev}Use skill @${name} `)}
        telemetry={telemetry}
        telemetryLoading={telemetryLoading}
        onRefreshTelemetry={async () => {
          setTelemetryLoading(true);
          try {
            setTelemetry(await getStudioApi(activeMachine).getTelemetry(true));
          } finally {
            setTelemetryLoading(false);
          }
        }}
        autoReviewModel={autoReviewModel}
        onChangeAutoReviewModel={handleChangeAutoReviewModel}
        autoReviewRejectMode={autoReviewRejectMode}
        onChangeAutoReviewRejectMode={handleChangeAutoReviewRejectMode}
        autoReviewLog={autoReviewLog}
        onRefreshAutoReviewLog={refreshAutoReviewLog}
        onClearAutoReviewLog={handleClearAutoReviewLog}
        onLoadSubagentsConfig={() => getStudioApi(activeMachine).getSubagentsConfig()}
        onSaveSubagentsConfig={(payload) =>
          getStudioApi(activeMachine).updateSubagentsConfig(payload)
        }
        onReloadAgents={async () => {
          if (activeDirectory) {
            await refreshMcpSkillsTelemetry(activeMachine, activeDirectory);
          }
        }}
        activeProjectPath={activeDirectory}
        onPermissionsChanged={setProjectPermissionRules}
      />

      <RewindModal
        open={rewindOpen}
        checkpoints={buildSessionCheckpoints(visibleMessages)}
        hasReverted={revertedCount > 0}
        onClose={() => setRewindOpen(false)}
        onRewind={handleVisualRewind}
        onUnrevert={async () => {
          if (!activeDirectory || !activeSessionId) return;
          const restored = await getOcApi(activeMachine).unrevertSession(
            activeDirectory,
            activeSessionId
          );
          const key = machineDirKey(activeMachine, activeDirectory);
          setSessionsByKey((prev) => ({
            ...prev,
            [key]: (prev[key] || []).map((s) =>
              s.id === activeSessionId ? { ...s, ...restored, revert: undefined } : s
            ),
          }));
          void refreshProjectFilesAndDiff(activeMachine, activeDirectory);
          showToast("Restored reverted messages");
        }}
      />

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        items={commandPaletteItems}
      />

      <PromptLibraryModal
        open={promptLibraryOpen}
        onClose={() => setPromptLibraryOpen(false)}
        templates={promptTemplates}
        onChangeTemplates={setPromptTemplates}
        onInsertTemplate={handleInsertPromptTemplate}
        initialDraftContent={promptLibraryDraft}
      />

      <CreateProjectModal
        open={createProjectModalMachine !== null}
        machine={createProjectModalMachine || "local"}
        machineName={
          createProjectModalMachine === "peer"
            ? peerStatus?.name || "Remote"
            : localMachineName
        }
        machinePlatform={
          createProjectModalMachine === "peer" ? peerStatus?.platform : localPlatform
        }
        projectsRoot={
          createProjectModalMachine === "peer" ? peerProjectsRoot : localProjectsRoot
        }
        onClose={() => setCreateProjectModalMachine(null)}
        onCreate={async (machine, payload: CreateProjectPayload) => {
          const res = await getStudioApi(machine).createProject(payload);
          if (machine === "peer") {
            setPeerProjects((prev) => [
              res.project,
              ...prev.filter((p) => p.path !== res.project.path),
            ]);
          } else {
            setLocalProjects((prev) => [
              res.project,
              ...prev.filter((p) => p.path !== res.project.path),
            ]);
          }
          setExpandedKeys((prev) => ({
            ...prev,
            [machineDirKey(machine, res.project.path)]: true,
          }));
          setActiveMachine(machine);
          setActiveDirectory(res.project.path);
          setActiveSessionId(null);
          void loadSessionsFor(machine, res.project.path);
          showToast(
            `Project "${res.project.name}" ready on ${
              machine === "peer" ? peerStatus?.name || "Remote" : localMachineName
            }`
          );
        }}
      />
    </div>
  );
}
