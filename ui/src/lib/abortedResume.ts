import type { OcMessageBundle, OcMessageInfo, OcPart, OcTextPart, OcTodoItem, OcToolPart } from "./types";

export const STUDIO_CONTINUE_ACTION = "continue-aborted";
export const STUDIO_CONTINUE_CONTEXT_ACTION = "continue-aborted-context";
export const STUDIO_COMPACT_RESUME_ACTION = "compaction-resume-todos";
export const STUDIO_RESUME_HEADER = "[Studio Resume: Interrupted Turn]";

const ABORT_PATTERN =
  /\b(abort(?:ed|ing)?|cancel(?:led|ed|ing)?|interrupt(?:ed|ing)?|stopped by user|user aborted|operation was aborted|execution aborted|terminated by user)\b/i;

export interface InterruptedToolDigest {
  tool: string;
  summary: string;
  isSubagent: boolean;
  error?: string;
}

export interface CompletedToolDigest {
  tool: string;
  summary: string;
}

export interface InterruptedTurnSummary {
  messageId: string;
  kind: "aborted" | "error";
  errorText: string;
  completedTools: CompletedToolDigest[];
  editedFiles: string[];
  interruptedTools: InterruptedToolDigest[];
  partialTextTail: string;
  hasCompletedWork: boolean;
  originalUserPromptPreview: string;
  assistantAgent?: string;
  assistantModel?: { providerID: string; modelID: string };
}

export interface ContinuePromptPayload {
  visibleText: string;
  syntheticContext: string;
  parts: Array<{
    type: "text";
    text: string;
    synthetic?: boolean;
    metadata?: Record<string, unknown>;
  }>;
}

export function extractErrorMessage(error?: OcMessageInfo["error"] | null): string {
  if (!error) return "";
  return String(error.data?.message || error.message || error.name || "").trim();
}

export function isAbortedError(error?: OcMessageInfo["error"] | null): boolean {
  if (!error) return false;
  const name = String(error.name || "");
  if (/abort|cancel|interrupt/i.test(name)) return true;
  const msg = extractErrorMessage(error);
  return ABORT_PATTERN.test(msg);
}

export function isAbortedToolError(errorText?: string | null): boolean {
  if (!errorText) return false;
  return ABORT_PATTERN.test(errorText);
}

function compactOneLine(raw: string, maxLen: number): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

export function summarizeToolPartForResume(part: OcToolPart): string {
  const input = (part.state?.input && typeof part.state.input === "object"
    ? part.state.input
    : {}) as Record<string, unknown>;
  const tool = String(part.tool || "").toLowerCase();

  if (tool === "bash" || tool === "shell") {
    const cmd = String(input.command || input.cmd || input.description || "").trim();
    return cmd ? compactOneLine(cmd, 80) : "";
  }
  if (tool === "task") {
    const desc = String(input.description || input.prompt || "").trim();
    const sub = String(input.subagent_type || input.agent || "").trim();
    const label = [sub, desc].filter(Boolean).join(": ");
    return label ? compactOneLine(label, 80) : "subagent";
  }
  const filePath = String(
    input.filePath || input.file_path || input.path || input.target_file || ""
  ).trim();
  if (filePath) return compactOneLine(filePath, 80);

  const query = String(input.pattern || input.query || input.url || "").trim();
  if (query) return compactOneLine(query, 80);

  if (
    (part.state.status === "running" || part.state.status === "completed") &&
    part.state.title
  ) {
    return compactOneLine(String(part.state.title), 80);
  }
  return "";
}

function isCompactionAssistantMessage(bundle: OcMessageBundle): boolean {
  return (
    bundle.info.role === "assistant" &&
    (bundle.info.summary === true ||
      bundle.info.agent === "compaction" ||
      bundle.info.mode === "compaction")
  );
}

function isEditToolName(toolName: string): boolean {
  const t = toolName.toLowerCase();
  return t === "edit" || t === "write" || t === "patch" || t === "apply_patch" || t === "multiedit";
}

