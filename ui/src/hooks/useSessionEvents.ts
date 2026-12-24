import { useEffect, useRef } from "react";
import { getOcApi } from "../lib/api";
import { collectRunningBackgroundTasks, mergeBackgroundNotices } from "../lib/subagentTelemetry";
import { OcEventEnvelope, subscribeOpenCodeEvents } from "../lib/sse";
import {
  applyOpenCodeEvent,
  SessionEventsState,
} from "../lib/sessionEventsReducer";
import {
  createFrameBatcher,
  FrameBatcher,
  isCoalescableSessionEvent,
} from "../lib/eventBatcher";
import { MachineTarget, OcPermissionRequest, TrustMode } from "../lib/types";

interface UseSessionEventsParams {
  machine: MachineTarget;
  directory: string;
  trustMode: TrustMode;
  state: SessionEventsState;
  onApplyState: (next: SessionEventsState) => void;
  onRawEvent?: (evt: OcEventEnvelope) => void;
  onSseConnectedChange?: (connected: boolean) => void;
  onRefreshDiff: (machine: MachineTarget, dir: string) => void;
  onRefreshMessages?: (machine: MachineTarget, dir: string, sessionId: string) => void;
  onAutoApprovePermission: (machine: MachineTarget, dir: string, permId: string) => void;
  onAutoReviewPermission?: (machine: MachineTarget, dir: string, perm: OcPermissionRequest) => void;
}

/**
 * Subscribes to OpenCode SSE events for (machine, directory) and routes every
 * event through the pure `applyOpenCodeEvent` reducer.
 *
 * High-frequency streaming deltas (`message.part.delta`, text/reasoning updates)
 * are coalesced into at most one React commit per animation frame while keeping
 * `stateRef.current` synchronously up-to-date. Non-coalescable events (idle,
 * permissions, questions, tool updates, message completion) flush immediately.
 *
 * All callbacks are stored in refs so parent re-renders NEVER tear down and
 * reconnect the underlying EventSource (which would drop rapid tool updates).
 */
