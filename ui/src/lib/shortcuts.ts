export interface PlatformProbe {
  desktopPlatform?: string | null;
  navigatorPlatform?: string | null;
  userAgentDataPlatform?: string | null;
  userAgent?: string | null;
}

/**
 * Detects whether the current client OS is macOS (used to choose ⌘/⇧ vs Ctrl/Shift labels).
 */
export function detectIsMac(probe?: PlatformProbe): boolean {
  if (probe) {
    if (probe.desktopPlatform) {
      return probe.desktopPlatform.toLowerCase() === "darwin";
    }
    const hint =
      probe.userAgentDataPlatform || probe.navigatorPlatform || probe.userAgent || "";
    return /mac|darwin|iphone|ipad|ipod/i.test(hint);
  }

  if (typeof window !== "undefined") {
    const desktopPlatform = window.studioDesktop?.platform;
    if (desktopPlatform) {
      return desktopPlatform.toLowerCase() === "darwin";
    }
  }

  if (typeof navigator !== "undefined") {
    const uaDataPlatform = (
      navigator as Navigator & { userAgentData?: { platform?: string } }
    ).userAgentData?.platform;
    const hint = uaDataPlatform || navigator.platform || navigator.userAgent || "";
    return /mac|darwin|iphone|ipad|ipod/i.test(hint);
  }

  return false;
}

/**
 * Formats a canonical shortcut expression (e.g. "mod+K", "mod+shift+L", "mod+\\")
 * for either macOS ("⌘K", "⇧⌘L", "⌘\\") or Windows/Linux ("Ctrl+K", "Ctrl+Shift+L", "Ctrl+\\").
 */
export function formatShortcut(combo: string, isMac: boolean = detectIsMac()): string {
  const parts = combo
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);

  let hasMod = false;
  let hasCtrl = false;
  let hasAlt = false;
  let hasShift = false;
  const keys: string[] = [];

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower === "mod" || lower === "cmdorctrl") {
      hasMod = true;
    } else if (lower === "ctrl" || lower === "control") {
      hasCtrl = true;
    } else if (lower === "alt" || lower === "option") {
      hasAlt = true;
    } else if (lower === "shift") {
      hasShift = true;
    } else {
      keys.push(part);
    }
  }

  const keyStr = keys.join("+");

  if (isMac) {
    // Apple HIG order: ⌃ ⌥ ⇧ ⌘ Key
    let prefix = "";
    if (hasCtrl) prefix += "⌃";
    if (hasAlt) prefix += "⌥";
    if (hasShift) prefix += "⇧";
    if (hasMod) prefix += "⌘";
    return `${prefix}${keyStr}`;
  }

  // Windows / Linux order: Ctrl+Alt+Shift+Key
  const tokens: string[] = [];
  if (hasMod || hasCtrl) tokens.push("Ctrl");
  if (hasAlt) tokens.push("Alt");
  if (hasShift) tokens.push("Shift");
  if (keyStr) tokens.push(keyStr);
  return tokens.join("+");
}

/**
 * Matches a KeyboardEvent against a physical key code (layout-independent, so
 * Ctrl+K works even when Russian keyboard layout is active) or fallback key char.
 */
export function matchesKeyOrCode(
  e: Pick<KeyboardEvent, "key" | "code">,
  expectedKey: string,
  expectedCode: string
): boolean {
  if (e.code === expectedCode) return true;
  return (e.key || "").toLowerCase() === expectedKey.toLowerCase();
}