function extractEditedFileFromTool(part: OcToolPart): string | null {
  if (!isEditToolName(part.tool)) return null;
  const input = (part.state?.input && typeof part.state.input === "object"
    ? part.state.input
    : {}) as Record<string, unknown>;
  const fp = String(input.filePath || input.file_path || input.path || "").trim();
  return fp || null;
}

function hasTextAfterIndex(parts: OcPart[], index: number): boolean {
  for (let i = index + 1; i < parts.length; i++) {
    const p = parts[i];
    if (p.type === "text" && !p.ignored && !p.synthetic && p.text.trim().length > 0) {
      return true;
    }
  }
  return false;
}

/**
 * Inspects an assistant message (and the full assistant run since the preceding user message)
 * to determine whether the turn was aborted or failed and capture exact progress for continuation.
 */
export function analyzeInterruptedTurn(
  messages: OcMessageBundle[],
  targetIdx: number
): InterruptedTurnSummary | null {
  if (targetIdx < 0 || targetIdx >= messages.length) return null;
  const target = messages[targetIdx];
  if (target.info.role !== "assistant") return null;
  if (isCompactionAssistantMessage(target)) return null;

  const errorMsg = extractErrorMessage(target.info.error);
  const abortedByInfo =
    isAbortedError(target.info.error) ||
    /abort|cancel|interrupt/i.test(String(target.info.finish || ""));

  // Also detect turns where a tool/subagent was aborted and no final text followed
  let abortedToolIdx = -1;
  let abortedToolErr = "";
  for (let i = target.parts.length - 1; i >= 0; i--) {
    const p = target.parts[i];
    if (
      p.type === "tool" &&
      p.state.status === "error" &&
      isAbortedToolError(p.state.error)
    ) {
      abortedToolIdx = i;
      abortedToolErr = p.state.error;
      break;
    }
  }
  const abortedByTrailingTool =
    !errorMsg && abortedToolIdx !== -1 && !hasTextAfterIndex(target.parts, abortedToolIdx);

  if (!errorMsg && !abortedByInfo && !abortedByTrailingTool) {
    return null;
  }

  const kind: "aborted" | "error" =
    abortedByInfo || abortedByTrailingTool ? "aborted" : "error";

  // Walk backwards to find the start of this assistant run and the preceding user prompt
  let runStart = targetIdx;
  while (runStart > 0 && messages[runStart - 1].info.role === "assistant") {
    if (isCompactionAssistantMessage(messages[runStart - 1])) break;
    runStart--;
  }

  let originalUserPromptPreview = "";
  for (let i = runStart - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.info.role !== "user") continue;
    if (isStudioContinueMessage(m)) continue;
    const txt = m.parts
      .filter((p): p is OcTextPart => p.type === "text" && !p.ignored && !p.synthetic)
      .map((p) => p.text)
      .join(" ")
      .trim();
    if (txt) {
      originalUserPromptPreview = compactOneLine(txt, 220);
      break;
    }
  }

  const completedTools: CompletedToolDigest[] = [];
  const editedFilesSet = new Set<string>();
  const interruptedTools: InterruptedToolDigest[] = [];

  for (let i = runStart; i <= targetIdx; i++) {
    const bundle = messages[i];
    if (bundle.info.role !== "assistant" || isCompactionAssistantMessage(bundle)) continue;
    const isTarget = i === targetIdx;
    for (const part of bundle.parts) {
      if (part.type === "patch" && Array.isArray(part.files)) {
        for (const f of part.files) {
          if (typeof f === "string" && f.trim()) editedFilesSet.add(f.trim());
        }
        continue;
      }
      if (part.type !== "tool") continue;
      const summary = summarizeToolPartForResume(part);
      const isSubagent = String(part.tool || "").toLowerCase() === "task";

      if (part.state.status === "completed") {
        completedTools.push({ tool: part.tool, summary });
        const fp = extractEditedFileFromTool(part);
        if (fp) editedFilesSet.add(fp);
      } else if (part.state.status === "running" || part.state.status === "pending") {
        // Still running/pending on a settled interrupted turn => stopped mid-execution
        interruptedTools.push({
          tool: part.tool,
          summary,
          isSubagent,
        });
      } else if (part.state.status === "error") {
        if (isTarget || isAbortedToolError(part.state.error)) {
          interruptedTools.push({
            tool: part.tool,
            summary,
            isSubagent,
            error: compactOneLine(part.state.error || "interrupted", 120),
          });
        }
      }
    }
  }

  const lastText = target.parts
    .filter((p): p is OcTextPart => p.type === "text" && !p.ignored && !p.synthetic)
    .map((p) => p.text)
    .join("\n")
    .trim();

  const partialTextTail =
    lastText.length > 260 ? `…${lastText.slice(-260).trimStart()}` : lastText;

  const editedFiles = Array.from(editedFilesSet);
  const hasCompletedWork =
    completedTools.length > 0 || editedFiles.length > 0 || partialTextTail.length > 0;

  return {
    messageId: target.info.id,
    kind,
    errorText:
      errorMsg ||
      (abortedToolErr ? compactOneLine(abortedToolErr, 180) : "The operation was aborted."),
    completedTools,
    editedFiles,
    interruptedTools,
    partialTextTail,
    hasCompletedWork,
    originalUserPromptPreview,
    assistantAgent: target.info.agent,
    assistantModel:
      target.info.providerID && target.info.modelID
        ? { providerID: target.info.providerID, modelID: target.info.modelID }
        : target.info.model,
  };
}

