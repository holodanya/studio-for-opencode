import fs from "node:fs";
import path from "node:path";
import {
  isProtectedPath,
  isProtectedProjectName,
  isSecretPath,
} from "../../plugins/policy.mjs";

export { isProtectedPath, isProtectedProjectName, isSecretPath };

function safeRealpath(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/**
 * Resolves a path inside one of the allowed roots and rejects traversal,
 * protected projects, and secret files.
 */
export function resolveSafeFilePath(
  candidatePath: string,
  allowedRoots: string[]
): { ok: true; resolved: string } | { ok: false; error: string } {
  if (!candidatePath || typeof candidatePath !== "string") {
    return { ok: false, error: "Empty path" };
  }
  const resolved = path.resolve(candidatePath);
  if (isProtectedPath(resolved)) {
    return { ok: false, error: "Access to protected project is forbidden" };
  }
  if (isSecretPath(resolved)) {
    return { ok: false, error: "Access to secret or credential file is forbidden" };
  }

  const realCandidate = safeRealpath(resolved);
  const normLex = resolved.replace(/\\/g, "/").toLowerCase();
  const normReal = realCandidate.replace(/\\/g, "/").toLowerCase();
  const insideAllowed = allowedRoots.some((root) => {
    const nrLex = path.resolve(root).replace(/\\/g, "/").toLowerCase().replace(/\/$/, "");
    const nrReal = safeRealpath(root).replace(/\\/g, "/").toLowerCase().replace(/\/$/, "");
    return (
      normLex === nrLex ||
      normLex.startsWith(nrLex + "/") ||
      normReal === nrReal ||
      normReal.startsWith(nrReal + "/")
    );
  });

  if (!insideAllowed) {
    return { ok: false, error: "Path is outside allowed workspace roots" };
  }
  return { ok: true, resolved };
}

/**
 * Fail-closed client IP allowlist:
 * Allows ONLY localhost (127.0.0.1 / ::1) and Tailscale CGNAT (100.64.0.0/10).
 * Missing/unknown remoteAddress is rejected (fail closed).
 */
export function isAllowedClientIp(rawIp: string | undefined): boolean {
  if (!rawIp || typeof rawIp !== "string") return false;
  const ip = rawIp.trim().replace(/^::ffff:/, "");
  if (!ip) return false;
  if (ip === "127.0.0.1" || ip === "::1") return true;
  const parts = ip.split(".").map((n) => Number.parseInt(n, 10));
  if (
    parts.length === 4 &&
    parts.every((n, i) => String(n) === ip.split(".")[i] && n >= 0 && n <= 255)
  ) {
    // 100.64.0.0/10 (Tailscale CGNAT: 100.64.0.0 - 100.127.255.255)
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) {
      return true;
    }
  }
  return false;
}

export function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true;
  try {
    const u = new URL(origin);
    const host = u.hostname;
    if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return true;
    if (host === "dev-machine" || host.endsWith(".ts.net")) return true;
    return isAllowedClientIp(host);
  } catch {
    return false;
  }
}
