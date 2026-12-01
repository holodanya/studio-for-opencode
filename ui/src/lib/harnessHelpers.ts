import type { OcMessageBundle, OcTodoItem, PermissionAction, ProjectPermissionRule } from "./types";

export interface ParsedDiffLine {
  index: number;
  raw: string;
  kind: "meta" | "hunk" | "add" | "del" | "ctx";
  filePath: string | null;
  newLineNumber: number | null;
  oldLineNumber: number | null;
}

/**
 * Parses unified git diff text into annotated lines with exact file paths and line numbers,
 * powering inline PR-style line comments in FilesDiffPanel.
 */
export function parseUnifiedDiffLines(diffText: string, maxLines = 800): ParsedDiffLine[] {
  if (!diffText) return [];
  const rawLines = diffText.split("\n").slice(0, maxLines);
  const out: ParsedDiffLine[] = [];
  let currentFile: string | null = null;
  let oldLine = 0;
  let newLine = 0;

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    if (raw.startsWith("diff --git ")) {
      const m = raw.match(/^diff --git a\/(.+?) b\/(.+)$/);
      currentFile = m ? m[2] : currentFile;
      out.push({ index: i, raw, kind: "meta", filePath: currentFile, newLineNumber: null, oldLineNumber: null });
      continue;
    }
    if (raw.startsWith("+++ b/")) {
      currentFile = raw.slice(6).trim();
      out.push({ index: i, raw, kind: "meta", filePath: currentFile, newLineNumber: null, oldLineNumber: null });
      continue;
    }
    if (raw.startsWith("--- ") || raw.startsWith("index ") || raw.startsWith("new file") || raw.startsWith("deleted file")) {
      out.push({ index: i, raw, kind: "meta", filePath: currentFile, newLineNumber: null, oldLineNumber: null });
      continue;
    }
    if (raw.startsWith("@@")) {
      const hm = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (hm) {
        oldLine = Number.parseInt(hm[1], 10);
        newLine = Number.parseInt(hm[2], 10);
      }
      out.push({ index: i, raw, kind: "hunk", filePath: currentFile, newLineNumber: null, oldLineNumber: null });
      continue;
    }
    if (raw.startsWith("+") && !raw.startsWith("+++")) {
      out.push({
        index: i,
        raw,
        kind: "add",
        filePath: currentFile,
        newLineNumber: newLine,
        oldLineNumber: null,
      });
      newLine++;
      continue;
    }
    if (raw.startsWith("-") && !raw.startsWith("---")) {
      out.push({
        index: i,
        raw,
        kind: "del",
        filePath: currentFile,
        newLineNumber: null,
        oldLineNumber: oldLine,
      });
      oldLine++;
      continue;
    }
    out.push({
      index: i,
      raw,
      kind: "ctx",
      filePath: currentFile,
      newLineNumber: newLine || null,
      oldLineNumber: oldLine || null,
    });
    if (newLine > 0) newLine++;
    if (oldLine > 0) oldLine++;
  }

  return out;
}

export function formatInlineDiffComment(input: {
  filePath: string;
  lineNumber: number | null;
  codeLine: string;
  comment: string;
}): string {
  const loc = input.lineNumber ? `${input.filePath}:${input.lineNumber}` : input.filePath;
  const trimmedCode = input.codeLine.replace(/^[+-]/, "").trim().slice(0, 180);
  return `Review comment on \`${loc}\`:\n\`\`\`\n${trimmedCode}\n\`\`\`\n${input.comment.trim()}`;
}

