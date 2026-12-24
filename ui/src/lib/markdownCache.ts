export interface MarkdownHtmlCacheOptions {
  maxEntries?: number;
  maxTotalChars?: number;
}

/**
 * Bounded O(1) LRU cache for parsed and syntax-highlighted Markdown HTML blocks.
 * Prevents main-thread stalls when virtualized chat messages re-enter the viewport
 * during high-refresh-rate (120Hz/280Hz) scrolling.
 */
export class MarkdownHtmlCache {
  private readonly maxEntries: number;
  private readonly maxTotalChars: number;
  private readonly maxSingleEntryChars: number;
  private readonly map = new Map<string, string>();
  private totalChars = 0;

  constructor(options: MarkdownHtmlCacheOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 1500);
    this.maxTotalChars = Math.max(16, options.maxTotalChars ?? 8_000_000);
    this.maxSingleEntryChars = Math.floor(this.maxTotalChars / 2);
  }

  get size(): number {
    return this.map.size;
  }

  get(key: string): string | undefined {
    const val = this.map.get(key);
    if (val === undefined) return undefined;
    // Promote to most-recently-used
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key: string, value: string): void {
    const entryChars = key.length + value.length;
    if (entryChars > this.maxSingleEntryChars) {
      return;
    }

    const existing = this.map.get(key);
    if (existing !== undefined) {
      this.totalChars -= key.length + existing.length;
      this.map.delete(key);
    }

    this.map.set(key, value);
    this.totalChars += entryChars;
    this.evictIfNeeded();
  }

  getOrCompute(key: string, compute: (k: string) => string): string {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const computed = compute(key);
    this.set(key, computed);
    return computed;
  }

  clear(): void {
    this.map.clear();
    this.totalChars = 0;
  }

  private evictIfNeeded(): void {
    while (this.map.size > this.maxEntries || this.totalChars > this.maxTotalChars) {
      const oldest = this.map.entries().next();
      if (oldest.done) break;
      const [k, v] = oldest.value;
      this.map.delete(k);
      this.totalChars -= k.length + v.length;
    }
  }
}

export const settledMarkdownHtmlCache = new MarkdownHtmlCache({
  maxEntries: 1500,
  maxTotalChars: 8_000_000,
});
