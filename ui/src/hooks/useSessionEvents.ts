import { useEffect, useRef } from "react";
import { OcEventEnvelope, subscribeOpenCodeEvents } from "../lib/sse";
import {
  applyOpenCodeEvent,
  SessionEventsState,
} from "../lib/sessionEventsReducer";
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
  const stateRef = useRef(state);
  stateRef.current = state;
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

  useEffect(() => {
    if (!directory) return;

    let wasDisconnected = false;
    let lastMsgRefreshAt = 0;

    const triggerRefreshMessages = () => {
      const sid = stateRef.current.activeSessionId;
      if (!sid || !refreshMessagesRef.current) return;
      const now = Date.now();
      if (now - lastMsgRefreshAt < 400) return;
      lastMsgRefreshAt = now;
      refreshMessagesRef.current(machine, directory, sid);
    };

    return subscribeOpenCodeEvents(
      directory,
      (evt) => {
        rawEventRef.current?.(evt);
        const { state: nextState, effect } = applyOpenCodeEvent(stateRef.current, evt, {
          machine,
          directory,
          trustMode: trustRef.current,
        });
        if (nextState !== stateRef.current) {
          stateRef.current = nextState;
          applyRef.current(nextState);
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
  }, [machine, directory]);
}
