import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MarkdownHtmlCache } from "../src/lib/markdownCache.ts";

describe("MarkdownHtmlCache", () => {
  it("returns cached HTML on hit and computes once on miss", () => {
    const cache = new MarkdownHtmlCache({ maxEntries: 10, maxTotalChars: 1000 });
    let calls = 0;
    const render = (src: string) => {
      calls++;
      return `<p>${src}</p>`;
    };

    const first = cache.getOrCompute("hello", render);
    const second = cache.getOrCompute("hello", render);
    assert.equal(first, "<p>hello</p>");
    assert.equal(second, "<p>hello</p>");
    assert.equal(calls, 1);
  });

  it("evicts least-recently-used entries when maxEntries is exceeded", () => {
    const cache = new MarkdownHtmlCache({ maxEntries: 2, maxTotalChars: 10_000 });
    cache.set("a", "<p>a</p>");
    cache.set("b", "<p>b</p>");
    // Touch 'a' so 'b' becomes LRU
    assert.equal(cache.get("a"), "<p>a</p>");
    cache.set("c", "<p>c</p>");

    assert.equal(cache.get("b"), undefined);
    assert.equal(cache.get("a"), "<p>a</p>");
    assert.equal(cache.get("c"), "<p>c</p>");
    assert.equal(cache.size, 2);
  });

  it("enforces maxTotalChars memory budget and skips caching oversized entries", () => {
    const cache = new MarkdownHtmlCache({ maxEntries: 100, maxTotalChars: 50 });
    cache.set("k1", "12345678901234567890"); // 20 + 2 = 22
    cache.set("k2", "12345678901234567890"); // 20 + 2 = 22 (total 44)
    assert.equal(cache.size, 2);

    // Adding a 3rd entry pushes total over 50 -> evicts k1
    cache.set("k3", "12345678901234567890");
    assert.equal(cache.get("k1"), undefined);
    assert.equal(cache.get("k2"), "12345678901234567890");
    assert.equal(cache.get("k3"), "12345678901234567890");

    // Oversized single entry (> maxTotalChars / 2) is returned by getOrCompute without trashing cache
    const huge = "x".repeat(40);
    const out = cache.getOrCompute("huge", () => huge);
    assert.equal(out, huge);
    assert.equal(cache.get("huge"), undefined);
    assert.equal(cache.get("k3"), "12345678901234567890");
  });
});
