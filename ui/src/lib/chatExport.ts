import type { OcMessageBundle, OcPart } from "./types";

export interface ChatExportMeta {
  title?: string;
  projectName?: string;
  machineName?: string;
  exportedAt?: Date;
}

function formatTimestamp(ms?: number): string {
  if (!ms || !Number.isFinite(ms)) return "";
  try {
    return new Date(ms).toISOString().replace("T", " ").slice(0, 19);
  } catch {
    return "";
  }
}

function summarizeToolPart(part: Extract<OcPart, { type: "tool" }>): string {
  const status = part.state?.status || "pending";
  const title =
    "title" in part.state && typeof part.state.title === "string" && part.state.title
      ? ` — ${part.state.title}`
      : "";
  const err =
    part.state?.status === "error" && part.state.error ? ` (${part.state.error.slice(0, 120)})` : "";
  return `- \`${part.tool}\` [${status}]${title}${err}`;
}

export function formatChatToMarkdown(
  messages: OcMessageBundle[],
  meta: ChatExportMeta = {}
): string {
  const exportedAt = meta.exportedAt || new Date();
  const title = (meta.title || "").trim() || "Studio for OpenCode Chat";
  const lines: string[] = [];

  lines.push(`# ${title}`);
  lines.push("");
  const metaRows: string[] = [];
  if (meta.projectName) metaRows.push(`**Project:** \`${meta.projectName}\``);
  if (meta.machineName) metaRows.push(`**Machine:** \`${meta.machineName}\``);
  metaRows.push(`**Exported:** ${exportedAt.toISOString().replace("T", " ").slice(0, 19)} UTC`);
  metaRows.push(`**Messages:** ${messages.length}`);
  lines.push(metaRows.join(" · "));
  lines.push("");
  lines.push("---");
  lines.push("");

  for (const msg of messages) {
    const role = msg.info.role === "user" ? "User" : "Assistant";
    const modelTag =
      msg.info.role === "assistant" && msg.info.modelID
        ? ` · \`${msg.info.modelID}\``
        : "";
    const timeTag = msg.info.time?.created ? ` · ${formatTimestamp(msg.info.time.created)}` : "";
    lines.push(`## ${role}${modelTag}${timeTag}`);
    lines.push("");

    const textParts: string[] = [];
    const fileParts: string[] = [];
    const toolLines: string[] = [];
    const reasoningParts: string[] = [];

    for (const part of msg.parts || []) {
      if (part.type === "text" && !part.ignored && !part.synthetic && part.text?.trim()) {
        textParts.push(part.text.trim());
      } else if (part.type === "file") {
        fileParts.push(part.filename || part.mime || "attachment");
      } else if (part.type === "tool") {
        toolLines.push(summarizeToolPart(part));
      } else if (part.type === "reasoning" && part.text?.trim()) {
        reasoningParts.push(part.text.trim());
      }
    }

    if (fileParts.length > 0) {
      lines.push(`> Attachments: ${fileParts.map((f) => `\`${f}\``).join(", ")}`);
      lines.push("");
    }

    if (textParts.length > 0) {
      lines.push(textParts.join("\n\n"));
      lines.push("");
    }

    if (toolLines.length > 0) {
      lines.push("<details>");
      lines.push(`<summary>Tool calls (${toolLines.length})</summary>`);
      lines.push("");
      lines.push(...toolLines);
      lines.push("");
      lines.push("</details>");
      lines.push("");
    }

    if (reasoningParts.length > 0) {
      lines.push("<details>");
      lines.push("<summary>Reasoning</summary>");
      lines.push("");
      lines.push(reasoningParts.join("\n\n"));
      lines.push("");
      lines.push("</details>");
      lines.push("");
    }

    if (msg.info.error?.message) {
      lines.push(`> **Error:** ${msg.info.error.message}`);
      lines.push("");
    }

    lines.push("---");
    lines.push("");
  }

  return `${lines.join("\n").trim()}\n`;
}

export function buildExportFilename(
  title?: string,
  projectName?: string,
  now: Date = new Date()
): string {
  const datePart = now.toISOString().slice(0, 10);
  const rawBase = (title || projectName || "chat")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9а-яё_-]+/gi, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  const safeBase = rawBase || "chat";
  return `opencode-${safeBase}-${datePart}.md`;
}

export function extractSearchableText(msg: OcMessageBundle): string {
  const chunks: string[] = [];
  for (const part of msg.parts || []) {
    if (part.type === "text" && !part.ignored && part.text) {
      chunks.push(part.text);
    } else if (part.type === "reasoning" && part.text) {
      chunks.push(part.text);
    } else if (part.type === "file" && part.filename) {
      chunks.push(part.filename);
    } else if (part.type === "tool") {
      chunks.push(part.tool);
      if ("title" in part.state && typeof part.state.title === "string") {
        chunks.push(part.state.title);
      }
      if (part.state.status === "completed" && typeof part.state.output === "string") {
        chunks.push(part.state.output.slice(0, 2000));
      } else if (part.state.status === "error" && typeof part.state.error === "string") {
        chunks.push(part.state.error);
      }
    }
  }
  if (msg.info.error?.message) chunks.push(msg.info.error.message);
  return chunks.join("\n");
}

export function searchChatMessages(messages: OcMessageBundle[], query: string): string[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const matchedIds: string[] = [];
  for (const msg of messages) {
    const haystack = extractSearchableText(msg).toLowerCase();
    if (haystack.includes(q)) {
      matchedIds.push(msg.info.id);
    }
  }
  return matchedIds;
}

export function downloadMarkdownFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
