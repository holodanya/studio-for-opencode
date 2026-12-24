import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, X } from "lucide-react";
import { getOcApi, getStudioApi } from "../lib/api";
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
} from "../lib/contextMetrics";
import {
  DragChatPayload,
  getActiveDragPayload,
  hasChatDragData,
  PaneChatTab,
  readDragPayload,
  setActiveDragPayload,
} from "../lib/paneTabs";
import { hasExternalFileDrag } from "../lib/fileDrop";
import { filterMessagesForSession, sharedMessageCache } from "../lib/messageCache";
import {
  abortAndWaitUntilIdle,
  dequeuePrompt,
  enqueuePrompt,
  makeQueueKey,
  PromptQueueMap,
  removeQueuedPrompt,
  shouldDispatchQueuedPrompt,
  updateQueuedPrompt,
} from "../lib/promptQueue";
import { useSessionEvents } from "../hooks/useSessionEvents";
import {
  applySubagentLiveEvent,
  buildBackgroundCancelNotice,
  confirmBackgroundCancel,
  collectChildSessionLabels,
} from "../lib/subagentTelemetry";
import {
  loadWatchdogMode,
  nextWatchdogMode,
  saveWatchdogMode,
  type WatchdogMode,
} from "../lib/subagentWatchdog";
import { buildCompactionResumeParts, type ContinuePromptPayload } from "../lib/abortedResume";
import {
  ChatToolsSessionController,
  isRestrictiveToolsPreset,
  normalizeChatToolsPreferences,
  toChatToolsPayload,
  type ChatToolsIdentity,
} from "../lib/chatToolsSession";
import { formatShortcut } from "../lib/shortcuts";
import {
  buildAutoReviewRejectFeedback,
  extractLatestUserGoal,
  formatAutoReviewToast,
  resolveAutoReviewOutcome,
} from "../lib/autoReview";
import {
  AutoCompactSettings,
  AutoReviewRejectMode,
  AutoReviewUiState,
  ChatToolsPreset,
  MachineTarget,
  OcAgent,
  OcMessageBundle,
  OcPermissionRequest,
  OcProviderCatalog,
  OcQuestionRequest,
  OcSession,
  ProjectInfo,
  SelectedModel,
  SessionStatus,
  SkillEntry,
  SubagentLiveStats,
  TrustMode,
} from "../lib/types";
import { ModelPicker } from "./ModelPicker";
import { ChatModeControls } from "./ChatModeControls";
import { ContextReasoningPill } from "./ContextReasoningPill";
import { TargetPicker } from "./TargetPicker";
import { PaneTabBar } from "./PaneTabBar";
import { ChatStream } from "./ChatStream";
import { Composer, ComposerAttachment, ComposerHandle } from "./Composer";

const STORAGE_SPLIT_MODEL = "ocs.splitModel";
const STORAGE_SPLIT_EFFORT = "ocs.splitEffort";
const STORAGE_SPLIT_AGENT = "ocs.splitAgent";
const STORAGE_SPLIT_TRUST = "ocs.splitTrustMode";

function readStoredTrust(key: string): TrustMode | null {
  const v = localStorage.getItem(key);
  return v === "ask" || v === "auto-review" || v === "full-access" ? v : null;
}

export interface SplitPaneTarget {
  machine: MachineTarget;
  directory: string;
  sessionId: string | null;
}

/**
 * Tools identity for this pane. Draft (null-session) identities add a stable `draftKey`
 * so two "New chat" tabs in the same project can never share/bleed picker state. The
 * controller includes `draftKey` in the identity key for null-session identities itself.
 */
type ToolsIdentityInput = ChatToolsIdentity & { draftKey?: string };

function makeToolsIdentity(
  machine: MachineTarget,
  directory: string,
  sessionId: string | null,
  draftKey?: string | null
): ToolsIdentityInput {
  if (sessionId) return { machine, directory, sessionId };
  return {
    machine,
    directory,
    sessionId,
    draftKey: draftKey || `${machine}\u0000${directory}`,
  };
}

interface SplitPaneProps {
  target: SplitPaneTarget;
  onChangeTarget: (next: SplitPaneTarget) => void;
  tabs: PaneChatTab[];
  activeTabId: string | null;
  globalSessionStatuses: Record<string, SessionStatus>;
  onSelectTab: (tabId: string) => void;
  onNewTab: () => void;
  onCloseTab: (tabId: string) => void;
  onDropChat: (payload: DragChatPayload, insertIndex?: number) => void;
  focused: boolean;
  onFocus: () => void;
  localMachineName: string;
  localPlatform: string;
  peerMachineName: string;
  peerPlatform: string | null;
  peerOnline: boolean;
  onSelectPaneTarget: (
    machine: MachineTarget,
    directory: string,
    label: string,
    hasMessages: boolean
  ) => void;
  localProjects: ProjectInfo[];
  peerProjects: ProjectInfo[];
  localProjectsRoot: string;
  peerProjectsRoot: string;
  defaultModel: SelectedModel | null;
  defaultAgent: string;
  agents?: OcAgent[];
  /** Trust mode for chats that have none stored yet (this pane keeps its own afterwards). */
  defaultTrustMode: TrustMode;
  autoReviewRejectMode?: AutoReviewRejectMode;
  mcpCount: number;
  skills: SkillEntry[];
  onSessionListChanged: (machine: MachineTarget, dir: string, session: OcSession) => void;
  onOpenProviders: () => void;
  onClose: () => void;
  showToast: (msg: string) => void;
  onOpenPromptLibrary?: (draftContent?: string) => void;
  pendingInsertPrompt?: { id: number; text: string } | null;
  searchOpen?: boolean;
  onCloseSearch?: () => void;
}

