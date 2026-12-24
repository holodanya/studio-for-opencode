/**
 * Unified external link opener for Studio for OpenCode across:
 * 1. Electron Desktop (`window.studioDesktop.openExternal`)
 * 2. Local loopback Gateway fallback (`POST /api/studio/open-external`) when Windows
 *    has a stale/broken URL association (e.g. pointing to a missing drive letter)
 * 3. Standard web browser (`window.open(..., "_blank", "noopener,noreferrer")`)
 */
export function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export async function openExternalUrl(url: string): Promise<boolean> {
  if (!isSafeHttpUrl(url)) return false;

  const desktop = (
    window as unknown as {
      studioDesktop?: { openExternal?: (targetUrl: string) => Promise<void> | void };
    }
  ).studioDesktop;

  if (desktop?.openExternal) {
    try {
      await desktop.openExternal(url);
      return true;
    } catch {
      // Electron's shell.openExternal failed (e.g. broken Windows HKCR ProgId) —
      // try the loopback Studio Gateway browser fallback before giving up.
      try {
        const res = await fetch("/api/studio/open-external", {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ url }),
        });
        if (res.ok) return true;
      } catch {
        // ignore and fall through
      }
    }
  }

  window.open(url, "_blank", "noopener,noreferrer");
  return true;
}

/**
 * Installs a single document-level click interceptor so EVERY external <a href="http...">
 * link (Markdown chat answers, Quotas, Providers, Settings) opens cleanly in the
 * system browser when running inside the Electron Desktop app.
 */
export function installGlobalExternalLinkHandler(): () => void {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0) return;
    const desktop = (
      window as unknown as {
        studioDesktop?: { openExternal?: (targetUrl: string) => Promise<void> | void };
      }
    ).studioDesktop;
    if (!desktop?.openExternal) return;

    const target = e.target as HTMLElement | null;
    const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute("href") || "";
    if (!isSafeHttpUrl(href)) return;

    // Only intercept external origins (let same-origin app navigation behave normally)
    try {
      const nextOrigin = new URL(href).origin;
      if (nextOrigin === window.location.origin) return;
    } catch {
      return;
    }

    e.preventDefault();
    void openExternalUrl(href);
  };

  document.addEventListener("click", onClick);
  return () => document.removeEventListener("click", onClick);
}
