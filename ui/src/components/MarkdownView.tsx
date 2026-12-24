import React, { useMemo, useRef, useEffect } from "react";
import { Marked } from "marked";
import hljs from "highlight.js";
import {
  balanceStreamingMarkdown,
  splitStableMarkdownBlocks,
} from "../lib/markdownBlocks";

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
          if (language && hljs.getLanguage(language)) {
            highlighted = hljs.highlight(text, { language }).value;
          } else if (!fastHighlightOnly && text.length < 24000) {
            highlighted = hljs.highlightAuto(text).value;
          }
        } catch {
          highlighted = escapeHtml(text);
        }
        const label = escapeHtml(language || "code");
        return `<div class="code-block-wrap relative group my-3.5 rounded-xl border border-[#222836] bg-[#0c0f16] overflow-hidden">
          <div class="flex items-center justify-between px-3 py-1.5 bg-[#121620] border-b border-[#1d2331] text-[11px] text-[#8b95a7] font-mono">
            <span>${label}</span>
            <button type="button" data-copy-code="1" class="px-2 py-0.5 rounded-md bg-[#1a2030] hover:bg-[#263047] text-[#cbd5e1] transition-colors cursor-pointer">Copy</button>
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

const MarkdownBlock: React.FC<{ block: string; streamingTail?: boolean }> = React.memo(
  ({ block, streamingTail = false }) => {
    const html = useMemo(() => {
      const source = streamingTail ? balanceStreamingMarkdown(block) : block;
      const parser = streamingTail ? streamMarked : fullMarked;
      try {
        return parser.parse(source || "") as string;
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
    const containerRef = useRef<HTMLDivElement>(null);

    const blocks = useMemo(() => splitStableMarkdownBlocks(text || ""), [text]);

    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const onClick = (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        const btn = target?.closest<HTMLButtonElement>("button[data-copy-code]");
        if (!btn) return;
        const code = btn.closest(".code-block-wrap")?.querySelector("code")?.textContent || "";
        navigator.clipboard?.writeText(code).then(() => {
          btn.textContent = "Copied";
          setTimeout(() => {
            btn.textContent = "Copy";
          }, 1400);
        });
      };
      el.addEventListener("click", onClick);
      return () => el.removeEventListener("click", onClick);
    }, []);

    return (
      <div
        ref={containerRef}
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
