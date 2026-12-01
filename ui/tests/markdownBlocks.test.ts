import assert from "node:assert/strict";
import test from "node:test";
import {
  balanceStreamingMarkdown,
  splitStableMarkdownBlocks,
} from "../src/lib/markdownBlocks.ts";

test("splitStableMarkdownBlocks separates top-level blocks without splitting fenced code blocks", () => {
  const md = [
    "# Heading",
    "",
    "First paragraph with text.",
    "",
    "```ts",
    "const a = 1;",
    "",
    "const b = 2;",
    "```",
    "",
    "Trailing active paragraph",
  ].join("\n");

  const blocks = splitStableMarkdownBlocks(md);
  assert.equal(blocks.length, 4);
  assert.equal(blocks[0], "# Heading");
  assert.equal(blocks[1], "First paragraph with text.");
  assert.ok(blocks[2].includes("const a = 1;") && blocks[2].includes("const b = 2;"));
  assert.equal(blocks[3], "Trailing active paragraph");
});

test("balanceStreamingMarkdown safely closes an in-progress fenced code block", () => {
  const partial = "```swift\nstruct Foo {\n  let x: Int";
  const balanced = balanceStreamingMarkdown(partial);
  assert.ok(balanced.endsWith("\n```"));

  const complete = "```swift\nlet x = 1\n```";
  assert.equal(balanceStreamingMarkdown(complete), complete);
});
