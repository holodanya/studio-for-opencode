import test from "node:test";
import assert from "node:assert/strict";
import { detectIsMac, formatShortcut, matchesKeyOrCode } from "../src/lib/shortcuts.ts";

test("detectIsMac prefers Electron desktopPlatform and falls back to navigator hints", () => {
  assert.equal(detectIsMac({ desktopPlatform: "darwin" }), true);
  assert.equal(detectIsMac({ desktopPlatform: "win32" }), false);
  assert.equal(detectIsMac({ desktopPlatform: "linux" }), false);
  assert.equal(detectIsMac({ navigatorPlatform: "MacIntel" }), true);
  assert.equal(detectIsMac({ navigatorPlatform: "Win32" }), false);
  assert.equal(detectIsMac({ userAgentDataPlatform: "Windows" }), false);
  assert.equal(detectIsMac({ userAgentDataPlatform: "macOS" }), true);
});

test("formatShortcut renders macOS glyphs on Mac and Ctrl/Shift labels on Windows", () => {
  assert.equal(formatShortcut("mod+K", true), "⌘K");
  assert.equal(formatShortcut("mod+K", false), "Ctrl+K");

  assert.equal(formatShortcut("mod+shift+L", true), "⇧⌘L");
  assert.equal(formatShortcut("mod+shift+L", false), "Ctrl+Shift+L");

  assert.equal(formatShortcut("mod+\\", true), "⌘\\");
  assert.equal(formatShortcut("mod+\\", false), "Ctrl+\\");

  assert.equal(formatShortcut("mod+N", true), "⌘N");
  assert.equal(formatShortcut("mod+N", false), "Ctrl+N");

  assert.equal(formatShortcut("mod+B", true), "⌘B");
  assert.equal(formatShortcut("mod+B", false), "Ctrl+B");

  assert.equal(formatShortcut("mod+F", true), "⌘F");
  assert.equal(formatShortcut("mod+F", false), "Ctrl+F");

  assert.equal(formatShortcut("mod+Enter", true), "⌘Enter");
  assert.equal(formatShortcut("mod+Enter", false), "Ctrl+Enter");

  assert.equal(formatShortcut("alt+K", true), "⌥K");
  assert.equal(formatShortcut("alt+K", false), "Alt+K");
});

test("matchesKeyOrCode supports both English and Russian keyboard layouts via physical code", () => {
  assert.equal(matchesKeyOrCode({ key: "k", code: "KeyK" }, "k", "KeyK"), true);
  assert.equal(matchesKeyOrCode({ key: "л", code: "KeyK" }, "k", "KeyK"), true);
  assert.equal(matchesKeyOrCode({ key: "K", code: "" }, "k", "KeyK"), true);
  assert.equal(matchesKeyOrCode({ key: "j", code: "KeyJ" }, "k", "KeyK"), false);
});
