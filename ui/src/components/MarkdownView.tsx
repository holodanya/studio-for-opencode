import React, { useCallback, useMemo } from "react";
import { Marked } from "marked";
import hljs from "highlight.js";
import {
  balanceStreamingMarkdown,
  splitStableMarkdownBlocks,
} from "../lib/markdownBlocks";
import { settledMarkdownHtmlCache } from "../lib/markdownCache";

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function createMarked(fastHighlightOnly: boolean): Marked {
  return new Marked({
    gfm: true,
    breaks: true,
    renderer: {
      code({ text, lang }: { text: string; lang?: string }) {
        const language = (lang || "").trim().split(/\s+/)[0] || "";
        let highlighted = escapeHtml(text);
        try {
          if (language && hljs.getLanguage(language) && (!fastHighlightOnly || text.length < 24000)) {
            highlighted = hljs.highlight(text, { language }).value;
          } else if (!fastHighlightOnly && text.length < 24000) {
            highlighted = hljs.highlightAuto(text).value;
          }
        } catch {
          highlighted = escapeHtml(text);
        }
        const label = escapeHtml(language || "code");
        return `<div class="code-block-wrap relative group my-3.5 rounded-xl border border-line bg-code overflow-hidden">
          <div class="flex items-center justify-between h-8 pl-3.5 pr-1.5 border-b border-line text-meta text-ink-3 font-mono">
            <span>${label}</span>
            <button type="button" data-copy-code="1" class="h-6 px-2 rounded-md font-sans text-ink-3 hover:bg-white/[0.06] hover:text-ink transition-colors cursor-pointer">Copy</button>
          </div>
          <pre class="!m-0 !border-0 !rounded-none"><code class="hljs">${highlighted}</code></pre>
        </div>`;
      },
      link({ href, title, text }: { href: string; title?: string | null; text: string }) {
        const safeHref = /^https?:\/\/|^mailto:|^file:\/\//i.test(href || "") ? href : "#";
        const safeTitle = title ? ` title="${escapeHtml(title)}"` : "";
        return `<a href="${escapeHtml(safeHref)}" target="_blank" rel="noopener noreferrer"${safeTitle}>${text}</a>`;
      },
    },
  });
}

const fullMarked = createMarked(false);
const streamMarked = createMarked(true);

function parseSettledBlock(block: string): string {
  try {
    return fullMarked.parse(block || "") as string;
  } catch {
    return `<pre>${escapeHtml(block || "")}</pre>`;
  }
}

const MarkdownBlock: React.FC<{ block: string; streamingTail?: boolean }> = React.memo(
  ({ block, streamingTail = false }) => {
    const html = useMemo(() => {
      if (!streamingTail) {
        return settledMarkdownHtmlCache.getOrCompute(block || "", parseSettledBlock);
      }
      const source = balanceStreamingMarkdown(block);
      try {
        return streamMarked.parse(source || "") as string;
      } catch {
        return `<pre>${escapeHtml(source || "")}</pre>`;
      }
    }, [block, streamingTail]);

    return (
      <div
        className={`md-block ${streamingTail ? "md-block-streaming" : ""}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }
);

MarkdownBlock.displayName = "MarkdownBlock";

interface MarkdownViewProps {
  text: string;
  isStreaming?: boolean;
}

export const MarkdownView: React.FC<MarkdownViewProps> = React.memo(
  ({ text, isStreaming = false }) => {
    const blocks = useMemo(() => splitStableMarkdownBlocks(text || ""), [text]);

    // React delegated click handler avoids attaching/detaching native DOM listeners
    // when virtualized messages mount and unmount rapidly at 120Hz/280Hz.
    const handleClick = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest<HTMLButtonElement>("button[data-copy-code]");
      if (!btn) return;
      const code = btn.closest(".code-block-wrap")?.querySelector("code")?.textContent || "";
      navigator.clipboard?.writeText(code).then(() => {
        btn.textContent = "Copied";
        window.setTimeout(() => {
          btn.textContent = "Copy";
        }, 1400);
      });
    }, []);

    return (
      <div
        onClick={handleClick}
        className={`studio-markdown ${isStreaming ? "is-streaming" : ""}`}
      >
        {blocks.map((block, idx) => {
          const isTail = isStreaming && idx === blocks.length - 1;
          return <MarkdownBlock key={idx} block={block} streamingTail={isTail} />;
        })}
      </div>
    );
  }
);

MarkdownView.displayName = "MarkdownView";