export function useSessionEvents({
  machine,
  directory,
  trustMode,
  state,
  onApplyState,
  onRawEvent,
  onSseConnectedChange,
  onRefreshDiff,
  onRefreshMessages,
  onAutoApprovePermission,
  onAutoReviewPermission,
}: UseSessionEventsParams): void {
  const stateRef = useRef<SessionEventsState>(state);
  const lastPropsStateRef = useRef<SessionEventsState>(state);
  const batcherRef = useRef<FrameBatcher<SessionEventsState> | null>(null);

  // Merge ONLY fields that genuinely changed from React props since the previous
  // render so unrelated parent re-renders (e.g. typing in Composer) never clobber
  // un-flushed SSE deltas sitting in `stateRef.current`.
  const prevProps = lastPropsStateRef.current;
  if (
    prevProps.sessionsByKey !== state.sessionsByKey ||
    prevProps.activeSessionId !== state.activeSessionId ||
    prevProps.sessionStatuses !== state.sessionStatuses ||
    prevProps.messages !== state.messages ||
    prevProps.permissions !== state.permissions ||
    prevProps.questions !== state.questions
  ) {
    const merged: SessionEventsState = { ...stateRef.current };
    let externalSessionOrMsgOverride = false;

    if (prevProps.sessionsByKey !== state.sessionsByKey) {
      merged.sessionsByKey = state.sessionsByKey;
    }
    if (prevProps.activeSessionId !== state.activeSessionId) {
      merged.activeSessionId = state.activeSessionId;
      externalSessionOrMsgOverride = true;
    }
    if (prevProps.sessionStatuses !== state.sessionStatuses) {
      merged.sessionStatuses = state.sessionStatuses;
    }
    if (prevProps.messages !== state.messages) {
      // If React delivered a new messages array that wasn't our own batched ref,
      // accept the external override (e.g. switching chats or server reconciliation).
      if (state.messages !== stateRef.current.messages) {
        externalSessionOrMsgOverride = true;
      }
      merged.messages = state.messages;
    }
    if (prevProps.permissions !== state.permissions) {
      merged.permissions = state.permissions;
    }
    if (prevProps.questions !== state.questions) {
      merged.questions = state.questions;
    }

    stateRef.current = merged;
    lastPropsStateRef.current = state;

    // If the user switched sessions or external messages arrived mid-frame,
    // cancel any pending stale delta flush so old-session messages cannot overwrite it.
    if (externalSessionOrMsgOverride && batcherRef.current) {
      batcherRef.current.dispose();
      batcherRef.current = createFrameBatcher<SessionEventsState>({
        onFlush: (latest) => applyRef.current(latest),
      });
    }
  }

  const trustRef = useRef(trustMode);
  trustRef.current = trustMode;
  const applyRef = useRef(onApplyState);
  applyRef.current = onApplyState;
  const rawEventRef = useRef(onRawEvent);
  rawEventRef.current = onRawEvent;
  const sseConnectedRef = useRef(onSseConnectedChange);
  sseConnectedRef.current = onSseConnectedChange;
  const diffRef = useRef(onRefreshDiff);
  diffRef.current = onRefreshDiff;
  const refreshMessagesRef = useRef(onRefreshMessages);
  refreshMessagesRef.current = onRefreshMessages;
  const approveRef = useRef(onAutoApprovePermission);
  approveRef.current = onAutoApprovePermission;
  const reviewRef = useRef(onAutoReviewPermission);
  reviewRef.current = onAutoReviewPermission;

  // Child idle can precede the parent's synthetic result. Let SSE deliver it
  // first, then recover from history if the event was lost or incomplete.
  const childIdleRef = useRef<(id: string) => void>(() => {});
  useEffect(() => {
    const parentId = state.activeSessionId;
    if (!parentId || !directory) return;
    const oc = getOcApi(machine);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let checking = false;
    let lastMissing = "";
    let retryAfter = 0;
    const check = async () => {
      if (checking || stateRef.current.activeSessionId !== parentId) return;
      const tasks = collectRunningBackgroundTasks(stateRef.current.messages);
      if (!tasks.length) return;
      checking = true;
      try {
        const statuses = await oc.getSessionStatuses(directory);
        const ids = new Set<string>();
        for (const { childSessionId: id } of tasks) {
          if (id && (!statuses[id] || statuses[id].type === "idle")) ids.add(id);
        }
        if (!ids.size || controller.signal.aborted) return;
        // Avoid downloading a long transcript repeatedly for orphaned jobs.
        const key = [...ids].join(",");
        if (key === lastMissing && Date.now() < retryAfter) return;
        const history = await oc.listMessages(directory, parentId, { signal: controller.signal });
        const current = stateRef.current;
        if (controller.signal.aborted || current.activeSessionId !== parentId) return;
        const messages = mergeBackgroundNotices(current.messages, history, parentId, ids);
        if (messages === current.messages) {
          lastMissing = key;
          retryAfter = Date.now() + 60_000;
          return;
        }
        stateRef.current = { ...current, messages };
        batcherRef.current?.push(stateRef.current, false);
      } catch {
        // A failed request is not evidence that the worker finished.
      } finally {
        checking = false;
      }
    };
    childIdleRef.current = (id) => {
      if (id === parentId) return;
      const tasks = collectRunningBackgroundTasks(stateRef.current.messages);
      if (!tasks.some((t) => t.childSessionId === id)) return;
      retryAfter = 0;
      clearTimeout(timer);
      timer = setTimeout(check, 700);
    };
    const fallback = setInterval(check, 12_000);
    return () => {
      childIdleRef.current = () => {};
      controller.abort();
      clearTimeout(timer);
      clearInterval(fallback);
    };
  }, [machine, directory, state.activeSessionId]);

  useEffect(() => {
    if (!directory) return;

    let wasDisconnected = false;
    let lastMsgRefreshAt = 0;

    const batcher = createFrameBatcher<SessionEventsState>({
      onFlush: (latest) => {
        applyRef.current(latest);
      },
    });
    batcherRef.current = batcher;

    const triggerRefreshMessages = () => {
      const sid = stateRef.current.activeSessionId;
      if (!sid || !refreshMessagesRef.current) return;
      const now = Date.now();
      if (now - lastMsgRefreshAt < 400) return;
      lastMsgRefreshAt = now;
      refreshMessagesRef.current(machine, directory, sid);
    };

    const unsubscribe = subscribeOpenCodeEvents(
      directory,
      (evt) => {
        rawEventRef.current?.(evt);
        if (
          evt.type === "session.idle" ||
          (evt.type === "session.status" && (evt.properties?.status as { type?: string })?.type === "idle")
        ) {
          const id = evt.properties?.sessionID;
          if (typeof id === "string") childIdleRef.current(id);
        }
        const { state: nextState, effect } = applyOpenCodeEvent(stateRef.current, evt, {
          machine,
          directory,
          trustMode: trustRef.current,
        });
        if (nextState !== stateRef.current) {
          stateRef.current = nextState;
          const activeBatcher = batcherRef.current ?? batcher;
          activeBatcher.push(nextState, isCoalescableSessionEvent(evt));
        }
        if (effect.refreshDiff) {
          diffRef.current(machine, directory);
        }
        if (effect.refreshMessages) {
          triggerRefreshMessages();
        }
        if (effect.autoApprovePermissionId) {
          approveRef.current(machine, directory, effect.autoApprovePermissionId);
        }
        if (effect.autoReviewPermission) {
          reviewRef.current?.(machine, directory, effect.autoReviewPermission);
        }
      },
      (connected) => {
        sseConnectedRef.current?.(connected);
        if (!connected) {
          wasDisconnected = true;
        } else if (wasDisconnected) {
          wasDisconnected = false;
          triggerRefreshMessages();
        }
      },
      machine
    );

    return () => {
      unsubscribe();
      batcherRef.current?.dispose();
      batcherRef.current = null;
    };
  }, [machine, directory]);
}
