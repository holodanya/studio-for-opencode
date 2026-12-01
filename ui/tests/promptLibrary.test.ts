import assert from "node:assert/strict";
import test from "node:test";
import {
  applySlashTemplate,
  DEFAULT_PROMPT_TEMPLATES,
  deletePromptTemplate,
  detectSlashCommandQuery,
  filterPromptTemplates,
  normalizeSlug,
  togglePinPromptTemplate,
  upsertPromptTemplate,
} from "../src/lib/promptLibrary.ts";

test("normalizeSlug produces clean lowercase slash-safe slugs", () => {
  assert.equal(normalizeSlug("/Deep Audit!!"), "deep-audit");
  assert.equal(normalizeSlug("  ///my_prompt  "), "my_prompt");
  assert.equal(normalizeSlug("Аудит Кода"), "аудит-кода");
  assert.equal(normalizeSlug(""), "template");
});

test("detectSlashCommandQuery triggers on standalone /tokens and ignores URLs or paths", () => {
  assert.equal(detectSlashCommandQuery("/"), "");
  assert.equal(detectSlashCommandQuery("/aud"), "aud");
  assert.equal(detectSlashCommandQuery("Please run /ref"), "ref");
  assert.equal(detectSlashCommandQuery("Check line 1\n/deb"), "deb");
  // Must NOT trigger on URLs or relative paths
  assert.equal(detectSlashCommandQuery("Check https://example.com/api"), null);
  assert.equal(detectSlashCommandQuery("Edit src/components/App"), null);
  assert.equal(detectSlashCommandQuery("Plain text without slash"), null);
});

test("applySlashTemplate replaces trailing /query while preserving leading text", () => {
  assert.equal(applySlashTemplate("/aud", "Audit body"), "Audit body");
  assert.equal(applySlashTemplate("Focus on auth /ref", "Refactor body"), "Focus on auth Refactor body");
  assert.equal(applySlashTemplate("Line 1", "Template"), "Line 1\nTemplate");
});

test("upsert, deduplicate slugs, pin sorting, filter, and delete work cleanly", () => {
  let list = DEFAULT_PROMPT_TEMPLATES.map((t) => ({ ...t }));
  const r1 = upsertPromptTemplate(list, {
    title: "Custom Audit",
    slug: "audit", // collides with built-in "audit"
    category: "Engineering",
    description: "Custom security check",
    content: "Check OWASP top 10",
  });
  list = r1.list;
  assert.equal(r1.saved.slug, "audit-2");

  // Pinning moves template to top
  list = togglePinPromptTemplate(list, r1.saved.id);
  const filtered = filterPromptTemplates(list, "audit");
  assert.equal(filtered[0].slug, "audit"); // exact slug match still ranks #1
  assert.ok(filtered.some((t) => t.id === r1.saved.id));

  // Deleting removes it cleanly
  const afterDel = deletePromptTemplate(list, r1.saved.id);
  assert.equal(afterDel.some((t) => t.id === r1.saved.id), false);
});