function mightBeInterruptedAssistantTurn(bundle: OcMessageBundle): boolean {
  if (bundle.info.role !== "assistant") return false;
  if (isCompactionAssistantMessage(bundle)) return false;
  if (bundle.info.error) return true;
  if (bundle.info.finish && /abort|cancel|interrupt/i.test(String(bundle.info.finish))) {
    return true;
  }
  for (let i = bundle.parts.length - 1; i >= 0; i--) {
    const p = bundle.parts[i];
    if (p.type === "tool" && p.state.status === "error") {
      return true;
    }
  }
  return false;
}

/**
 * Pre-computes interrupted turn summaries ONCE per messages update, skipping
 * healthy turns in O(1) so scrolling and streaming never run O(N²) scans.
 */
export function buildInterruptedSummaryMap(
  messages: OcMessageBundle[]
): Map<string, InterruptedTurnSummary> {
  const map = new Map<string, InterruptedTurnSummary>();
  for (let i = 0; i < messages.length; i++) {
    const bundle = messages[i];
    if (!mightBeInterruptedAssistantTurn(bundle)) continue;
    const summary = analyzeInterruptedTurn(messages, i);
    if (summary) {
      map.set(bundle.info.id, summary);
    }
  }
  return map;
}

/**
 * Builds a context-aware continuation payload so the agent resumes right where
 * the aborted turn stopped without repeating completed work.
 */
