export interface PromptTemplate {
  id: string;
  slug: string;
  title: string;
  category: string;
  description: string;
  content: string;
  pinned?: boolean;
  builtIn?: boolean;
  updatedAt: number;
}

export const STORAGE_PROMPT_LIBRARY = "ocs.promptLibrary.v1";
export const PROMPT_LIBRARY_CHANGED_EVENT = "ocs:prompt-library-changed";

export const DEFAULT_PROMPT_TEMPLATES: PromptTemplate[] = [
  {
    id: "builtin-audit",
    slug: "audit",
    title: "Codebase & Architecture Audit",
    category: "Engineering",
    description: "Map architecture, hot spots, risks, and quick wins",
    content:
      "Perform a thorough read-only audit of this project:\n1. Map the folder structure, entrypoints, and key data flows.\n2. Identify the top 5 architectural risks, bugs, or tech-debt bottlenecks with exact file/line references.\n3. Propose a prioritized action plan (Quick Wins vs Deeper Refactors) before changing any files.",
    pinned: true,
    builtIn: true,
    updatedAt: 1,
  },
  {
    id: "builtin-refactor",
    slug: "refactor",
    title: "Safe Targeted Refactor",
    category: "Engineering",
    description: "Refactor cleanly without regressions, verified by tests",
    content:
      "Refactor the target module cleanly while preserving 100% external behavior:\n- Keep changes tightly scoped and modular.\n- Explain the exact before/after structure briefly.\n- Run typecheck and unit tests after editing and report exact results.",
    pinned: true,
    builtIn: true,
    updatedAt: 1,
  },
  {
    id: "builtin-review",
    slug: "review",
    title: "Git Diff & Bug Review",
    category: "Review",
    description: "Review uncommitted changes for regressions and edge cases",
    content:
      "Inspect the current `git status` and `git diff`:\n- Flag any logic bugs, edge cases, race conditions, or security issues.\n- Check test coverage for modified behavior.\n- Summarize verdict concisely (Ship / Fix first) with concrete line-level suggestions.",
    pinned: false,
    builtIn: true,
    updatedAt: 1,
  },
  {
    id: "builtin-debug",
    slug: "debug",
    title: "Root-Cause Debugger",
    category: "Debug",
    description: "Reproduce, isolate root cause, fix, and add regression test",
    content:
      "Investigate and fix this bug systematically:\n1. Reproduce or trace the exact root cause (no guessing).\n2. Explain why it happens in 2–3 sentences.\n3. Apply the minimal clean fix and add a regression test proving it cannot recur.",
    pinned: false,
    builtIn: true,
    updatedAt: 1,
  },
  {
    id: "builtin-plan",
    slug: "plan",
    title: "Implementation Plan",
    category: "Planning",
    description: "Design a clear step-by-step plan before editing code",
    content:
      "Before editing any code, produce a concise implementation plan:\n- Goal & non-goals\n- Files to create/modify and exact responsibilities\n- Edge cases & verification checklist (tests/build)\nWait for confirmation if any architectural trade-off needs a decision.",
    pinned: false,
    builtIn: true,
    updatedAt: 1,
  },
  {
    id: "builtin-prompt",
    slug: "prompt",
    title: "Master Prompt Architect",
    category: "AI / Prompts",
    description: "Draft a crisp, self-contained agent prompt with constraints & verification",
    content:
      "Write a crisp, ready-to-paste prompt for an autonomous coding agent:\n- Clear objective and context\n- Exact files/modules in scope and strict boundaries (what NOT to touch)\n- Step-by-step acceptance criteria and verification commands\nReturn the prompt in a single clean Markdown block.",
    pinned: false,
    builtIn: true,
    updatedAt: 1,
  },
  {
    id: "builtin-learn",
    slug: "learn",
    title: "Learn Project Rule (/learn)",
    category: "Memory",
    description: "Extract durable lessons from this chat into .opencode/rules/*.md",
    content:
      "Review the corrections, build quirks, and conventions we discovered in this session. Save 1–2 concise, high-signal project rules into `.opencode/rules/<slug>.md` with YAML frontmatter (`title` and `paths: [...]` glob scope so they load only when relevant) and confirm what was saved.",
    pinned: false,
    builtIn: true,
    updatedAt: 1,
  },
];

export function normalizeSlug(raw: string): string {
  const cleaned = String(raw || "")
    .trim()
    .replace(/^\/+/, "")
    .toLowerCase()
    .replace(/[^a-z0-9а-яё_-]+/gi, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);
  return cleaned || "template";
}

