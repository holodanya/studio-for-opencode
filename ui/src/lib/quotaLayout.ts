export type QuotaCardSize = "compact" | "normal" | "expanded";

export interface QuotaCardLayoutPrefs {
  order: string[];
  sizes: Record<string, QuotaCardSize>;
  heights: Record<string, number>;
  spans: Record<string, 1 | 2>;
}

export const QUOTA_LAYOUT_STORAGE_KEY = "ocs.quotas.layout.v1";
export const QUOTA_CARD_MIN_HEIGHT = 76;
export const QUOTA_CARD_MAX_HEIGHT = 520;

export const DEFAULT_QUOTA_LAYOUT: QuotaCardLayoutPrefs = {
  order: [],
  sizes: {},
  heights: {},
  spans: {},
};

export function clampQuotaCardHeight(px: number): number {
  if (!Number.isFinite(px)) return 160;
  return Math.round(Math.min(QUOTA_CARD_MAX_HEIGHT, Math.max(QUOTA_CARD_MIN_HEIGHT, px)));
}

export function cycleQuotaCardSize(current?: QuotaCardSize): QuotaCardSize {
  if (current === "compact") return "normal";
  if (current === "expanded") return "compact";
  return "expanded";
}

/**
 * Orders quota cards according to saved user drag order while preserving the
 * default priority order for any newly connected providers not yet in `savedOrder`.
 */
export function orderQuotaCards<T extends { providerId: string }>(
  cards: T[],
  savedOrder: string[]
): T[] {
  if (!savedOrder.length) return cards;
  const indexMap = new Map<string, number>();
  savedOrder.forEach((id, idx) => {
    if (!indexMap.has(id)) indexMap.set(id, idx);
  });

  return cards
    .map((card, defaultIdx) => ({ card, defaultIdx }))
    .sort((a, b) => {
      const ai = indexMap.get(a.card.providerId);
      const bi = indexMap.get(b.card.providerId);
      if (ai !== undefined && bi !== undefined) return ai - bi;
      if (ai !== undefined) return -1;
      if (bi !== undefined) return 1;
      return a.defaultIdx - b.defaultIdx;
    })
    .map((entry) => entry.card);
}

/**
 * Moves `draggedId` immediately before or after `targetId` in `currentIds`.
 */
export function reorderQuotaIds(
  currentIds: string[],
  draggedId: string,
  targetId: string,
  position: "before" | "after"
): string[] {
  if (!draggedId || !targetId || draggedId === targetId) return currentIds;
  const deduped = Array.from(new Set(currentIds));
  const fromIdx = deduped.indexOf(draggedId);
  if (fromIdx === -1 || !deduped.includes(targetId)) return deduped;

  const withoutDragged = deduped.filter((id) => id !== draggedId);
  const targetIdx = withoutDragged.indexOf(targetId);
  if (targetIdx === -1) return deduped;

  const insertIdx = position === "after" ? targetIdx + 1 : targetIdx;
  withoutDragged.splice(insertIdx, 0, draggedId);
  return withoutDragged;
}

export function hasCustomQuotaLayout(prefs: QuotaCardLayoutPrefs): boolean {
  return (
    prefs.order.length > 0 ||
    Object.keys(prefs.sizes).length > 0 ||
    Object.keys(prefs.heights).length > 0 ||
    Object.keys(prefs.spans).length > 0
  );
}

function normalizePrefs(raw: unknown): QuotaCardLayoutPrefs {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_QUOTA_LAYOUT };
  const rec = raw as Record<string, unknown>;

  const order = Array.isArray(rec.order)
    ? Array.from(
        new Set(
          rec.order.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        )
      )
    : [];

  const sizes: Record<string, QuotaCardSize> = {};
  if (rec.sizes && typeof rec.sizes === "object") {
    for (const [k, v] of Object.entries(rec.sizes as Record<string, unknown>)) {
      if (v === "compact" || v === "normal" || v === "expanded") {
        sizes[k] = v;
      }
    }
  }

  const heights: Record<string, number> = {};
  if (rec.heights && typeof rec.heights === "object") {
    for (const [k, v] of Object.entries(rec.heights as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        heights[k] = clampQuotaCardHeight(v);
      }
    }
  }

  const spans: Record<string, 1 | 2> = {};
  if (rec.spans && typeof rec.spans === "object") {
    for (const [k, v] of Object.entries(rec.spans as Record<string, unknown>)) {
      if (v === 1 || v === 2) {
        spans[k] = v;
      }
    }
  }

  return { order, sizes, heights, spans };
}

export function loadQuotaLayoutPrefs(
  storage: Pick<Storage, "getItem"> | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null
): QuotaCardLayoutPrefs {
  if (!storage) return { ...DEFAULT_QUOTA_LAYOUT };
  try {
    const raw = storage.getItem(QUOTA_LAYOUT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_QUOTA_LAYOUT };
    return normalizePrefs(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_QUOTA_LAYOUT };
  }
}

export function saveQuotaLayoutPrefs(
  prefs: QuotaCardLayoutPrefs,
  storage: Pick<Storage, "setItem"> | null | undefined =
    typeof window !== "undefined" ? window.localStorage : null
): void {
  if (!storage) return;
  try {
    storage.setItem(QUOTA_LAYOUT_STORAGE_KEY, JSON.stringify(normalizePrefs(prefs)));
  } catch {
    // ignore quota/private-mode storage errors
  }
}
