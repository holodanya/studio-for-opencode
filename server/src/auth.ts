import crypto from "node:crypto";
import fs from "node:fs";
import { IncomingMessage } from "node:http";
import path from "node:path";

export const AUTH_COOKIE_NAME = "ocs_session";

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Loads or generates a persistent 256-bit shared token under state/studio-token
 * (gitignored, mode 0600). Can be overridden via STUDIO_AUTH_TOKEN env var.
 */
export function loadOrCreateAuthToken(rootDir: string, stateDirOverride?: string): string {
  const fromEnv = (process.env.STUDIO_AUTH_TOKEN || "").trim();
  if (fromEnv) return fromEnv;

  const stateDir = stateDirOverride || path.join(rootDir, "state");
  const tokenPath = path.join(stateDir, "studio-token");
  try {
    if (fs.existsSync(tokenPath)) {
      const existing = fs.readFileSync(tokenPath, "utf8").trim();
      if (existing.length >= 24) return existing;
    }
  } catch {
    // regenerate below
  }

  const generated = crypto.randomBytes(32).toString("hex");
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(tokenPath, generated + "\n", { encoding: "utf8", mode: 0o600 });
  } catch {
    // ephemeral in-memory token fallback if disk is read-only
  }
  return generated;
}

export function loadPeerAuthToken(
  rootDir: string,
  localToken: string,
  stateDirOverride?: string
): string {
  const fromEnv = (process.env.STUDIO_PEER_TOKEN || "").trim();
  if (fromEnv) return fromEnv;
  const stateDir = stateDirOverride || path.join(rootDir, "state");
  const peerTokenPath = path.join(stateDir, "peer-token");
  try {
    if (fs.existsSync(peerTokenPath)) {
      const val = fs.readFileSync(peerTokenPath, "utf8").trim();
      if (val.length >= 24) return val;
    }
  } catch {
    // ignore
  }
  return localToken;
}

/**
 * Produces an HMAC-SHA256 signed cookie token bound to the server's shared secret.
 */
export function signSessionCookieValue(secret: string): string {
  const payload = "ocs-v1";
  const sig = crypto.createHmac("sha256", secret).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

export function buildSetSessionCookieHeader(secret: string): string {
  const val = signSessionCookieValue(secret);
  return `${AUTH_COOKIE_NAME}=${val}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`;
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

/**
 * Verifies request authentication via:
 *  1) Authorization: Bearer <token>
 *  2) Signed HttpOnly session cookie (ocs_session=...) — automatically sent by fetch & EventSource
 *  3) Optional query ?token=<token> (for non-cookie EventSource / curl tools)
 */
export function isAuthorizedRequest(
  req: IncomingMessage,
  url: URL,
  expectedSecret: string
): boolean {
  if (!expectedSecret) return false;

  // 1. Bearer header
  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const supplied = authHeader.slice(7).trim();
    if (supplied && safeEqual(supplied, expectedSecret)) {
      return true;
    }
  }

  // 2. Signed HttpOnly session cookie
  const cookies = parseCookieHeader(req.headers.cookie);
  const cookieVal = cookies[AUTH_COOKIE_NAME];
  if (cookieVal) {
    const expectedCookie = signSessionCookieValue(expectedSecret);
    if (safeEqual(cookieVal, expectedCookie)) {
      return true;
    }
  }

  // 3. Explicit query token (useful for EventSource / CLI without cookies)
  const queryToken = url.searchParams.get("token");
  if (queryToken && safeEqual(queryToken.trim(), expectedSecret)) {
    return true;
  }

  return false;
}
