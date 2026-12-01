export interface QueuedAttachment {
  id: string;
  filename: string;
  mime: string;
  url: string;
}

export interface QueuedPrompt {
  id: string;
  text: string;
  attachments: QueuedAttachment[];
  createdAt: number;
}

export type PromptQueueMap = Record<string, QueuedPrompt[]>;

export function makeQueueKey(machine: string, sessionId: string | null): string | null {
  if (!sessionId) return null;
  return `${machine}:${sessionId}`;
}

export function enqueuePrompt(
  map: PromptQueueMap,
  key: string,
  text: string,
  attachments: QueuedAttachment[] = []
): { map: PromptQueueMap; item: QueuedPrompt } {
  const item: QueuedPrompt = {
    id: `q_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    text,
    attachments,
    createdAt: Date.now(),
  };
  const existing = map[key] || [];
  return {
    item,
    map: {
      ...map,
      [key]: [...existing, item].slice(0, 12),
    },
  };
}

export function dequeuePrompt(
  map: PromptQueueMap,
  key: string,
  specificId?: string
): { map: PromptQueueMap; item: QueuedPrompt | null } {
  const list = map[key] || [];
  if (list.length === 0) return { map, item: null };

  const idx = specificId ? list.findIndex((x) => x.id === specificId) : 0;
  if (idx === -1) return { map, item: null };

  const item = list[idx];
  const remaining = [...list.slice(0, idx), ...list.slice(idx + 1)];
  if (remaining.length === 0) {
    const next = { ...map };
    delete next[key];
    return { map: next, item };
  }
  return {
    map: { ...map, [key]: remaining },
    item,
  };
}

export function removeQueuedPrompt(
  map: PromptQueueMap,
  key: string,
  id: string
): PromptQueueMap {
  return dequeuePrompt(map, key, id).map;
}

export function updateQueuedPrompt(
  map: PromptQueueMap,
  key: string,
  id: string,
  nextText: string
): PromptQueueMap {
  const list = map[key];
  if (!list || list.length === 0) return map;
  const idx = list.findIndex((x) => x.id === id);
  if (idx === -1) return map;

  const trimmed = nextText.trim();
  const target = list[idx];
  if (!trimmed && target.attachments.length === 0) {
    return removeQueuedPrompt(map, key, id);
  }
  const updated = [...list];
  updated[idx] = { ...target, text: trimmed };
  return {
    ...map,
    [key]: updated,
  };
}

export async function abortAndWaitUntilIdle(params: {
  sessionId: string;
  abort: () => Promise<unknown>;
  getStatuses: () => Promise<Record<string, { type?: string } | undefined>>;
  pollIntervalMs?: number;
  maxWaitMs?: number;
  settleMs?: number;
}): Promise<boolean> {
  const pollIntervalMs = params.pollIntervalMs ?? 150;
  const maxWaitMs = params.maxWaitMs ?? 3500;
  const settleMs = params.settleMs ?? 120;

  await params.abort().catch(() => {});

  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, pollIntervalMs));
    try {
      const statuses = await params.getStatuses();
      const st = statuses[params.sessionId];
      if (!st || st.type === "idle") {
        if (settleMs > 0) {
          await new Promise((r) => setTimeout(r, settleMs));
        }
        return true;
      }
    } catch {
      // Transient poll error; keep polling until deadline
    }
  }
  return false;
}

export function shouldDispatchQueuedPrompt(params: {
  queueLength: number;
  isBusy: boolean;
  isCompacting: boolean;
  hasPendingAutoResume: boolean;
  hasPendingInteraction: boolean;
  isPaused: boolean;
  isEditingQueue?: boolean;
  hasActiveSession: boolean;
}): boolean {
  if (!params.hasActiveSession) return false;
  if (params.queueLength <= 0) return false;
  if (params.isBusy || params.isCompacting) return false;
  if (params.hasPendingAutoResume) return false;
  if (params.hasPendingInteraction) return false;
  if (params.isPaused) return false;
  if (params.isEditingQueue) return false;
  return true;
}
