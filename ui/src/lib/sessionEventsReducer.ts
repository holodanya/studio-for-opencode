import type {
  MachineTarget,
  OcMessageBundle,
  OcMessageInfo,
  OcPart,
  OcPermissionRequest,
  OcQuestionRequest,
  OcSession,
  SessionStatus,
  TrustMode,
} from "./types";
import type { OcEventEnvelope } from "./sse";

export interface SessionEventsState {
  sessionsByKey: Record<string, OcSession[]>;
  activeSessionId: string | null;
  sessionStatuses: Record<string, SessionStatus>;
  messages: OcMessageBundle[];
  permissions: OcPermissionRequest[];
  questions: OcQuestionRequest[];
}

export interface SessionEventContext {
  machine: MachineTarget;
  directory: string;
  trustMode: TrustMode;
}

export interface SessionEventSideEffect {
  refreshDiff?: boolean;
  refreshMessages?: boolean;
  autoApprovePermissionId?: string;
  autoReviewPermission?: OcPermissionRequest;
}

function isToolTerminalStatus(status?: string): boolean {
  return status === "completed" || status === "error";
}

function hasUnfinishedToolParts(parts: OcPart[]): boolean {
  for (const p of parts) {
    if (p.type === "tool") {
      const st = p.state?.status;
      if (st === "pending" || st === "running") return true;
    }
  }
  return false;
}

function hasAnyUnfinishedTools(messages: OcMessageBundle[]): boolean {
  for (const m of messages) {
    if (m.info.role === "assistant" && hasUnfinishedToolParts(m.parts)) {
      return true;
    }
  }
  return false;
}

export function buildMachineDirKey(machine: MachineTarget, dir: string): string {
  return `${machine}:${dir}`;
}

/**
 * Pure, deterministic state transition for OpenCode SSE events.
 * Extracted from App.tsx so every event type can be unit-tested in isolation.
 */
