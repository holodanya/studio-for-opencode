import type { DroppedFileReadResult } from "./types";

export const MAX_ATTACHMENT_BYTES = 16 * 1024 * 1024;
const INTERNAL_CHAT_DRAG_MIME = "application/x-opencode-chat";

export interface ResolvedAttachment {
  id: string;
  filename: string;
  mime: string;
  url: string;
}

export interface SnapshotFileEntry {
  file: File;
  path?: string;
}

export interface DropSnapshot {
  files: SnapshotFileEntry[];
  fileUrls: string[];
  dataImageUrls: string[];
}

export interface ResolveDropOptions {
  readDroppedFile?: (pathOrUrl: string) => Promise<DroppedFileReadResult>;
  readFileAsDataUrl?: (file: File) => Promise<string>;
}

const EXT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  heic: "image/heic",
  heif: "image/heif",
  svg: "image/svg+xml",
  pdf: "application/pdf",
  txt: "text/plain",
  md: "text/markdown",
  json: "application/json",
  csv: "text/csv",
  log: "text/plain",
  ts: "text/plain",
  tsx: "text/plain",
  js: "text/plain",
  jsx: "text/plain",
  py: "text/plain",
  rs: "text/plain",
  go: "text/plain",
  cs: "text/plain",
  html: "text/html",
  css: "text/css",
  xml: "application/xml",
  yaml: "text/yaml",
  yml: "text/yaml",
};

export function inferMimeType(filename: string, rawType?: string): string {
  const cleanRaw = (rawType || "").trim().toLowerCase();
  if (cleanRaw && cleanRaw !== "application/octet-stream") {
    return cleanRaw;
  }
  const cleanName = (filename || "").split(/[?#]/)[0];
  const dot = cleanName.lastIndexOf(".");
  if (dot >= 0 && dot < cleanName.length - 1) {
    const ext = cleanName.slice(dot + 1).toLowerCase();
    if (EXT_TO_MIME[ext]) {
      return EXT_TO_MIME[ext];
    }
  }
  return cleanRaw || "application/octet-stream";
}

export function normalizeDataUrlMime(dataUrl: string, mime: string): string {
  if (!dataUrl.startsWith("data:") || !mime || mime === "application/octet-stream") {
    return dataUrl;
  }
  const comma = dataUrl.indexOf(",");
  if (comma < 0) return dataUrl;
  const header = dataUrl.slice(0, comma).toLowerCase();
  if (
    header === "data:;base64" ||
    header === "data:application/octet-stream;base64" ||
    header === "data:"
  ) {
    const isBase64 = header.endsWith(";base64");
    return `data:${mime}${isBase64 ? ";base64" : ""}${dataUrl.slice(comma)}`;
  }
  return dataUrl;
}

export function hasExternalFileDrag(
  dt: Pick<DataTransfer, "types" | "items"> | null | undefined,
  activeChatDrag = false
): boolean {
  if (activeChatDrag || !dt) return false;
  const types = Array.from(dt.types || []);
  if (types.includes(INTERNAL_CHAT_DRAG_MIME)) return false;

  for (const t of types) {
    const low = t.toLowerCase();
    if (
      low === "files" ||
      low === "text/uri-list" ||
      low === "public.file-url" ||
      low.startsWith("image/")
    ) {
      return true;
    }
  }

  const items = Array.from(dt.items || []);
  for (const item of items) {
    if (item.kind === "file") return true;
    const low = (item.type || "").toLowerCase();
    if (low === "text/uri-list" || low === "public.file-url" || low.startsWith("image/")) {
      return true;
    }
  }

  return false;
}

function parseUriList(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => Boolean(line) && !line.startsWith("#"));
}

function extractImgSrcsFromHtml(html: string): string[] {
  const out: string[] = [];
  const regex = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const src = (match[1] || match[2] || match[3] || "").trim();
    if (src) out.push(src);
  }
  return out;
}

function looksLikeLocalImageOrFilePath(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.includes("\n")) return false;
  if (/^file:\/\//i.test(trimmed)) return true;
  if (/^(\/|~\/|[a-zA-Z]:[\\/]).+\.(png|jpe?g|webp|gif|bmp|tiff?|heic|heif|svg|pdf)$/i.test(trimmed)) {
    return true;
  }
  return false;
}

