/**
 * Splits streaming markdown into stable top-level blocks so finished paragraphs
 * and fenced code blocks stay memoized at 60fps while only the active trailing
 * block re-parses during live token streaming.
 */
export function splitStableMarkdownBlocks(text: string): string[] {
  if (!text) return [];
  const lines = text.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);

    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && /^\s*(`{3,}|~{3,})\s*$/.test(line)) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      current.push(line);
      continue;
    }

    if (!inFence && line.trim() === "") {
      if (current.length > 0) {
        blocks.push(current.join("\n"));
        current = [];
      }
      continue;
    }

    current.push(line);
  }

  if (current.length > 0) {
    blocks.push(current.join("\n"));
  }

  return blocks;
}

/**
 * Safely closes an open fenced code block on the trailing streaming chunk so
 * half-streamed code renders smoothly inside a styled code card instead of
 * flashing raw backticks.
 */
export function balanceStreamingMarkdown(block: string): string {
  if (!block) return "";
  const lines = block.split("\n");
  let openFence: string | null = null;
  for (const line of lines) {
    const m = line.match(/^\s*(`{3,}|~{3,})/);
    if (!m) continue;
    const marker = m[1];
    if (!openFence) {
      openFence = marker;
    } else if (marker[0] === openFence[0] && marker.length >= openFence.length && /^\s*(`{3,}|~{3,})\s*$/.test(line)) {
      openFence = null;
    }
  }
  if (openFence) {
    return `${block}\n${openFence}`;
  }
  return block;
}