export function buildContinueInterruptedPrompt(
  summary: InterruptedTurnSummary
): ContinuePromptPayload {
  const visibleText =
    summary.kind === "error" && !summary.hasCompletedWork
      ? "Retry and complete the previous request."
      : "Continue from where you were interrupted.";

  const lines: string[] = [STUDIO_RESUME_HEADER];

  if (!summary.hasCompletedWork && summary.interruptedTools.length === 0) {
    lines.push(
      `Your previous response was interrupted before any steps completed (${summary.errorText}).`,
      "Please fulfill the previous user request now from the beginning."
    );
  } else {
    lines.push(
      `Your previous turn was interrupted before completion (${summary.errorText}).`,
      "Continue seamlessly from the exact point where work stopped.",
      "",
      "Continuation rules:",
      "- Do NOT repeat or redo already completed tool calls, file reads, or already written sections.",
      "- If a tool call, edit, shell command, or subagent was interrupted mid-execution, verify the current state first and finish it cleanly.",
      "- Complete all remaining parts of the user's request and summarize the final result."
    );
  }

  const contextBullets: string[] = [];

  if (summary.originalUserPromptPreview) {
    contextBullets.push(`- Original user request: "${summary.originalUserPromptPreview}"`);
  }

  if (summary.completedTools.length > 0) {
    const recent = summary.completedTools.slice(-10);
    const formatted = recent
      .map((t) => (t.summary ? `${t.tool} (${t.summary})` : t.tool))
      .join(", ");
    const omitted = summary.completedTools.length - recent.length;
    const prefix = omitted > 0 ? `+${omitted} earlier, then ` : "";
    contextBullets.push(
      `- Already completed steps (${summary.completedTools.length}): ${prefix}${formatted}`
    );
  }

  if (summary.editedFiles.length > 0) {
    const shown = summary.editedFiles.slice(0, 12).join(", ");
    const more = summary.editedFiles.length > 12 ? ` (+${summary.editedFiles.length - 12} more)` : "";
    contextBullets.push(`- Files already touched: ${shown}${more}`);
  }

  if (summary.interruptedTools.length > 0) {
    const formatted = summary.interruptedTools
      .slice(-6)
      .map((t) => {
        const label = t.isSubagent ? `subagent ${t.tool}` : t.tool;
        const detail = t.summary ? ` (${t.summary})` : "";
        const err = t.error ? ` [${t.error}]` : " [stopped mid-execution]";
        return `${label}${detail}${err}`;
      })
      .join("; ");
    contextBullets.push(`- Interrupted mid-execution: ${formatted}`);
  }

  if (summary.partialTextTail) {
    const tailOneLine = compactOneLine(summary.partialTextTail, 240);
    contextBullets.push(`- Previous assistant response ended at: "${tailOneLine}"`);
  }

  if (contextBullets.length > 0) {
    lines.push("", "Progress snapshot before interruption:", ...contextBullets);
  }

  lines.push("", "Resume now and finish the remaining work.");

  const syntheticContext = lines.join("\n");

  return {
    visibleText,
    syntheticContext,
    parts: [
      {
        type: "text",
        text: visibleText,
        metadata: {
          studioAction: STUDIO_CONTINUE_ACTION,
          abortedMessageId: summary.messageId,
          kind: summary.kind,
        },
      },
      {
        type: "text",
        text: syntheticContext,
        synthetic: true,
        metadata: {
          studioAction: STUDIO_CONTINUE_CONTEXT_ACTION,
          abortedMessageId: summary.messageId,
        },
      },
    ],
  };
}

/**
 * Builds a continuation payload when the user stopped a turn before any assistant message was created.
 */
export function buildContinueOrphanUserPrompt(userBundle: OcMessageBundle): ContinuePromptPayload {
  const userText = userBundle.parts
    .filter((p): p is OcTextPart => p.type === "text" && !p.ignored && !p.synthetic)
    .map((p) => p.text)
    .join(" ")
    .trim();
  const preview = userText ? compactOneLine(userText, 220) : "";

  const visibleText = "Continue from where you were interrupted.";
  const syntheticContext = [
    STUDIO_RESUME_HEADER,
    "The previous user request was stopped before a response was produced.",
    preview ? `Original user request: "${preview}"` : "",
    "Please fulfill that user request now.",
  ]
    .filter(Boolean)
    .join("\n");

  return {
    visibleText,
    syntheticContext,
    parts: [
      {
        type: "text",
        text: visibleText,
        metadata: {
          studioAction: STUDIO_CONTINUE_ACTION,
          abortedMessageId: userBundle.info.id,
          kind: "aborted",
        },
      },
      {
        type: "text",
        text: syntheticContext,
        synthetic: true,
        metadata: {
          studioAction: STUDIO_CONTINUE_CONTEXT_ACTION,
          abortedMessageId: userBundle.info.id,
        },
      },
    ],
  };
}

/**
 * Detects whether a user message in the chat history was generated by Studio's "Continue" button
 * so ChatStream can render it as a sleek compact resume divider instead of a verbose user bubble.
 */
