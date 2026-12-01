/**
 * Single source of truth for workspace safety policies shared by both
 * OpenCode plugins (plugins/rtk-utils.mjs) and the Studio Gateway (server/src/security.ts).
 */

export const PROTECTED_PROJECT_SEGMENTS = [
  // Add your own private project names here (optional).
  "example-private-project",
];

export const SECRET_FILE_PATTERNS = [
  /(?:^|[\\/])\.env(?:\.[^\\/\s"']+)?$/i,
  /(?:^|[\\/])auth\.json$/i,
  /(?:^|[\\/])oauth_creds\.json$/i,
  /(?:^|[\\/])lm_api_token$/i,
  /(?:^|[\\/])studio-token$/i,
  /(?:^|[\\/])peer-token$/i,
  /(?:^|[\\/])\.git[\\/]config$/i,
  /(?:^|[\\/])id_(?:rsa|ed25519|ecdsa)$/i,
  /(?:^|[\\/])credentials\.json$/i,
  /(?:^|[\\/])cookies\.sqlite$/i,
  /\.pem$/i,
  /\.key$/i,
];

export function isProtectedProjectName(name) {
  const lower = String(name || "").trim().toLowerCase();
  if (!lower) return false;
  return PROTECTED_PROJECT_SEGMENTS.some((seg) => lower.includes(seg));
}

export function isProtectedPath(filePath) {
  const lower = String(filePath || "").replace(/\\/g, "/").toLowerCase();
  if (!lower) return false;
  return PROTECTED_PROJECT_SEGMENTS.some((seg) => lower.includes(seg));
}

export function isSecretPath(filePath) {
  const normalized = String(filePath || "").trim().replace(/\\/g, "/");
  if (!normalized) return false;
  return SECRET_FILE_PATTERNS.some((re) => re.test(normalized));
}