export function applyOpenCodeEvent(
  state: SessionEventsState,
  evt: OcEventEnvelope,
  ctx: SessionEventContext
): { state: SessionEventsState; effect: SessionEventSideEffect } {
  const props = evt.properties || {};
  const effect: SessionEventSideEffect = {};

  switch (evt.type) {
    case "session.created":
    case "session.updated": {
      const info = props.info as OcSession | undefined;
      if (!info?.id) return { state, effect };
      if (info.title === "[Auto-Review]") return { state, effect };
      const key = buildMachineDirKey(ctx.machine, info.directory || ctx.directory);
      const list = state.sessionsByKey[key] || [];
      const idx = list.findIndex((s) => s.id === info.id);
      const nextList =
        idx === -1 ? [info, ...list] : list.map((s, i) => (i === idx ? info : s));
      return {
        state: {
          ...state,
          sessionsByKey: { ...state.sessionsByKey, [key]: nextList },
        },
        effect,
      };
    }

    case "session.deleted": {
      const info = props.info as { id?: string; directory?: string } | undefined;
      const delId = info?.id || (props.sessionID as string | undefined);
      if (!delId) return { state, effect };
      const key = buildMachineDirKey(ctx.machine, info?.directory || ctx.directory);
      const nextList = (state.sessionsByKey[key] || []).filter((s) => s.id !== delId);
      const deletedActive = state.activeSessionId === delId;
      return {
        state: {
          ...state,
          sessionsByKey: { ...state.sessionsByKey, [key]: nextList },
          activeSessionId: deletedActive ? null : state.activeSessionId,
          messages: deletedActive ? [] : state.messages,
        },
        effect,
      };
    }

    case "session.status": {
      const sid = props.sessionID as string | undefined;
      const status = props.status as SessionStatus | undefined;
      if (!sid || !status) return { state, effect };
      if (status.type === "idle" && sid === state.activeSessionId) {
        effect.refreshDiff = true;
        if (hasAnyUnfinishedTools(state.messages)) {
          effect.refreshMessages = true;
        }
      }
      return {
        state: {
          ...state,
          sessionStatuses: { ...state.sessionStatuses, [sid]: status },
        },
        effect,
      };
    }

    case "session.idle": {
      const sid = props.sessionID as string | undefined;
      if (!sid) return { state, effect };
      if (sid === state.activeSessionId) {
        effect.refreshDiff = true;
        if (hasAnyUnfinishedTools(state.messages)) {
          effect.refreshMessages = true;
        }
      }
      return {
        state: {
          ...state,
          sessionStatuses: { ...state.sessionStatuses, [sid]: { type: "idle" } },
        },
        effect,
      };
    }

    case "message.updated": {
      const info = props.info as OcMessageInfo | undefined;
      if (!info?.id || info.sessionID !== state.activeSessionId) return { state, effect };
      const idx = state.messages.findIndex((m) => m.info.id === info.id);
      const nextMessages =
        idx === -1
          ? [...state.messages, { info, parts: [] }]
          : state.messages.map((m, i) => (i === idx ? { ...m, info } : m));
      // If an assistant message finished (or errored) while any tool part is still
      // stuck in pending/running, request a background server reconciliation so
      // missed rapid tool-completion events immediately recover their real output/duration.
      if (
        info.role === "assistant" &&
        (info.time?.completed || info.error) &&
        hasAnyUnfinishedTools(nextMessages)
      ) {
        effect.refreshMessages = true;
      }
      // If an assistant message terminates with an error (e.g. MessageAbortedError),
      // clear any stale busy indicator immediately even if session.idle was missed.
      const nextStatuses =
        info.role === "assistant" && info.error
          ? { ...state.sessionStatuses, [info.sessionID]: { type: "idle" as const } }
          : state.sessionStatuses;
      return {
        state: { ...state, messages: nextMessages, sessionStatuses: nextStatuses },
        effect,
      };
    }

    case "message.part.updated": {
      const part = props.part as OcPart | undefined;
      if (!part?.id || part.sessionID !== state.activeSessionId) return { state, effect };
      const idx = state.messages.findIndex((m) => m.info.id === part.messageID);
      if (idx === -1) {
        return {
          state: {
            ...state,
            messages: [
              ...state.messages,
              {
                info: {
                  id: part.messageID,
                  sessionID: part.sessionID,
                  role: "assistant",
                  time: { created: Date.now() },
                },
                parts: [part],
              },
            ],
          },
          effect,
        };
      }
      const msg = state.messages[idx];
      const pIdx = msg.parts.findIndex((p) => p.id === part.id);
      if (
        pIdx !== -1 &&
        part.type === "tool" &&
        msg.parts[pIdx].type === "tool" &&
        isToolTerminalStatus(msg.parts[pIdx].state?.status) &&
        !isToolTerminalStatus(part.state?.status)
      ) {
        // Monotonic tool guard: never regress a completed/error tool back to pending/running.
        return { state, effect };
      }
      const nextParts =
        pIdx === -1
          ? [...msg.parts, part]
          : msg.parts.map((p, i) => (i === pIdx ? part : p));
      if (
        (part.type === "step-finish" || part.type === "patch") &&
        hasUnfinishedToolParts(nextParts)
      ) {
        effect.refreshMessages = true;
      }
      const nextMessages = state.messages.map((m, i) =>
        i === idx ? { ...m, parts: nextParts } : m
      );
      return { state: { ...state, messages: nextMessages }, effect };
    }

    case "message.part.delta": {
      const sid = props.sessionID as string | undefined;
      const mid = props.messageID as string | undefined;
      const pid = props.partID as string | undefined;
      const field = props.field as string | undefined;
      const delta = props.delta as string | undefined;
      if (!sid || !mid || !pid || !field || typeof delta !== "string") {
        return { state, effect };
      }
      if (sid !== state.activeSessionId) return { state, effect };

      const mIdx = state.messages.findIndex((m) => m.info.id === mid);
      if (mIdx === -1) return { state, effect };
      const msg = state.messages[mIdx];
      const pIdx = msg.parts.findIndex((p) => p.id === pid);
      if (pIdx === -1) return { state, effect };

      const target = msg.parts[pIdx] as Record<string, unknown>;
      const currentVal = typeof target[field] === "string" ? (target[field] as string) : "";
      const updatedPart = { ...target, [field]: currentVal + delta } as OcPart;
      const nextParts = msg.parts.map((p, i) => (i === pIdx ? updatedPart : p));
      const nextMessages = state.messages.map((m, i) =>
        i === mIdx ? { ...m, parts: nextParts } : m
      );
      return { state: { ...state, messages: nextMessages }, effect };
    }

    case "permission.asked": {
      const perm = props as unknown as OcPermissionRequest;
      if (!perm?.id) return { state, effect };
      if (ctx.trustMode === "full-access") {
        effect.autoApprovePermissionId = perm.id;
        return { state, effect };
      }
      if (state.permissions.some((x) => x.id === perm.id)) {
        return { state, effect };
      }
      if (ctx.trustMode === "auto-review") {
        effect.autoReviewPermission = perm;
      }
      return {
        state: { ...state, permissions: [...state.permissions, perm] },
        effect,
      };
    }

    case "permission.replied": {
      const reqId = props.requestID as string | undefined;
      if (!reqId) return { state, effect };
      return {
        state: {
          ...state,
          permissions: state.permissions.filter((x) => x.id !== reqId),
        },
        effect,
      };
    }

    case "question.asked": {
      const q = props as unknown as OcQuestionRequest;
      if (!q?.id || state.questions.some((x) => x.id === q.id)) return { state, effect };
      return {
        state: { ...state, questions: [...state.questions, q] },
        effect,
      };
    }

    case "question.replied":
    case "question.rejected": {
      const reqId = props.requestID as string | undefined;
      if (!reqId) return { state, effect };
      return {
        state: {
          ...state,
          questions: state.questions.filter((x) => x.id !== reqId),
        },
        effect,
      };
    }

    case "session.diff": {
      effect.refreshDiff = true;
      return { state, effect };
    }

    default:
      return { state, effect };
  }
}