export const SplitPane: React.FC<SplitPaneProps> = ({
  target,
  onChangeTarget,
  tabs,
  activeTabId,
  globalSessionStatuses,
  onSelectTab,
  onNewTab,
  onCloseTab,
  onDropChat,
  focused,
  onFocus,
  localMachineName,
  localPlatform,
  peerMachineName,
  peerPlatform,
  peerOnline,
  onSelectPaneTarget,
  localProjects,
  peerProjects,
  localProjectsRoot,
  peerProjectsRoot,
  defaultModel,
  defaultAgent,
  agents,
  defaultTrustMode,
  autoReviewRejectMode = "auto-reject",
  mcpCount,
  skills,
  onSessionListChanged,
  onOpenProviders,
  onClose,
  showToast,
  onOpenPromptLibrary,
  pendingInsertPrompt,
  searchOpen = false,
  onCloseSearch,
}) => {
  const { machine, directory, sessionId } = target;
  const [catalog, setCatalog] = useState<OcProviderCatalog | null>(null);
  const [subagentLiveById, setSubagentLiveById] = useState<Record<string, SubagentLiveStats>>({});
  const [selectedModel, setSelectedModel] = useState<SelectedModel | null>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_SPLIT_MODEL);
      return raw ? (JSON.parse(raw) as SelectedModel) : defaultModel;
    } catch {
      return defaultModel;
    }
  });
  const [reasoningEffort, setReasoningEffort] = useState<string>(
    () => localStorage.getItem(STORAGE_SPLIT_EFFORT) || "auto"
  );
  // Per-chat agent mode & trust mode (independent from the left pane)
  const [paneAgent, setPaneAgent] = useState<string>(
    () => localStorage.getItem(STORAGE_SPLIT_AGENT) || defaultAgent || "orchestrator"
  );
  const [trustMode, setTrustMode] = useState<TrustMode>(
    () => readStoredTrust(STORAGE_SPLIT_TRUST) || defaultTrustMode
  );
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
  const [sessionsByKey, setSessionsByKey] = useState<Record<string, OcSession[]>>({});
  const [lastAbortedSessionId, setLastAbortedSessionId] = useState<string | null>(null);
  const [watchdogMode, setWatchdogMode] = useState<WatchdogMode>(() => loadWatchdogMode());
  const [sessionStatuses, setSessionStatuses] = useState<Record<string, SessionStatus>>({});
  const [messages, setMessages] = useState<OcMessageBundle[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [permissions, setPermissions] = useState<OcPermissionRequest[]>([]);
  const [permissionReviews, setPermissionReviews] = useState<Record<string, AutoReviewUiState>>({});
  const reviewingPermIdsRef = useRef<Set<string>>(new Set());
  const manuallyRepliedPermIdsRef = useRef<Set<string>>(new Set());
  const messagesRef = useRef<OcMessageBundle[]>(messages);
  messagesRef.current = messages;
  const selectedModelRef = useRef<SelectedModel | null>(selectedModel);
  selectedModelRef.current = selectedModel;
  const trustModeRef = useRef<TrustMode>(trustMode);
  trustModeRef.current = trustMode;
  const [questions, setQuestions] = useState<OcQuestionRequest[]>([]);
  const [projectFilesFlat, setProjectFilesFlat] = useState<string[]>([]);
  const [composerText, setComposerText] = useState("");
  const [paneFileDragOver, setPaneFileDragOver] = useState(false);
  const composerRef = useRef<ComposerHandle>(null);
  const lastInsertedIdRef = useRef<number>(0);

  useEffect(() => {
    if (!pendingInsertPrompt || pendingInsertPrompt.id === lastInsertedIdRef.current) return;
    lastInsertedIdRef.current = pendingInsertPrompt.id;
    setComposerText((cur) => (cur ? `${cur}\n${pendingInsertPrompt.text}` : pendingInsertPrompt.text));
  }, [pendingInsertPrompt]);

  useEffect(() => {
    const clearFileDrag = () => setPaneFileDragOver(false);
    window.addEventListener("drop", clearFileDrag, true);
    window.addEventListener("dragend", clearFileDrag, true);
    return () => {
      window.removeEventListener("drop", clearFileDrag, true);
      window.removeEventListener("dragend", clearFileDrag, true);
    };
  }, []);
  const [compactingState, setCompactingState] = useState<{
    sessionId: string;
    fromTokens: number;
    willAutoResume: boolean;
  } | null>(null);
  const [queuedPromptsBySession, setQueuedPromptsBySession] = useState<PromptQueueMap>({});
  const [pausedQueueKeys, setPausedQueueKeys] = useState<Record<string, boolean>>({});
  const [isEditingQueued, setIsEditingQueued] = useState(false);
  const dispatchingQueueRef = useRef(false);
  const targetRef = useRef(target);
  targetRef.current = target;
  const activeTabIdRef = useRef<string | null>(activeTabId);
  activeTabIdRef.current = activeTabId;

  const lastSyncedSessionMsgRef = useRef<string | null>(null);
  const lastPrefsUpdatedAtRef = useRef<number>(0);
  const catalogRef = useRef<OcProviderCatalog | null>(null);
  catalogRef.current = catalog;
  // Per-chat Tools (MCP/group) filters. Bound to machine+directory+session during
  // render so switching chats resolves to `all` before any send can run.
  const toolsControllerRef = useRef(new ChatToolsSessionController());
  const [, setToolsRevision] = useState(0);
  const bumpTools = useCallback(() => setToolsRevision((v) => v + 1), []);
  const toolsIdentity: ToolsIdentityInput = makeToolsIdentity(
    machine,
    directory,
    sessionId,
    activeTabId
  );
  const activeToolsPreferences = toolsControllerRef.current.bind(toolsIdentity);
  const activeToolsCatalog = toolsControllerRef.current.catalogFor({ machine, directory });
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

  const machineName = machine === "peer" ? peerMachineName : localMachineName;
  const isMacMachine =
    machine === "peer"
      ? peerPlatform === "darwin" || /mac/i.test(peerMachineName)
      : localPlatform === "darwin";
  const activeProject = useMemo(() => {
    const list = machine === "peer" ? peerProjects : localProjects;
    return list.find((p) => p.path === directory) || null;
  }, [machine, peerProjects, localProjects, directory]);

  const refreshCatalog = useCallback(async () => {
    const oc = getOcApi(machine);
    try {
      const prov = await oc.listProviders(directory || undefined);
      setCatalog(prov);
      setSelectedModel((prev) => {
        if (prev) {
          const exists = prov.all.some(
            (p) => p.id === prev.providerID && Boolean(p.models?.[prev.modelID])
          );
          if (exists) return prev;
        }
        if (defaultModel) {
          const exists = prov.all.some(
            (p) => p.id === defaultModel.providerID && Boolean(p.models?.[defaultModel.modelID])
          );
          if (exists) return defaultModel;
        }
        return pickDefaultModel(prov) || prev;
      });
    } catch {
      // ignore
    }
  }, [machine, directory, defaultModel]);

  useEffect(() => {
    void refreshCatalog();
  }, [refreshCatalog]);

  // Tools catalog is read lazily per machine+directory only (never per session).
  // The controller caches/dedupes and never applies a stale directory response.
  useEffect(() => {
    if (!directory) return;
    const m = machine;
    const dir = directory;
    if (toolsControllerRef.current.catalogFor({ machine: m, directory: dir })) return;
    let cancelled = false;
    void toolsControllerRef.current
      .ensureCatalog({ machine: m, directory: dir }, (d) => getStudioApi(m).getToolsCatalog(d))
      .then(() => {
        if (!cancelled) bumpTools();
      });
    return () => {
      cancelled = true;
    };
  }, [machine, directory, bumpTools]);

  // Keep local LM Studio context length automatically synced in Split Pane too
  useEffect(() => {
    if (selectedModel?.providerID !== "lmstudio") return;
    const id = setInterval(() => {
      void refreshCatalog();
    }, 15_000);
    return () => clearInterval(id);
  }, [selectedModel?.providerID, refreshCatalog]);

  useEffect(() => {
    if (!directory) return;
    let cancelled = false;
    const oc = getOcApi(machine);
    const root = machine === "peer" ? peerProjectsRoot : localProjectsRoot;

    void Promise.all([
      oc.getSessionStatuses(directory).catch(() => ({})),
      oc.listPermissions(directory).catch(() => []),
      oc.listQuestions(directory).catch(() => []),
      directory !== root
        ? getStudioApi(machine)
            .getFilesTree(directory, 3)
            .then((r) => r.flat)
            .catch(() => [] as string[])
        : Promise.resolve([] as string[]),
    ]).then(([stMap, perms, qs, flat]) => {
      if (cancelled) return;
      setSessionStatuses((prev) => ({ ...prev, ...stMap }));
      setPermissions(perms);
      setQuestions(qs);
      setProjectFilesFlat(flat);
    });

    return () => {
      cancelled = true;
    };
  }, [machine, directory, localProjectsRoot, peerProjectsRoot]);

  useEffect(() => {
    if (!directory || !sessionId) {
      setMessages([]);
      setMessagesLoading(false);
      return;
    }
    const cached = sharedMessageCache.get(machine, directory, sessionId);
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
      .listMessages(directory, sessionId, { signal: controller.signal })
      .then((list) => {
        if (cancelled) return;
        sharedMessageCache.set(machine, directory, sessionId, list);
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
  }, [machine, directory, sessionId]);

  useSessionEvents({
    machine,
    directory,
    trustMode,
    state: {
      sessionsByKey,
      activeSessionId: sessionId,
      sessionStatuses,
      messages,
      permissions,
      questions,
    },
    onApplyState: (next) => {
      if (next.sessionsByKey !== sessionsByKey) setSessionsByKey(next.sessionsByKey);
      if (next.sessionStatuses !== sessionStatuses) setSessionStatuses(next.sessionStatuses);
      if (next.messages !== messages) {
        setMessages(next.messages);
        const cur = targetRef.current;
        if (cur.directory && cur.sessionId) {
          sharedMessageCache.set(cur.machine, cur.directory, cur.sessionId, next.messages);
        }
      }
      if (next.permissions !== permissions) setPermissions(next.permissions);
      if (next.questions !== questions) setQuestions(next.questions);
    },
    onRawEvent: (evt) => {
      setSubagentLiveById((prev) =>
        applySubagentLiveEvent(prev, evt, targetRef.current.sessionId)
      );
    },
    onRefreshDiff: () => {},
    onRefreshMessages: (m, d, sid) => {
      void getOcApi(m)
        .listMessages(d, sid)
        .then((list) => {
          sharedMessageCache.set(m, d, sid, list);
          const cur = targetRef.current;
          if (cur.machine === m && cur.directory === d && cur.sessionId === sid) {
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
    async (m: MachineTarget, d: string, perm: OcPermissionRequest) => {
      if (!perm?.id || !d) return;
      if (reviewingPermIdsRef.current.has(perm.id) || manuallyRepliedPermIdsRef.current.has(perm.id)) {
        return;
      }
      reviewingPermIdsRef.current.add(perm.id);
      setPermissionReviews((prev) => ({
        ...prev,
        [perm.id]: { status: "reviewing" },
      }));
      try {
        const verdict = await getStudioApi(m).autoReviewPermission({
          permission: perm.permission,
          patterns: perm.patterns || [],
          metadata: perm.metadata || {},
          directory: d,
          sessionID: perm.sessionID,
          userGoal: extractLatestUserGoal(messagesRef.current),
          model: selectedModelRef.current,
        });
        if (manuallyRepliedPermIdsRef.current.has(perm.id)) return;
        if (trustModeRef.current !== "auto-review") return;

        const rejectMode = autoReviewRejectMode;
        const resolved = resolveAutoReviewOutcome(verdict, rejectMode);

        if (resolved.action === "approve") {
          await getOcApi(m).replyPermission(d, perm.id, "once");
          setPermissions((prev) => prev.filter((p) => p.id !== perm.id));
          setPermissionReviews((prev) => {
            const next = { ...prev };
            delete next[perm.id];
            return next;
          });
          showToast(formatAutoReviewToast(perm, verdict, rejectMode));
        } else if (resolved.action === "reject") {
          await getOcApi(m).replyPermission(d, perm.id, "reject", resolved.feedback);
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
        if (trustModeRef.current === "auto-review" && autoReviewRejectMode === "auto-reject") {
          const reason = "Auto-Review subagent was unavailable to verify this action";
          await getOcApi(m)
            .replyPermission(d, perm.id, "reject", buildAutoReviewRejectFeedback(reason))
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
      }
    },
    [showToast, autoReviewRejectMode]
  );

  const isBusy = Boolean(
    sessionId &&
      (sessionStatuses[sessionId]?.type === "busy" ||
        sessionStatuses[sessionId]?.type === "retry")
  );

  useEffect(() => {
    if (!isBusy || !sessionId || !directory) return;
    let cancelled = false;
    const id = setInterval(() => {
      const oc = getOcApi(machine);
      oc.getSessionStatuses(directory)
        .then((statusMap) => {
          if (cancelled) return;
          const live = statusMap[sessionId];
          if (!live || live.type === "idle") {
            setSessionStatuses((prev) => ({ ...prev, [sessionId]: { type: "idle" } }));
            void oc
              .listMessages(directory, sessionId)
              .then((list) => {
                sharedMessageCache.set(machine, directory, sessionId, list);
                const cur = targetRef.current;
                if (
                  !cancelled &&
                  cur.machine === machine &&
                  cur.directory === directory &&
                  cur.sessionId === sessionId
                ) {
                  setMessages(list);
                }
              })
              .catch(() => {});
          } else {
            setSessionStatuses((prev) => ({ ...prev, [sessionId]: live }));
          }
        })
        .catch(() => {});
    }, 10_000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [isBusy, sessionId, directory, machine]);

  const {
    contextUsed,
    contextLimit,
    breakdown: contextBreakdown,
    latestAssistantId,
    isPostCompaction,
    compactionFromTokens,
  } = useMemo(
    () => extractContextMetrics(messages, catalog, selectedModel, isBusy),
    [messages, catalog, selectedModel, isBusy]
  );

  const runningToolNow = useMemo(() => hasActiveToolCall(messages), [messages]);

  const handleCompactPane = useCallback(
    async (opts?: { autoReason?: string; midRun?: boolean }) => {
      if (!directory || !sessionId || !selectedModel) return;
      if (compactingInFlightRef.current) return;
      compactingInFlightRef.current = true;
      const oc = getOcApi(machine);
      const targetSid = sessionId;
      setCompactingState({
        sessionId: targetSid,
        fromTokens: contextUsed,
        willAutoResume: Boolean(opts?.midRun),
      });
      try {
        if (opts?.midRun) {
          const provMeta = catalog?.all.find((p) => p.id === selectedModel.providerID);
          const validVariants = resolveSupportedVariants(provMeta?.models?.[selectedModel.modelID]);
          const safeVariant = resolveActiveVariant(validVariants, reasoningEffort) ?? undefined;
          pendingAutoResumeRef.current = {
            machine,
            directory,
            sessionId: targetSid,
            model: selectedModel,
            agent: paneAgent,
            variant: safeVariant,
          };
          await oc.abortSession(directory, targetSid).catch(() => {});
          await new Promise((r) => setTimeout(r, 450));
        } else {
          pendingAutoResumeRef.current = null;
        }
        showToast(opts?.autoReason || "Deep context compaction started (right pane)…");
        await oc.summarizeSession(directory, targetSid, selectedModel);
        const refreshed = await oc.listMessages(directory, targetSid).catch(() => null);
        if (refreshed && targetRef.current.sessionId === targetSid) {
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
        setCompactingState((cur) => (cur?.sessionId === targetSid ? null : cur));
      }
    },
    [machine, directory, sessionId, selectedModel, paneAgent, reasoningEffort, catalog, contextUsed, showToast]
  );

  const isPaneCompactingNow = Boolean(compactingState && compactingState.sessionId === sessionId);

  // Resume mid-run auto-compaction in right pane
  useEffect(() => {
    const pending = pendingAutoResumeRef.current;
    if (!pending) return;
    if (isBusy || isPaneCompactingNow || !isPostCompaction || pending.sessionId !== sessionId) return;
    pendingAutoResumeRef.current = null;
    const oc = getOcApi(pending.machine);
    setSessionStatuses((prev) => ({ ...prev, [pending.sessionId]: { type: "busy" } }));
    void oc
      .getSessionTodos(pending.directory, pending.sessionId)
      .then(async (freshTodos) => {
        const resumeIdentity: ChatToolsIdentity = {
          machine: pending.machine,
          directory: pending.directory,
          sessionId: pending.sessionId,
        };
        const resumeToken = toolsControllerRef.current.activeToken(resumeIdentity);
        // Same contract as an interactive send: load the chat's saved filters first and
        // abort the resume if the catalog needed for a restrictive preset is unavailable.
        const prepared = await toolsControllerRef.current.prepareForSend(
          resumeIdentity,
          () =>
            getStudioApi(pending.machine)
              .getSessionPrefs(pending.sessionId)
              .then((r) => r?.prefs ?? null),
          () => getStudioApi(pending.machine).getToolsCatalog(pending.directory)
        );
        const resumeTools = normalizeChatToolsPreferences(prepared.preferences);
        if (isRestrictiveToolsPreset(resumeTools.toolsPreset) && !prepared.catalog) {
          throw new Error("Tool catalog unavailable — refusing to resume with an unfiltered tool set");
        }
        if (prepared.catalog && toolsControllerRef.current.isCurrent(resumeToken)) bumpTools();
        return oc.sendPromptAsync(pending.directory, pending.sessionId, {
          model: pending.model,
          agent: pending.agent || undefined,
          variant: pending.variant,
          parts: buildCompactionResumeParts(freshTodos),
          chatTools: toChatToolsPayload(resumeTools, prepared.catalog),
        });
      })
      .then(() => showToast("Right pane auto-compact finished — resuming"))
      .catch(() => {
        setSessionStatuses((prev) => ({ ...prev, [pending.sessionId]: { type: "idle" } }));
      });
  }, [isBusy, isPaneCompactingNow, isPostCompaction, sessionId, showToast, bumpTools]);

  // Independent Auto-Compact trigger for right pane
  useEffect(() => {
    if (Date.now() - lastAutoCompactAtRef.current < 30_000) return;
    const decision = shouldTriggerAutoCompact({
      settings: autoCompact,
      sessionId,
      latestAssistantId,
      contextUsed,
      contextLimit,
      isBusy,
      hasRunningTool: runningToolNow,
      isPostCompaction,
      isCompactingInProgress: compactingInFlightRef.current,
      lastTriggeredKey: lastAutoCompactedKeyRef.current,
    });
    if (!decision || !directory || !selectedModel) return;
    lastAutoCompactedKeyRef.current = decision.key;
    lastAutoCompactAtRef.current = Date.now();
    const pct = Math.round((contextUsed / contextLimit) * 100);
    void handleCompactPane({
      midRun: decision.midRun,
      autoReason: decision.midRun
        ? `Right pane auto-compacting mid-run (${pct}% ≥ ${autoCompact.thresholdPct}%)…`
        : `Right pane auto-compacting (${pct}% ≥ ${autoCompact.thresholdPct}%)…`,
    });
  }, [
    autoCompact,
    sessionId,
    directory,
    selectedModel,
    latestAssistantId,
    contextUsed,
    contextLimit,
    isBusy,
    runningToolNow,
    isPostCompaction,
    handleCompactPane,
  ]);

  const persistPanePrefs = useCallback(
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
      const targetMachine = machineOverride || machine;
      const directoryForSave = directory;
      // Capture a save token for the identity this save actually targets. It is null for
      // an old/inactive chat (e.g. a send for a previously visible session), which must
      // still persist to that sid but must NEVER move the current pane's prefs clock.
      const saveTarget = toolsControllerRef.current.beginSave({
        machine: targetMachine,
        directory: directoryForSave,
        sessionId: sid,
      });
      if (saveTarget) {
        lastPrefsUpdatedAtRef.current = Math.max(lastPrefsUpdatedAtRef.current, Date.now() + 500);
      }
      void getStudioApi(targetMachine)
        .saveSessionPrefs({ sessionId: sid, ...partial })
        .then((res) => {
          if (!res?.prefs?.updatedAt) return;
          if (!toolsControllerRef.current.isSaveCurrent(saveTarget)) return;
          // Successful save for the still-current identity: release the local-dirty guard
          // and adopt the server-canonical prefs so later remote polls may apply again.
          toolsControllerRef.current.acknowledgeSave(saveTarget, res.prefs);
          const cur = targetRef.current;
          if (
            cur.machine !== targetMachine ||
            cur.directory !== directoryForSave ||
            cur.sessionId !== sid
          ) {
            return;
          }
          lastPrefsUpdatedAtRef.current = Math.max(
            lastPrefsUpdatedAtRef.current,
            res.prefs.updatedAt
          );
        })
        .catch(() => {});
    },
    [machine, directory]
  );

  // Sync per-session preferences (model, reasoning, auto-compact) from host Gateway
  useEffect(() => {
    lastPrefsUpdatedAtRef.current = 0;
    lastSyncedSessionMsgRef.current = null;
    setSessionAutoCompactByModel({});
    setLegacySessionAutoCompact(null);
    if (!sessionId) return;
    const sid = sessionId;
    let cancelled = false;

    const pullPrefs = async () => {
      try {
        const toolsInput: ChatToolsIdentity = { machine, directory, sessionId: sid };
        const toolsToken = toolsControllerRef.current.activeToken(toolsInput);
        const res = await getStudioApi(machine).getSessionPrefs(sid);
        const prefs = res?.prefs;
        if (cancelled || !prefs || prefs.sessionId !== targetRef.current.sessionId) return;
        // A response for a chat that is no longer the visible one (switched tab/machine/
        // directory while the request was in flight) must not move the current prefs clock.
        const cur = targetRef.current;
        if (
          cur.machine !== machine ||
          cur.directory !== directory ||
          cur.sessionId !== sid ||
          !toolsControllerRef.current.isCurrent(toolsToken)
        ) {
          return;
        }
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
          const list = agents || [];
          if (list.length === 0 || list.some((a) => a.name === prefs.agent && a.mode !== "subagent")) {
            setPaneAgent(prefs.agent);
          }
        }
        if (prefs.trustMode) {
          setTrustMode(prefs.trustMode);
        } else {
          persistPanePrefs(sid, { trustMode: trustModeRef.current });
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
        // Older gateway without /session-prefs falls back to message-based sync below
      }
    };

    void pullPrefs();
    const onFocus = () => void pullPrefs();
    window.addEventListener("focus", onFocus);
    const id = setInterval(() => {
      if (document.visibilityState === "visible") void pullPrefs();
    }, 4_000);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [machine, sessionId, directory, bumpTools]);

  const handleSelectPaneAgent = useCallback(
    (name: string) => {
      setPaneAgent(name);
      localStorage.setItem(STORAGE_SPLIT_AGENT, name);
      persistPanePrefs(sessionId, { agent: name });
    },
    [persistPanePrefs, sessionId]
  );

  const handleChangePaneTrust = useCallback(
    (mode: TrustMode) => {
      setTrustMode(mode);
      trustModeRef.current = mode;
      localStorage.setItem(STORAGE_SPLIT_TRUST, mode);
      persistPanePrefs(sessionId, { trustMode: mode });
      if (directory && mode === "full-access" && permissions.length > 0) {
        for (const p of permissions) {
          manuallyRepliedPermIdsRef.current.add(p.id);
          void getOcApi(machine).replyPermission(directory, p.id, "once").catch(() => {});
        }
        setPermissions([]);
        setPermissionReviews({});
      } else if (directory && mode === "auto-review" && permissions.length > 0) {
        for (const p of permissions) void handleAutoReviewPermission(machine, directory, p);
      }
      showToast(
        mode === "full-access"
          ? "Right chat: Full Access (this chat only)"
          : mode === "auto-review"
            ? "Right chat: Auto-Review"
            : "Right chat: Ask"
      );
    },
    [persistPanePrefs, sessionId, directory, machine, permissions, handleAutoReviewPermission, showToast]
  );

  const handleToolsChange = useCallback(
    (value: { toolsPreset: ChatToolsPreset; disabledTools: string[] }) => {
      const cur = targetRef.current;
      const input: ToolsIdentityInput = makeToolsIdentity(
        cur.machine,
        cur.directory,
        cur.sessionId,
        activeTabIdRef.current
      );
      const next = toolsControllerRef.current.applyPicker(input, value);
      if (!next) return;
      bumpTools();
      // Persist to the chat the change was made in (never to a stale/other session).
      persistPanePrefs(
        input.sessionId,
        { toolsPreset: next.toolsPreset, disabledTools: next.disabledTools },
        cur.machine
      );
    },
    [bumpTools, persistPanePrefs]
  );

  // Shift+Tab toggles Plan <-> Orchestrator for this pane while it is focused
  useEffect(() => {
    if (!focused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || !e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement | null)?.tagName === "SELECT") return;
      e.preventDefault();
      handleSelectPaneAgent(paneAgent === "plan" ? "orchestrator" : "plan");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focused, paneAgent, handleSelectPaneAgent]);

  const paneRunSettings = useMemo(() => extractSessionRunSettings(messages), [messages]);

  useEffect(() => {
    if (!sessionId || !catalog || !paneRunSettings.sourceMessageId) return;
    const msgKey = `${sessionId}:${paneRunSettings.sourceMessageId}`;
    if (lastSyncedSessionMsgRef.current === msgKey) return;
    const matchingMsgs = messages.filter((m) => m.info.sessionID === sessionId);
    if (matchingMsgs.length === 0) return;

    const latestMsg = matchingMsgs[matchingMsgs.length - 1];
    const rawTs = latestMsg.info.time?.completed || latestMsg.info.time?.created || 0;
    const latestMsgMs = rawTs > 1e12 ? rawTs : rawTs * 1000;
    if (lastPrefsUpdatedAtRef.current > 0 && lastPrefsUpdatedAtRef.current > latestMsgMs) {
      lastSyncedSessionMsgRef.current = msgKey;
      return;
    }

    let resolvedModel = selectedModel;
    if (paneRunSettings.model) {
      const prov = catalog.all.find((p) => p.id === paneRunSettings.model!.providerID);
      if (prov?.models?.[paneRunSettings.model.modelID]) {
        resolvedModel = paneRunSettings.model;
        setSelectedModel(paneRunSettings.model);
      }
    }
    if (paneRunSettings.variant && resolvedModel) {
      const prov = catalog.all.find((p) => p.id === resolvedModel.providerID);
      const valid = resolveSupportedVariants(prov?.models?.[resolvedModel.modelID]);
      if (valid.includes(paneRunSettings.variant)) {
        setReasoningEffort(paneRunSettings.variant);
      } else if (reasoningEffort !== "auto" && !valid.includes(reasoningEffort)) {
        setReasoningEffort("auto");
      }
    }
    if (paneRunSettings.agent) {
      const list = agents || [];
      if (list.length === 0 || list.some((a) => a.name === paneRunSettings.agent && a.mode !== "subagent")) {
        setPaneAgent(paneRunSettings.agent);
      }
    }
    lastSyncedSessionMsgRef.current = msgKey;
  }, [sessionId, catalog, paneRunSettings, messages, selectedModel, reasoningEffort, agents]);

  const handleSend = useCallback(
    async (
      text: string,
      attachments: ComposerAttachment[],
      opts?: { rawParts?: ContinuePromptPayload["parts"] }
    ) => {
      // Capture the target this send was started for. Every async step below (create,
      // prefs load, catalog load, persist) must use these, never the live props.
      const captured = targetRef.current;
      const sendMachine = captured.machine;
      const sendDirectory = captured.directory;
      const initialSid = captured.sessionId;
      const capturedTabId = activeTabIdRef.current;
      if (!sendDirectory) return;
      const oc = getOcApi(sendMachine);
      let sid = initialSid;
      const sendIdentity: ToolsIdentityInput = makeToolsIdentity(
        sendMachine,
        sendDirectory,
        initialSid,
        capturedTabId
      );
      const sendToken = toolsControllerRef.current.activeToken(sendIdentity);
      const sendTrustMode = trustMode;
      const sendModel = selectedModel;
      const sendAgent = paneAgent;
      const sendEffort = reasoningEffort;
      const sendAutoCompact = autoCompact;
      setLastAbortedSessionId(null);
      try {
        // Load the chat's saved filters (null for a new/draft chat -> keep the local
        // draft picker) and the catalog before sending. A catalog failure must abort the
        // send instead of silently falling back to "All" and running unfiltered tools.
        const prepared = await toolsControllerRef.current.prepareForSend(
          sendIdentity,
          () =>
            initialSid
              ? getStudioApi(sendMachine)
                  .getSessionPrefs(initialSid)
                  .then((r) => r?.prefs ?? null)
              : Promise.resolve(null),
          () => getStudioApi(sendMachine).getToolsCatalog(sendDirectory)
        );
        let sendTools = normalizeChatToolsPreferences(prepared.preferences);
        let sendToolsCatalog = prepared.catalog;
        if (isRestrictiveToolsPreset(sendTools.toolsPreset) && !sendToolsCatalog) {
          throw new Error("Tool catalog unavailable — refusing to send with an unfiltered tool set");
        }
        if (toolsControllerRef.current.isCurrent(sendToken)) bumpTools();

        if (!sid) {
          const created = await oc.createSession(sendDirectory, { trustMode: sendTrustMode });
          onSessionListChanged(sendMachine, sendDirectory, created);
          // Only adopt/bind + move the visible target if the draft is still the active
          // chat. A user who switched tab/directory while create was in flight keeps
          // their current target; this stale send just goes to its new session.
          const stillCurrent =
            toolsControllerRef.current.isCurrent(sendToken) &&
            targetRef.current.machine === sendMachine &&
            targetRef.current.directory === sendDirectory &&
            targetRef.current.sessionId === null &&
            activeTabIdRef.current === capturedTabId;
          if (stillCurrent) {
            // Preserve picker edits made while the session was being created.
            const latestDraftTools = normalizeChatToolsPreferences(
              toolsControllerRef.current.snapshotFor(sendIdentity)
            );
            if (isRestrictiveToolsPreset(latestDraftTools.toolsPreset) && !sendToolsCatalog) {
              throw new Error(
                "Tool catalog unavailable — refusing to send with an unfiltered tool set"
              );
            }
            sendTools = latestDraftTools;
            toolsControllerRef.current.adopt(
              { machine: sendMachine, directory: sendDirectory, sessionId: created.id },
              latestDraftTools,
              sendToken
            );
            bumpTools();
            onChangeTarget({ machine: sendMachine, directory: sendDirectory, sessionId: created.id });
          }
          sid = created.id;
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

        const provMeta = catalog?.all.find((p) => p.id === sendModel?.providerID);
        const validVariants = resolveSupportedVariants(provMeta?.models?.[sendModel?.modelID || ""]);
        const safeVariant = resolveActiveVariant(validVariants, sendEffort) ?? undefined;

        setSessionStatuses((prev) => ({ ...prev, [sid!]: { type: "busy" } }));
        const sendModelKey = getModelKey(sendModel);
        persistPanePrefs(
          sid,
          {
            model: sendModel,
            reasoningEffort: sendEffort,
            agent: sendAgent,
            trustMode: sendTrustMode,
            ...(sendModelKey ? { autoCompactByModel: { [sendModelKey]: sendAutoCompact } } : {}),
            toolsPreset: sendTools.toolsPreset,
            disabledTools: sendTools.disabledTools,
          },
          sendMachine
        );
        await oc.sendPromptAsync(sendDirectory, sid, {
          model: sendModel || undefined,
          agent: sendAgent || undefined,
          variant: safeVariant,
          parts,
          chatTools: toChatToolsPayload(sendTools, sendToolsCatalog),
        });
      } catch (e) {
        if (sid) setSessionStatuses((prev) => ({ ...prev, [sid!]: { type: "idle" } }));
        showToast(e instanceof Error ? e.message : "Failed to send prompt");
      }
    },
    [
      trustMode,
      selectedModel,
      paneAgent,
      reasoningEffort,
      autoCompact,
      catalog,
      persistPanePrefs,
      bumpTools,
      onChangeTarget,
      onSessionListChanged,
      showToast,
    ]
  );

  const handleContinueInterrupted = useCallback(
    (payload: ContinuePromptPayload) => {
      if (isBusy) return;
      showToast("Continuing interrupted work…");
      void handleSend(payload.visibleText, [], { rawParts: payload.parts });
    },
    [isBusy, handleSend, showToast]
  );

  const handleInterruptAndSend = useCallback(
    async (text: string, attachments: ComposerAttachment[]) => {
      if (!directory || !sessionId) {
        await handleSend(text, attachments);
        return;
      }
      dispatchingQueueRef.current = true;
      pendingAutoResumeRef.current = null;
      try {
        const oc = getOcApi(machine);
        showToast("Interrupting right pane and sending your prompt…");
        await abortAndWaitUntilIdle({
          sessionId,
          abort: () => oc.abortSession(directory, sessionId),
          getStatuses: () => oc.getSessionStatuses(directory),
        });
        await handleSend(text, attachments);
      } finally {
        dispatchingQueueRef.current = false;
      }
    },
    [machine, directory, sessionId, handleSend, showToast]
  );

  const childSessionIds = useMemo(
    () => new Set(Object.keys(collectChildSessionLabels(messages))),
    [messages]
  );
  const activePermissions = useMemo(
    () =>
      permissions.filter(
        (p) => !sessionId || p.sessionID === sessionId || childSessionIds.has(p.sessionID)
      ),
    [permissions, sessionId, childSessionIds]
  );
  const activeQuestions = useMemo(
    () =>
      questions.filter(
        (q) => !sessionId || q.sessionID === sessionId || childSessionIds.has(q.sessionID)
      ),
    [questions, sessionId, childSessionIds]
  );

  const paneQueueKey = makeQueueKey(machine, sessionId);
  const paneQueuedPrompts = paneQueueKey ? queuedPromptsBySession[paneQueueKey] || [] : [];
  const paneQueuePaused = paneQueueKey ? Boolean(pausedQueueKeys[paneQueueKey]) : false;
  const isPaneCompacting = Boolean(compactingState && compactingState.sessionId === sessionId);

  useEffect(() => {
    if (!paneQueueKey) return;
    if (dispatchingQueueRef.current) return;
    const ready = shouldDispatchQueuedPrompt({
      queueLength: paneQueuedPrompts.length,
      isBusy,
      isCompacting: isPaneCompacting,
      hasPendingAutoResume: Boolean(pendingAutoResumeRef.current),
      hasPendingInteraction: activePermissions.length > 0 || activeQuestions.length > 0,
      isPaused: paneQueuePaused,
      isEditingQueue: isEditingQueued,
      hasActiveSession: Boolean(sessionId && directory),
    });
    if (!ready) return;

    const timer = setTimeout(() => {
      if (dispatchingQueueRef.current) return;
      const list = queuedPromptsBySession[paneQueueKey] || [];
      if (list.length === 0) return;
      dispatchingQueueRef.current = true;
      const { map: nextMap, item } = dequeuePrompt(queuedPromptsBySession, paneQueueKey);
      if (!item) {
        dispatchingQueueRef.current = false;
        return;
      }
      setQueuedPromptsBySession(nextMap);
      showToast("Running queued follow-up (right pane)…");
      void handleSend(item.text, item.attachments).finally(() => {
        dispatchingQueueRef.current = false;
      });
    }, 350);
    return () => clearTimeout(timer);
  }, [
    paneQueueKey,
    paneQueuedPrompts.length,
    queuedPromptsBySession,
    isBusy,
    isPaneCompacting,
    activePermissions.length,
    activeQuestions.length,
    paneQueuePaused,
    isEditingQueued,
    sessionId,
    directory,
    handleSend,
    showToast,
  ]);

  const modelLabel = selectedModel
    ? `${selectedModel.providerID}/${selectedModel.modelID}`
    : "No model";

  const mergedStatuses = useMemo(
    () => ({ ...globalSessionStatuses, ...sessionStatuses }),
    [globalSessionStatuses, sessionStatuses]
  );

  const [paneDragOver, setPaneDragOver] = useState(false);

  const localIsMac = localPlatform === "darwin";
  const peerIsMac = peerPlatform === "darwin" || /mac/i.test(peerMachineName);

  const paneTargetPicker = useMemo(
    () => ({
      activeMachine: machine,
      activeDirectory: directory,
      activeProject,
      localMachineName,
      localIsMac,
      localProjectsRoot,
      localProjects,
      peerMachineName,
      peerIsMac,
      peerOnline,
      peerProjectsRoot,
      peerProjects,
      onSelectTarget: (nextMachine: MachineTarget, nextDir: string, label: string) => {
        onSelectPaneTarget(nextMachine, nextDir, label, messages.length > 0);
      },
    }),
    [
      machine,
      directory,
      activeProject,
      localMachineName,
      localIsMac,
      localProjectsRoot,
      localProjects,
      peerMachineName,
      peerIsMac,
      peerOnline,
      peerProjectsRoot,
      peerProjects,
      messages.length,
      onSelectPaneTarget,
    ]
  );

  const visiblePaneMessages = useMemo(
    () => filterMessagesForSession(messages, sessionId),
    [messages, sessionId]
  );

  const handleSendRef = useRef(handleSend);
  handleSendRef.current = handleSend;
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const onSessionListChangedRef = useRef(onSessionListChanged);
  onSessionListChangedRef.current = onSessionListChanged;
  const onChangeTargetRef = useRef(onChangeTarget);
  onChangeTargetRef.current = onChangeTarget;

  const handlePaneReplyPermission = useCallback(
    async (id: string, reply: "once" | "always" | "reject", msg?: string) => {
      const { machine: m, directory: d } = targetRef.current;
      if (!d) return;
      manuallyRepliedPermIdsRef.current.add(id);
      await getOcApi(m).replyPermission(d, id, reply, msg);
      setPermissions((prev) => prev.filter((p) => p.id !== id));
      setPermissionReviews((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
    },
    []
  );

  const handlePaneReplyQuestion = useCallback(async (id: string, answers: string[][]) => {
    const { machine: m, directory: d } = targetRef.current;
    if (!d) return;
    await getOcApi(m).replyQuestion(d, id, answers);
    setQuestions((prev) => prev.filter((q) => q.id !== id));
  }, []);

  const handlePaneRejectQuestion = useCallback(async (id: string) => {
    const { machine: m, directory: d } = targetRef.current;
    if (!d) return;
    await getOcApi(m).rejectQuestion(d, id);
    setQuestions((prev) => prev.filter((q) => q.id !== id));
  }, []);

  const handlePaneForkAt = useCallback(async (messageId: string) => {
    const { machine: m, directory: d, sessionId: sid } = targetRef.current;
    if (!d || !sid) return;
    try {
      const forked = await getOcApi(m).forkSession(d, sid, messageId);
      onSessionListChangedRef.current(m, d, forked);
      onChangeTargetRef.current({ machine: m, directory: d, sessionId: forked.id });
      showToastRef.current("Forked chat in right pane");
    } catch (e) {
      showToastRef.current(e instanceof Error ? e.message : "Fork failed");
    }
  }, []);

  const handlePaneRevertTo = useCallback(async (messageId: string) => {
    const { machine: m, directory: d, sessionId: sid } = targetRef.current;
    if (!d || !sid) return;
    try {
      await getOcApi(m).revertSession(d, sid, messageId);
      const refreshed = await getOcApi(m).listMessages(d, sid);
      setMessages(refreshed);
      showToastRef.current("Reverted message in right pane");
    } catch (e) {
      showToastRef.current(e instanceof Error ? e.message : "Revert failed");
    }
  }, []);

  const handlePaneQuickPrompt = useCallback((prompt: string) => {
    void handleSendRef.current(prompt, []);
  }, []);

  const handlePaneLoadChildTrace = useCallback(async (childSessionId: string) => {
    const { machine: m, directory: d } = targetRef.current;
    if (!d) return [];
    return getOcApi(m).listMessages(d, childSessionId);
  }, []);

  const handlePaneAbortSubagent = useCallback((childSessionId: string, reason?: string) => {
    const { machine: noticeMachine, directory: noticeDirectory } = targetRef.current;
    if (!noticeDirectory) return;
    void getOcApi(noticeMachine)
      .abortSession(noticeDirectory, childSessionId)
      .then(async () => {
        const notice = buildBackgroundCancelNotice(messagesRef.current, childSessionId, reason);
        if (notice) {
          try {
            const noticeIdentity: ChatToolsIdentity = {
              machine: noticeMachine,
              directory: noticeDirectory,
              sessionId: notice.parentSessionId,
            };
            const noticeToken = toolsControllerRef.current.activeToken(noticeIdentity);
            const prepared = await toolsControllerRef.current.prepareForSend(
              noticeIdentity,
              () =>
                getStudioApi(noticeMachine)
                  .getSessionPrefs(notice.parentSessionId)
                  .then((r) => r?.prefs ?? null),
              () => getStudioApi(noticeMachine).getToolsCatalog(noticeDirectory)
            );
            const noticeTools = normalizeChatToolsPreferences(prepared.preferences);
            if (isRestrictiveToolsPreset(noticeTools.toolsPreset) && !prepared.catalog) {
              throw new Error(
                "Tool catalog unavailable — refusing to send an unfiltered wake-up notice"
              );
            }
            if (prepared.catalog && toolsControllerRef.current.isCurrent(noticeToken)) {
              bumpTools();
            }
            const shouldNotify = await confirmBackgroundCancel(notice, childSessionId, (parentId) =>
              getOcApi(noticeMachine).listMessages(noticeDirectory, parentId)
            );
            if (!shouldNotify) {
              showToastRef.current("Subagent already finished");
              return;
            }
            await getOcApi(noticeMachine).sendPromptAsync(
              noticeDirectory,
              notice.parentSessionId,
              {
                agent: notice.agent,
                model: notice.model,
                variant: notice.variant,
                parts: [{ type: "text", text: notice.text, synthetic: true }],
                chatTools: toChatToolsPayload(noticeTools, prepared.catalog),
              }
            );
          } catch {
            // Fail closed
          }
        }
        showToastRef.current(
          reason
            ? `Watchdog stopped subagent: ${reason}`
            : "Stopped subagent in right pane"
        );
      })
      .catch(() => {});
  }, [bumpTools]);

  const handlePaneCycleWatchdogMode = useCallback(() => {
    setWatchdogMode((cur) => {
      const next = nextWatchdogMode(cur);
      saveWatchdogMode(next);
      showToastRef.current(`Subagent Watchdog: ${next}`);
      return next;
    });
  }, []);

  return (
    <section
      onMouseDown={onFocus}
      onDragOver={(e) => {
        if (hasChatDragData(e.dataTransfer)) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setPaneDragOver(true);
          return;
        }
        if (hasExternalFileDrag(e.dataTransfer, Boolean(getActiveDragPayload()))) {
          e.preventDefault();
          e.dataTransfer.dropEffect = "copy";
          setPaneFileDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setPaneDragOver(false);
          setPaneFileDragOver(false);
        }
      }}
      onDrop={(e) => {
        const payload = readDragPayload(e.dataTransfer);
        setPaneDragOver(false);
        setPaneFileDragOver(false);
        setActiveDragPayload(null);
        if (payload) {
          e.preventDefault();
          onDropChat(payload);
          return;
        }
        if (hasExternalFileDrag(e.dataTransfer, false)) {
          e.preventDefault();
          e.stopPropagation();
          void composerRef.current?.attachFromDataTransfer(e.dataTransfer);
        }
      }}
      className={`h-full min-w-0 overflow-hidden flex flex-col bg-canvas relative border-t transition-colors ${
        paneDragOver
          ? "border-t-accent ring-1 ring-inset ring-line-strong"
          : focused
            ? "border-t-accent"
            : "border-t-transparent"
      }`}
    >
      {paneFileDragOver && (
        <div className="absolute inset-2 z-50 rounded-2xl border border-dashed border-line-strong bg-canvas/80 flex items-center justify-center pointer-events-none">
          <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-elevated border border-line-medium shadow-xl text-ink text-[13px]">
            <ImagePlus className="w-4 h-4 text-ink-3" />
            <span>Drop image or file to attach</span>
          </div>
        </div>
      )}
      <PaneTabBar
        paneId="secondary"
        tabs={tabs}
        activeTabId={activeTabId}
        accent="violet"
        focused={focused}
        localMachineName={localMachineName}
        peerMachineName={peerMachineName}
        localIsMac={localIsMac}
        peerIsMac={peerIsMac}
        sessionStatuses={mergedStatuses}
        onSelectTab={onSelectTab}
        onNewTab={onNewTab}
        onCloseTab={onCloseTab}
        onDropChat={onDropChat}
      />

      {/* Symmetric h-11 pane header matching the left pane pixel-for-pixel */}
      <div className="app-drag @container min-h-11 py-1 shrink-0 px-2 bg-panel border-b border-line flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-auto">
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${focused ? "bg-accent" : "bg-ink-4"}`}
            title={focused ? "Focused pane (sidebar clicks open here)" : "Click pane to focus"}
          />
          <ChatModeControls
            agents={agents || []}
            agent={paneAgent}
            onSelectAgent={handleSelectPaneAgent}
            trustMode={trustMode}
            onChangeTrustMode={handleChangePaneTrust}
            toolsPreferences={activeToolsPreferences}
            toolsCatalog={activeToolsCatalog ?? undefined}
            onToolsChange={handleToolsChange}
          />
          <ModelPicker
            catalog={catalog}
            selected={selectedModel}
            compact
            onSelect={(m) => {
              lastAutoCompactAtRef.current = 0;
              lastAutoCompactedKeyRef.current = null;
              setSelectedModel(m);
              localStorage.setItem(STORAGE_SPLIT_MODEL, JSON.stringify(m));
              const prov = catalog?.all.find((p) => p.id === m.providerID);
              const nextVariants = resolveSupportedVariants(prov?.models?.[m.modelID]);
              let nextEffort = reasoningEffort;
              if (nextEffort !== "auto" && !nextVariants.includes(nextEffort)) {
                nextEffort = "auto";
                setReasoningEffort("auto");
                localStorage.setItem(STORAGE_SPLIT_EFFORT, "auto");
              }
              persistPanePrefs(sessionId, { model: m, reasoningEffort: nextEffort });
            }}
            onOpenProviders={onOpenProviders}
          />
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <ContextReasoningPill
            catalog={catalog}
            selectedModel={selectedModel}
            reasoningEffort={reasoningEffort}
            onSelectEffort={(eff) => {
              setReasoningEffort(eff);
              localStorage.setItem(STORAGE_SPLIT_EFFORT, eff);
              persistPanePrefs(sessionId, { reasoningEffort: eff });
            }}
            contextUsed={contextUsed}
            contextLimit={contextLimit}
            contextBreakdown={contextBreakdown}
            isPostCompaction={isPostCompaction}
            compactionFromTokens={compactionFromTokens}
            autoCompact={autoCompact}
            onChangeAutoCompact={(next) => {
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
              persistPanePrefs(sessionId, {
                model: selectedModel,
                autoCompactByModel: { [modelKey]: normalized },
              });
            }}
            onCompact={() => void handleCompactPane()}
            canCompact={Boolean(sessionId && selectedModel)}
            isBusy={isBusy}
            compactLayout
          />

          <TargetPicker
            {...paneTargetPicker}
            hasMessages={messages.length > 0}
            compact
          />

          <button
            type="button"
            onClick={onClose}
            title={`Close split view (${formatShortcut("mod+\\")})`}
            className="p-1 rounded-lg text-ink-2 hover:text-err hover:bg-white/[0.04] cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <ChatStream
        messages={visiblePaneMessages}
        isLoading={messagesLoading}
        isBusy={isBusy}
        isCompacting={isPaneCompacting}
        compactingFromTokens={
          compactingState?.sessionId === sessionId
            ? compactingState.fromTokens
            : compactionFromTokens
        }
        compactingAutoResume={Boolean(
          compactingState?.sessionId === sessionId
            ? compactingState.willAutoResume
            : pendingAutoResumeRef.current?.sessionId === sessionId
        )}
        sessionStatus={sessionId ? sessionStatuses[sessionId] || null : null}
        activeMachineName={machineName}
        activeProject={activeProject}
        selectedModel={selectedModel}
        targetPicker={paneTargetPicker}
        mcpCount={mcpCount}
        skillsCount={skills.length}
        permissions={activePermissions}
        permissionReviews={permissionReviews}
        questions={activeQuestions}
        onReplyPermission={handlePaneReplyPermission}
        onReplyQuestion={handlePaneReplyQuestion}
        onRejectQuestion={handlePaneRejectQuestion}
        onForkAt={handlePaneForkAt}
        onRevertTo={handlePaneRevertTo}
        onQuickPrompt={handlePaneQuickPrompt}
        onContinueInterrupted={handleContinueInterrupted}
        wasRecentlyAborted={Boolean(sessionId && lastAbortedSessionId === sessionId)}
        searchOpen={searchOpen}
        onCloseSearch={onCloseSearch}
        agents={agents}
        subagentLiveById={subagentLiveById}
        onLoadChildTrace={handlePaneLoadChildTrace}
        onAbortSubagent={handlePaneAbortSubagent}
        watchdogMode={watchdogMode}
        onCycleWatchdogMode={handlePaneCycleWatchdogMode}
      />

      <Composer
        ref={composerRef}
        value={composerText}
        onChange={setComposerText}
        onSend={(txt, atts) => {
          if (paneQueueKey && pausedQueueKeys[paneQueueKey]) {
            setPausedQueueKeys((prev) => ({ ...prev, [paneQueueKey]: false }));
          }
          return handleSend(txt, atts);
        }}
        onInterruptAndSend={(txt, atts) => handleInterruptAndSend(txt, atts)}
        onQueuePrompt={(txt, atts) => {
          if (!paneQueueKey) return;
          setQueuedPromptsBySession((prev) => enqueuePrompt(prev, paneQueueKey, txt, atts).map);
          setPausedQueueKeys((prev) => ({ ...prev, [paneQueueKey]: false }));
        }}
        queuedPrompts={paneQueuedPrompts}
        queuePaused={paneQueuePaused}
        onRemoveQueued={(id) => {
          if (!paneQueueKey) return;
          setQueuedPromptsBySession((prev) => removeQueuedPrompt(prev, paneQueueKey, id));
        }}
        onUpdateQueued={(id, nextText) => {
          if (!paneQueueKey) return;
          setQueuedPromptsBySession((prev) =>
            updateQueuedPrompt(prev, paneQueueKey, id, nextText)
          );
        }}
        onEditQueued={(item) => {
          if (!paneQueueKey) return;
          setQueuedPromptsBySession((prev) => removeQueuedPrompt(prev, paneQueueKey, item.id));
          setComposerText((cur) => (cur ? `${cur}\n${item.text}` : item.text));
        }}
        onEditingQueuedChange={setIsEditingQueued}
        onRunQueuedNow={(id) => {
          if (!paneQueueKey) return;
          const { map: nextMap, item } = dequeuePrompt(queuedPromptsBySession, paneQueueKey, id);
          if (!item) return;
          setQueuedPromptsBySession(nextMap);
          setPausedQueueKeys((prev) => ({ ...prev, [paneQueueKey]: false }));
          if (isBusy) {
            void handleInterruptAndSend(item.text, item.attachments);
          } else {
            void handleSend(item.text, item.attachments);
          }
        }}
        onResumeQueue={() => {
          if (!paneQueueKey) return;
          setPausedQueueKeys((prev) => ({ ...prev, [paneQueueKey]: false }));
        }}
        onAbort={() => {
          pendingAutoResumeRef.current = null;
          if (sessionId) setLastAbortedSessionId(sessionId);
          if (paneQueueKey && paneQueuedPrompts.length > 0) {
            setPausedQueueKeys((prev) => ({ ...prev, [paneQueueKey]: true }));
          }
          if (directory && sessionId) {
            void getOcApi(machine).abortSession(directory, sessionId);
          }
        }}
        isBusy={isBusy}
        disabled={!directory}
        skills={skills}
        projectFiles={projectFilesFlat}
        modelLabel={`${machineName} · ${modelLabel}`}
        onOpenPromptLibrary={onOpenPromptLibrary}
      />
    </section>
  );
};
