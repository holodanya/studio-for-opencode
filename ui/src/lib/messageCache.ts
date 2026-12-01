import type { MachineTarget, OcMessageBundle } from "./types";

export const DEFAULT_MESSAGE_CACHE_LIMIT = 32;

export function makeMessageCacheKey(
  machine: MachineTarget,
  directory: string,
  sessionId: string
): string {
  return `${machine}::${directory}::${sessionId}`;
}

export function filterMessagesForSession(
  messages: OcMessageBundle[],
  sessionId: string | null
): OcMessageBundle[] {
  if (!sessionId) return [];
  let allMatch = true;
  for (let i = 0; i < messages.length; i++) {
    const sid = messages[i]?.info?.sessionID;
    if (sid && sid !== sessionId) {
      allMatch = false;
      break;
    }
  }
  if (allMatch) return messages;
  return messages.filter((m) => !m.info?.sessionID || m.info.sessionID === sessionId);
}

export class SessionMessageCache {
  private readonly maxEntries: number;
  private readonly map = new Map<string, OcMessageBundle[]>();

  constructor(maxEntries = DEFAULT_MESSAGE_CACHE_LIMIT) {
    this.maxEntries = Math.max(4, maxEntries);
  }

  get(machine: MachineTarget, directory: string, sessionId: string): OcMessageBundle[] | undefined {
    const key = makeMessageCacheKey(machine, directory, sessionId);
    const hit = this.map.get(key);
    if (!hit) return undefined;
    // Refresh LRU recency
    this.map.delete(key);
    this.map.set(key, hit);
    return hit;
  }

  set(
    machine: MachineTarget,
    directory: string,
    sessionId: string,
    messages: OcMessageBundle[]
  ): void {
    if (!directory || !sessionId) return;
    const key = makeMessageCacheKey(machine, directory, sessionId);
    if (this.map.has(key)) this.map.delete(key);
    this.map.set(key, messages);
    while (this.map.size > this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      this.map.delete(oldestKey);
    }
  }

  delete(machine: MachineTarget, directory: string, sessionId: string): void {
    this.map.delete(makeMessageCacheKey(machine, directory, sessionId));
  }

  get size(): number {
    return this.map.size;
  }
}

export const sharedMessageCache = new SessionMessageCache();