function normalizeDedupPath(pathOrUrl: string): string {
  const trimmed = pathOrUrl.trim();
  if (/^file:\/\//i.test(trimmed)) {
    try {
      const decoded = decodeURIComponent(new URL(trimmed).pathname);
      // On Windows URL pathname starts with /C:/...
      return decoded.replace(/^\/([a-zA-Z]:\/)/, "$1").toLowerCase();
    } catch {
      return trimmed.toLowerCase();
    }
  }
  return trimmed.replace(/\\/g, "/").toLowerCase();
}

/**
 * Synchronously captures all drag payload representations during `onDrop`,
 * before Chromium clears `DataTransfer` at the end of the event turn.
 */
export function extractDropSnapshot(
  dt: Pick<DataTransfer, "files" | "items" | "getData"> | null | undefined,
  getPathForFile?: (file: File) => string
): DropSnapshot {
  const files: SnapshotFileEntry[] = [];
  const fileUrls: string[] = [];
  const dataImageUrls: string[] = [];

  if (!dt) {
    return { files, fileUrls, dataImageUrls };
  }

  const seenFileKeys = new Set<string>();
  const pushFile = (file: File | null | undefined) => {
    if (!file) return;
    let filePath = "";
    if (getPathForFile) {
      try {
        filePath = getPathForFile(file) || "";
      } catch {
        filePath = "";
      }
    }
    const key = filePath
      ? `path:${normalizeDedupPath(filePath)}`
      : `mem:${file.name}:${file.size}:${file.lastModified}:${file.type}`;
    if (seenFileKeys.has(key)) return;
    seenFileKeys.add(key);
    files.push({ file, path: filePath || undefined });
  };

  for (const file of Array.from(dt.files || [])) {
    pushFile(file);
  }

  for (const item of Array.from(dt.items || [])) {
    if (item.kind === "file") {
      try {
        pushFile(item.getAsFile());
      } catch {
        // ignore unreadable item
      }
    }
  }

  const seenFileUrls = new Set<string>();
  const pushFileUrl = (candidate: string) => {
    const clean = candidate.trim();
    if (!clean) return;
    const key = normalizeDedupPath(clean);
    if (seenFileUrls.has(key)) return;
    seenFileUrls.add(key);
    fileUrls.push(clean);
  };

  const seenDataUrls = new Set<string>();
  const pushDataImageUrl = (candidate: string) => {
    const clean = candidate.trim();
    if (!/^data:image\/[a-z0-9.+-]+;base64,/i.test(clean)) return;
    if (seenDataUrls.has(clean)) return;
    seenDataUrls.add(clean);
    dataImageUrls.push(clean);
  };

  const safeGetData = (type: string): string => {
    try {
      return dt.getData(type) || "";
    } catch {
      return "";
    }
  };

  const uriList = safeGetData("text/uri-list");
  if (uriList) {
    for (const uri of parseUriList(uriList)) {
      if (/^file:\/\//i.test(uri)) {
        pushFileUrl(uri);
      } else if (/^data:image\//i.test(uri)) {
        pushDataImageUrl(uri);
      }
    }
  }

  const publicFileUrl = safeGetData("public.file-url");
  if (publicFileUrl && /^file:\/\//i.test(publicFileUrl.trim())) {
    pushFileUrl(publicFileUrl);
  }

  const html = safeGetData("text/html");
  if (html) {
    for (const src of extractImgSrcsFromHtml(html)) {
      if (/^file:\/\//i.test(src)) {
        pushFileUrl(src);
      } else if (/^data:image\//i.test(src)) {
        pushDataImageUrl(src);
      }
    }
  }

  if (files.length === 0 && fileUrls.length === 0) {
    const plain = safeGetData("text/plain");
    if (plain && looksLikeLocalImageOrFilePath(plain)) {
      pushFileUrl(plain);
    }
  }

  return { files, fileUrls, dataImageUrls };
}

function defaultReadFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("FileReader returned non-string result"));
      }
    };
    reader.onerror = () => reject(reader.error || new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

function makeAttachmentId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function needsNativeConversion(mime: string): boolean {
  return mime === "image/tiff" || mime === "image/heic" || mime === "image/heif";
}

export async function resolveDroppedAttachments(
  snapshot: DropSnapshot,
  opts: ResolveDropOptions = {}
): Promise<{ attachments: ResolvedAttachment[]; skipped: string[] }> {
  const readAsDataUrl = opts.readFileAsDataUrl || defaultReadFileAsDataUrl;
  const readDroppedFile = opts.readDroppedFile;
  const attachments: ResolvedAttachment[] = [];
  const skipped: string[] = [];
  const coveredPaths = new Set<string>();

  for (const entry of snapshot.files) {
    const { file, path: filePath } = entry;
    const filename = file.name || "pasted-image.png";
    const mime = inferMimeType(filename, file.type);

    if (filePath) {
      coveredPaths.add(normalizeDedupPath(filePath));
    }

    if (file.size > MAX_ATTACHMENT_BYTES) {
      skipped.push(`${filename} exceeds ${Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB limit`);
      continue;
    }

    // Prefer Electron native file reader when:
    // 1. file.size === 0 (macOS NSFilePromiseProvider like Shottr may flush bytes asynchronously), or
    // 2. macOS TIFF/HEIC image that needs native PNG conversion for preview & vision APIs.
    if (readDroppedFile && filePath && (file.size === 0 || needsNativeConversion(mime))) {
      try {
        const res = await readDroppedFile(filePath);
        if (res?.ok && res.url) {
          attachments.push({
            id: makeAttachmentId(),
            filename: res.filename || filename,
            mime: res.mime || mime,
            url: res.url,
          });
          continue;
        }
      } catch {
        // Fall through to FileReader if possible
      }
    }

    if (file.size > 0) {
      try {
        const rawUrl = await readAsDataUrl(file);
        const normalizedUrl = normalizeDataUrlMime(rawUrl, mime);
        attachments.push({
          id: makeAttachmentId(),
          filename,
          mime,
          url: normalizedUrl,
        });
        continue;
      } catch {
        // Fall through to native path reader if available
      }
    }

    if (readDroppedFile && filePath) {
      try {
        const res = await readDroppedFile(filePath);
        if (res?.ok && res.url) {
          attachments.push({
            id: makeAttachmentId(),
            filename: res.filename || filename,
            mime: res.mime || mime,
            url: res.url,
          });
          continue;
        }
        if (res?.error) {
          skipped.push(`${filename}: ${res.error}`);
          continue;
        }
      } catch {
        // ignore
      }
    }

    skipped.push(`Could not read ${filename}`);
  }

  // Fallback for macOS apps (including Shottr) that provide file:// URIs in text/uri-list or text/html
  // without populating dt.files (or for additional URIs not covered by dt.files).
  if (readDroppedFile) {
    for (const fileUrl of snapshot.fileUrls) {
      const norm = normalizeDedupPath(fileUrl);
      if (coveredPaths.has(norm)) continue;
      coveredPaths.add(norm);
      try {
        const res = await readDroppedFile(fileUrl);
        if (res?.ok && res.url) {
          attachments.push({
            id: makeAttachmentId(),
            filename: res.filename || "dropped-image.png",
            mime: res.mime || "image/png",
            url: res.url,
          });
        } else if (res?.error && attachments.length === 0) {
          skipped.push(res.error);
        }
      } catch {
        // ignore
      }
    }
  }

  // Final fallback: inline data:image/... URLs dragged from web views / HTML snippets
  if (attachments.length === 0 && snapshot.dataImageUrls.length > 0) {
    for (const dataUrl of snapshot.dataImageUrls) {
      if (dataUrl.length > MAX_ATTACHMENT_BYTES * 1.4) {
        skipped.push("Dropped inline image exceeds size limit");
        continue;
      }
      const match = dataUrl.match(/^data:(image\/[a-z0-9.+-]+);base64,/i);
      const mime = match ? match[1].toLowerCase() : "image/png";
      const ext = mime.split("/")[1]?.replace("jpeg", "jpg") || "png";
      attachments.push({
        id: makeAttachmentId(),
        filename: `dropped-image.${ext}`,
        mime,
        url: dataUrl,
      });
    }
  }

  return { attachments, skipped };
}

export async function resolveFilesToAttachments(
  files: FileList | File[],
  getPathForFile?: (file: File) => string,
  opts: ResolveDropOptions = {}
): Promise<{ attachments: ResolvedAttachment[]; skipped: string[] }> {
  const entries: SnapshotFileEntry[] = Array.from(files).map((file) => {
    let filePath = "";
    if (getPathForFile) {
      try {
        filePath = getPathForFile(file) || "";
      } catch {
        filePath = "";
      }
    }
    return { file, path: filePath || undefined };
  });
  return resolveDroppedAttachments(
    { files: entries, fileUrls: [], dataImageUrls: [] },
    opts
  );
}
