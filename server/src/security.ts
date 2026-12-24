import fs from "node:fs";
import path from "node:path";
import {
  isProtectedPath,
  isProtectedProjectName,
  isSecretPath,
} from "../../plugins/policy.mjs";

export { isProtectedPath, isProtectedProjectName, isSecretPath };

function canonicalPath(input: string): string {
  // Resolve relative inputs against cwd first, then realpath the deepest
  // existing ancestor (via realpathSync.native → realpathSync, expanding
  // Windows 8.3 short names) and re-append the still-missing tail segments.
  const resolved = path.resolve(input);
  const realpath = (fs.realpathSync as any).native ?? fs.realpathSync;
  let current = resolved;
  // Collect the trailing segments that cannot be resolved because they do not exist yet.
  const tail: string[] = [];
  for (;;) {
    try {
      const real = realpath(current);
      return tail.length === 0 ? real : path.join(real, ...tail);
    } catch {
      const parent = path.dirname(current);
      if (parent === current || tail.length >= 64) {
        // Reached the filesystem root (or an absurd path): nothing left to resolve.
        return tail.length === 0 ? current : path.join(current, ...tail);
      }
      tail.unshift(path.basename(current));
      current = parent;
    }
  }
}

function normalizeForCompare(p: string): string {
  const normalized = p.replace(/\\/g, "/");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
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
  const canon = canonicalPath(resolved);
  if (isProtectedPath(resolved)) {
    return { ok: false, error: "Access to protected project is forbidden" };
  }
  if (isSecretPath(resolved)) {
    return { ok: false, error: "Access to secret or credential file is forbidden" };
  }
  if (isProtectedPath(canon)) {
    return { ok: false, error: "Access to protected project is forbidden" };
  }
  if (isSecretPath(canon)) {
    return { ok: false, error: "Access to secret or credential file is forbidden" };
  }

  const candidate = normalizeForCompare(canon);
  const insideAllowed = allowedRoots.some((root) => {
    const nr = normalizeForCompare(canonicalPath(root)).replace(/\/$/, "");
    return candidate === nr || candidate.startsWith(nr + "/");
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