export function isStudioContinueMessage(bundle: OcMessageBundle): boolean {
  if (bundle.info.role !== "user") return false;
  for (const part of bundle.parts) {
    if (part.type !== "text") continue;
    const action = (part as OcTextPart & { metadata?: Record<string, unknown> }).metadata
      ?.studioAction;
    if (action === STUDIO_CONTINUE_ACTION || action === STUDIO_CONTINUE_CONTEXT_ACTION) {
      return true;
    }
    if (part.synthetic && part.text.startsWith(STUDIO_RESUME_HEADER)) {
      return true;
    }
  }
  return false;
}

/**
 * Formats a compact one-line summary for the interrupted banner in ChatStream.
 */
export function formatInterruptedSummaryMeta(summary: InterruptedTurnSummary): string {
  const bits: string[] = [];
  if (summary.completedTools.length > 0) {
    bits.push(
      `${summary.completedTools.length} completed step${summary.completedTools.length === 1 ? "" : "s"}`
    );
  }
  if (summary.editedFiles.length > 0) {
    bits.push(
      `${summary.editedFiles.length} file${summary.editedFiles.length === 1 ? "" : "s"} edited`
    );
  }
  if (summary.interruptedTools.length > 0) {
    const last = summary.interruptedTools[summary.interruptedTools.length - 1];
    bits.push(
      last.isSubagent
        ? `stopped in subagent`
        : `stopped in ${last.tool}`
    );
  }
  if (bits.length === 0 && summary.partialTextTail) {
    bits.push("stopped mid-response");
  }
  return bits.join(" · ");
}

/**
 * Formats the active session todo list so the agent preserves completed/in-progress items
 * verbatim across compaction or abort resumes instead of recreating a brand-new list.
 */
export function formatTodoSnapshotForResume(todos: OcTodoItem[]): string {
  if (!Array.isArray(todos) || todos.length === 0) return "";
  const lines = [
    "[Studio Todo Continuity — Preserve Existing List]",
    "The session already has an active todo list. Do NOT reset or recreate this list from scratch when calling todowrite.",
    "Keep all already-completed items and existing wording intact; only update statuses as tasks actually progress or append genuinely new follow-up items:",
  ];
  for (let i = 0; i < todos.length; i++) {
    const t = todos[i];
    const idTag = t.id ? ` (id: ${t.id})` : "";
    const prio = t.priority ? ` [${t.priority}]` : "";
    lines.push(`${i + 1}. [${t.status}]${prio}${idTag} ${t.content}`);
  }
  return lines.join("\n");
}

/**
 * Builds parts for automatic resume after context compaction while preserving the exact todo list.
 */
export function buildCompactionResumeParts(
  todos: OcTodoItem[]
): ContinuePromptPayload["parts"] {
  const parts: ContinuePromptPayload["parts"] = [
    {
      type: "text",
      text: "Context was automatically compacted. Continue seamlessly from the compacted summary and finish the remaining tasks.",
    },
  ];
  const todoBlock = formatTodoSnapshotForResume(todos);
  if (todoBlock) {
    parts.push({
      type: "text",
      text: todoBlock,
      synthetic: true,
      metadata: { studioAction: STUDIO_COMPACT_RESUME_ACTION },
    });
  }
  return parts;
}

/**
 * Appends the active todo snapshot to an interrupted-turn continue payload when todos exist.
 */
export function appendTodosToContinuePayload(
  payload: ContinuePromptPayload,
  todos: OcTodoItem[]
): ContinuePromptPayload {
  const todoBlock = formatTodoSnapshotForResume(todos);
  if (!todoBlock) return payload;
  const syntheticContext = `${payload.syntheticContext}\n\n${todoBlock}`;
  return {
    ...payload,
    syntheticContext,
    parts: payload.parts.map((p) =>
      p.synthetic ? { ...p, text: `${p.text}\n\n${todoBlock}` } : p
    ),
  };
}