export function matchClientPermissionPattern(pattern: string, candidate: string): boolean {
  const p = pattern.trim();
  const c = candidate.trim();
  if (!p || p === "*") return true;
  const escaped = p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${escaped}$`, "i").test(c);
}

export function evaluateClientProjectPermission(
  rules: ProjectPermissionRule[],
  permission: string,
  patterns: string[]
): { action: PermissionAction; rule: ProjectPermissionRule } | null {
  const perm = (permission || "").trim().toLowerCase();
  const candidates = patterns.length > 0 ? patterns : ["*"];
  const matched = rules.filter(
    (r) =>
      (r.permission === "*" || r.permission === perm) &&
      candidates.some((c) => matchClientPermissionPattern(r.pattern, c))
  );
  if (matched.length === 0) return null;
  for (const prio of ["deny", "ask", "allow"] as const) {
    const hit = matched.find((r) => r.action === prio);
    if (hit) return { action: prio, rule: hit };
  }
  return null;
}

export function suggestClientPermissionPattern(permission: string, patterns: string[]): string {
  const perm = (permission || "").toLowerCase();
  const first = (patterns[0] || "").trim();
  if (!first) return "*";
  if (perm === "bash" || perm === "shell") {
    const tokens = first.split(/\s+/).filter(Boolean);
    if (tokens.length === 0) return "*";
    const head = tokens[0];
    if (
      ["npm", "npx", "pnpm", "yarn", "git", "pytest", "python", "python3", "dotnet", "cargo", "go", "node"].includes(
        head.toLowerCase()
      ) &&
      tokens.length >= 2
    ) {
      return `${head} ${tokens[1]}*`;
    }
    return `${head}*`;
  }
  return first;
}

export interface CheckpointEntry {
  turnIndex: number;
  messageId: string;
  promptPreview: string;
  createdAt: number;
  filesEdited: string[];
}

/** Extracts user-turn checkpoints with touched files for Visual Rewind modal. */
export function buildSessionCheckpoints(messages: OcMessageBundle[]): CheckpointEntry[] {
  const out: CheckpointEntry[] = [];
  let turnIndex = 0;

  for (let i = 0; i < messages.length; i++) {
    const bundle = messages[i];
    if (bundle.info.role !== "user") continue;
    turnIndex++;
    const textPart =
      bundle.parts.find(
        (p): p is Extract<typeof p, { type: "text" }> =>
          p.type === "text" && typeof p.text === "string" && !p.synthetic
      ) ||
      bundle.parts.find(
        (p): p is Extract<typeof p, { type: "text" }> =>
          p.type === "text" && typeof p.text === "string"
      );
    const promptPreview = String(textPart?.text || "(attachment)").trim().replace(/\s+/g, " ").slice(0, 140);

    // Collect files edited by assistant messages following this user turn until the next user turn
    const filesSet = new Set<string>();
    for (let j = i + 1; j < messages.length; j++) {
      if (messages[j].info.role === "user") break;
      for (const p of messages[j].parts) {
        if (p.type === "patch" && Array.isArray(p.files)) {
          for (const f of p.files) if (typeof f === "string") filesSet.add(f);
        }
        if (p.type === "tool" && p.state?.input && typeof p.state.input === "object") {
          const tName = String(p.tool || "").toLowerCase();
          if (["edit", "write", "patch", "apply_patch"].includes(tName)) {
            const inp = p.state.input as Record<string, unknown>;
            const fp = String(inp.filePath || inp.file_path || inp.path || "").trim();
            if (fp) filesSet.add(fp);
          }
        }
      }
    }

    out.push({
      turnIndex,
      messageId: bundle.info.id,
      promptPreview,
      createdAt: bundle.info.time?.created || 0,
      filesEdited: Array.from(filesSet),
    });
  }

  return out;
}

/** Extracts the latest completed assistant text when active agent is `plan`. */
export function extractLatestPlanText(messages: OcMessageBundle[]): { messageId: string; text: string } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.info.role !== "assistant") continue;
    if (!m.info.time?.completed) return null; // still streaming
    const text = m.parts
      .filter(
        (p): p is Extract<typeof p, { type: "text" }> => p.type === "text" && typeof p.text === "string"
      )
      .map((p) => p.text || "")
      .join("\n")
      .trim();
    if (text.length < 40) return null;
    return { messageId: m.info.id, text };
  }
  return null;
}

export function summarizeTodos(todos: OcTodoItem[]): {
  total: number;
  completed: number;
  inProgress: OcTodoItem | null;
  pct: number;
} {
  const active = todos.filter((t) => t.status !== "cancelled");
  const total = active.length;
  const completed = active.filter((t) => t.status === "completed").length;
  const inProgress = active.find((t) => t.status === "in_progress") || active.find((t) => t.status === "pending") || null;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
  return { total, completed, inProgress, pct };
}