function sanitizeTemplate(raw: unknown): PromptTemplate | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Partial<PromptTemplate>;
  const title = typeof obj.title === "string" ? obj.title.trim() : "";
  const content = typeof obj.content === "string" ? obj.content : "";
  if (!title || !content.trim()) return null;
  const id =
    typeof obj.id === "string" && obj.id.trim()
      ? obj.id.trim()
      : `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    slug: normalizeSlug(typeof obj.slug === "string" && obj.slug ? obj.slug : title),
    title,
    category: typeof obj.category === "string" && obj.category.trim() ? obj.category.trim() : "General",
    description: typeof obj.description === "string" ? obj.description.trim() : "",
    content,
    pinned: Boolean(obj.pinned),
    builtIn: Boolean(obj.builtIn),
    updatedAt: typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt) ? obj.updatedAt : Date.now(),
  };
}

export function loadPromptLibrary(): PromptTemplate[] {
  try {
    const raw = localStorage.getItem(STORAGE_PROMPT_LIBRARY);
    if (!raw) return DEFAULT_PROMPT_TEMPLATES.map((t) => ({ ...t }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_PROMPT_TEMPLATES.map((t) => ({ ...t }));
    const cleaned = parsed
      .map(sanitizeTemplate)
      .filter((t): t is PromptTemplate => Boolean(t));
    return cleaned.length > 0 ? cleaned : DEFAULT_PROMPT_TEMPLATES.map((t) => ({ ...t }));
  } catch {
    return DEFAULT_PROMPT_TEMPLATES.map((t) => ({ ...t }));
  }
}

export function savePromptLibrary(items: PromptTemplate[]): void {
  try {
    localStorage.setItem(STORAGE_PROMPT_LIBRARY, JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
  try {
    window.dispatchEvent(new CustomEvent(PROMPT_LIBRARY_CHANGED_EVENT, { detail: items }));
  } catch {
    // ignore in non-browser test environments
  }
}

export function resetPromptLibraryToDefaults(): PromptTemplate[] {
  const defaults = DEFAULT_PROMPT_TEMPLATES.map((t) => ({ ...t }));
  savePromptLibrary(defaults);
  return defaults;
}

export function upsertPromptTemplate(
  list: PromptTemplate[],
  draft: {
    id?: string;
    slug: string;
    title: string;
    category: string;
    description: string;
    content: string;
    pinned?: boolean;
  }
): { list: PromptTemplate[]; saved: PromptTemplate } {
  const title = draft.title.trim() || "Untitled Prompt";
  const baseSlug = normalizeSlug(draft.slug || title);
  const existingIdx = draft.id ? list.findIndex((t) => t.id === draft.id) : -1;

  // Ensure slug uniqueness among other templates
  const usedSlugs = new Set(
    list.filter((_, idx) => idx !== existingIdx).map((t) => t.slug.toLowerCase())
  );
  let uniqueSlug = baseSlug;
  let suffix = 2;
  while (usedSlugs.has(uniqueSlug.toLowerCase())) {
    uniqueSlug = `${baseSlug.slice(0, 28)}-${suffix++}`;
  }

  const saved: PromptTemplate = {
    id: existingIdx >= 0 ? list[existingIdx].id : `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    slug: uniqueSlug,
    title,
    category: draft.category.trim() || "General",
    description: draft.description.trim(),
    content: draft.content,
    pinned: Boolean(draft.pinned),
    builtIn: existingIdx >= 0 ? Boolean(list[existingIdx].builtIn) : false,
    updatedAt: Date.now(),
  };

  if (existingIdx >= 0) {
    const next = list.slice();
    next[existingIdx] = saved;
    return { list: next, saved };
  }
  return { list: [saved, ...list], saved };
}

export function deletePromptTemplate(list: PromptTemplate[], id: string): PromptTemplate[] {
  return list.filter((t) => t.id !== id);
}

export function togglePinPromptTemplate(list: PromptTemplate[], id: string): PromptTemplate[] {
  return list.map((t) => (t.id === id ? { ...t, pinned: !t.pinned, updatedAt: Date.now() } : t));
}

export function sortPromptTemplates(list: PromptTemplate[]): PromptTemplate[] {
  return [...list].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    return a.title.localeCompare(b.title);
  });
}

export function filterPromptTemplates(list: PromptTemplate[], query: string): PromptTemplate[] {
  const sorted = sortPromptTemplates(list);
  const q = query.trim().toLowerCase().replace(/^\/+/, "");
  if (!q) return sorted;

  const scored = sorted
    .map((item) => {
      const slug = item.slug.toLowerCase();
      const title = item.title.toLowerCase();
      const cat = item.category.toLowerCase();
      const desc = item.description.toLowerCase();
      const body = item.content.toLowerCase();

      let score = 0;
      if (slug === q) score = 120;
      else if (slug.startsWith(q)) score = 100;
      else if (title.startsWith(q)) score = 85;
      else if (slug.includes(q)) score = 70;
      else if (title.includes(q)) score = 60;
      else if (cat.includes(q) || desc.includes(q)) score = 40;
      else if (body.includes(q)) score = 20;

      if (score > 0 && item.pinned) score += 8;
      return { item, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.map((x) => x.item);
}

/**
 * Detects an active `/template` token at the end of composer text.
 * Matches only at the beginning of input or right after whitespace so URLs (`https://...`)
 * and relative file paths (`src/app.ts`) never trigger the slash popover.
 */
export function detectSlashCommandQuery(value: string): string | null {
  const match = value.match(/(?:^|\s)\/([a-zA-Z0-9а-яё_-]*)$/);
  return match ? match[1] : null;
}

export function applySlashTemplate(value: string, templateContent: string): string {
  const match = value.match(/(^|\s)\/[a-zA-Z0-9а-яё_-]*$/);
  if (!match) {
    return value ? `${value}\n${templateContent}` : templateContent;
  }
  const prefix = value.slice(0, match.index ?? 0) + (match[1] || "");
  return `${prefix}${templateContent}`;
}
