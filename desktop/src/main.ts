import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  session,
  shell,
  systemPreferences,
  Tray,
} from "electron";
import { ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSplashHtml } from "./splash";

const DEFAULT_HOST_URL =
  process.env.OPENCODE_STUDIO_URL || "http://127.0.0.1:4097";

// Enable GPU-accelerated rasterization, zero-copy uploads, and native smooth
// scrolling so Electron stays locked to 120Hz (macOS ProMotion) and 280Hz
// (Windows DWM) VSync without disabling frame pacing.
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-zero-copy");
app.commandLine.appendSwitch("enable-smooth-scrolling");

interface DesktopPrefs {
  hostUrl: string;
  studioRoot?: string;
  bounds?: { width: number; height: number; x?: number; y?: number; maximized?: boolean };
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let gatewayProc: ChildProcess | null = null;
let isQuitting = false;
let prefs: DesktopPrefs = { hostUrl: DEFAULT_HOST_URL };

function prefsPath(): string {
  return path.join(app.getPath("userData"), "studio-desktop-prefs.json");
}

function loadPrefs(): DesktopPrefs {
  try {
    const raw = fs.readFileSync(prefsPath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<DesktopPrefs>;
    return {
      hostUrl:
        typeof parsed.hostUrl === "string" && /^https?:\/\//i.test(parsed.hostUrl)
          ? parsed.hostUrl.replace(/\/+$/, "")
          : DEFAULT_HOST_URL,
      studioRoot:
        typeof parsed.studioRoot === "string" && parsed.studioRoot.trim()
          ? parsed.studioRoot.trim()
          : undefined,
      bounds: parsed.bounds,
    };
  } catch {
    return { hostUrl: DEFAULT_HOST_URL };
  }
}

function savePrefs(): void {
  try {
    fs.mkdirSync(path.dirname(prefsPath()), { recursive: true });
    fs.writeFileSync(prefsPath(), JSON.stringify(prefs, null, 2), "utf8");
  } catch {
    // ignore
  }
}

async function checkStudioHealth(
  baseUrl: string,
  timeoutMs = 2000,
  requireEngine = false
): Promise<boolean> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/studio/health`, {
      signal: ctrl.signal,
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean; engine?: { healthy?: boolean } };
    return requireEngine ? Boolean(data.ok && data.engine?.healthy) : Boolean(data.ok);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * On Windows, locate the Studio for OpenCode workspace root and start the local
 * Studio Gateway (which manages engine/opencode.exe) if it isn't already running.
 */
function findLocalStudioRoot(): string | null {
  const candidates = [
    process.env.OPENCODE_STUDIO_ROOT,
    prefs.studioRoot,
    // Packaged portable/standalone bundle inside Electron's resources/studio/
    path.join(process.resourcesPath, "studio"),
    path.resolve(__dirname, "..", ".."),
    path.resolve(process.execPath, "..", "..", ".."),
    path.resolve(process.execPath, "..", "..", "..", ".."),
  ].filter((p): p is string => Boolean(p));

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "server", "dist", "index.js"))) {
      return dir;
    }
  }
  return null;
}

function isPortableBundle(): boolean {
  if (process.env.STUDIO_PORTABLE === "1") return true;
  const studioRoot = findLocalStudioRoot();
  return Boolean(studioRoot && fs.existsSync(path.join(studioRoot, "portable.json")));
}

function resolvePortableStateDir(): string {
  const portableCandidate = path.join(path.dirname(process.execPath), "data", "state");
  try {
    fs.mkdirSync(portableCandidate, { recursive: true });
    const probe = path.join(portableCandidate, `.write-test-${process.pid}`);
    fs.writeFileSync(probe, "ok", "utf8");
    fs.unlinkSync(probe);
    return portableCandidate;
  } catch {
    const fallback = path.join(app.getPath("userData"), "state");
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

/**
 * Opens an external http(s) URL in the user's system browser.
 * On Windows, if the registry URL handler (UserChoice/HKCR) points to a missing
 * path (e.g. a moved drive letter), shell.openExternal rejects — in that case,
 * fall back directly to an existing installed browser binary without shell eval.
 */
async function openExternalSafe(rawUrl: string): Promise<void> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return;
  const safeUrl = parsed.toString();

  try {
    await shell.openExternal(safeUrl);
    return;
  } catch {
    // Fall through to Windows browser binary fallback
  }

  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || "";
    const candidates = [
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
      ...(localAppData
        ? [
            path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
            path.join(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
          ]
        : []),
      "C:\\Program Files\\Mozilla Firefox\\firefox.exe",
    ];
    for (const exe of candidates) {
      if (fs.existsSync(exe)) {
        try {
          const child = spawn(exe, [safeUrl], {
            detached: true,
            stdio: "ignore",
            windowsHide: true,
          });
          child.unref();
          return;
        } catch {
          // try next candidate
        }
      }
    }
  }
}

function resolveNodeBin(): string {
  if (process.platform === "win32") return "node.exe";
  for (const cand of ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]) {
    if (fs.existsSync(cand)) return cand;
  }
  return "node";
}

async function ensureLocalBackendRunning(hostUrl: string): Promise<void> {
  if (!hostUrl.includes("127.0.0.1") && !hostUrl.includes("localhost")) return;
  if (await checkStudioHealth(hostUrl, 1200)) return;
  if (gatewayProc) return;

  const studioRoot = findLocalStudioRoot();
  if (!studioRoot) return;

  const portable = isPortableBundle();
  const serverEntry = path.join(studioRoot, "server", "dist", "index.js");

  const extraPath =
    process.platform === "darwin"
      ? `/opt/homebrew/bin:/usr/local/bin:${path.join(app.getPath("home"), ".local", "bin")}:${process.env.PATH || ""}`
      : process.env.PATH || "";

  // In portable/packaged builds, run the Gateway using Electron's own built-in Node runtime
  // (ELECTRON_RUN_AS_NODE=1) so the user NEVER needs Node.js installed on Windows!
  const useEmbeddedNode = portable || app.isPackaged;
  const bin = useEmbeddedNode ? process.execPath : resolveNodeBin();

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: extraPath,
    STUDIO_PORT: "4097",
    OPENCODE_PORT: "4096",
    ...(useEmbeddedNode ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
  };

  if (portable) {
    childEnv.STUDIO_PORTABLE = "1";
    childEnv.STUDIO_STATE_DIR = resolvePortableStateDir();
    childEnv.OPENCODE_BIN = path.join(
      studioRoot,
      "engine",
      process.platform === "win32" ? "opencode.exe" : "opencode"
    );
    delete childEnv.OPENCODE_CONFIG;
  } else {
    const configFile =
      process.platform === "win32" ? "opencode.studio.json" : "opencode.studio.mac.json";
    const candidateConfig = path.join(studioRoot, "config", configFile);
    if (fs.existsSync(candidateConfig)) {
      childEnv.OPENCODE_CONFIG = candidateConfig;
    } else {
      delete childEnv.OPENCODE_CONFIG;
    }
  }

  gatewayProc = spawn(bin, [serverEntry], {
    cwd: studioRoot,
    env: childEnv,
    stdio: "ignore",
    windowsHide: true,
  });

  gatewayProc.on("exit", () => {
    gatewayProc = null;
  });
}

function stopOwnedBackend(): void {
  if (!gatewayProc) return;
  const pid = gatewayProc.pid;
  gatewayProc = null;
  try {
    if (process.platform === "win32" && pid) {
      // Kill entire process tree (Gateway + bundled opencode.exe) cleanly so no orphan remains
      spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } else if (pid) {
      process.kill(pid, "SIGTERM");
    }
  } catch {
    // ignore
  }
}

function showSplash(status: string, error?: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const html = buildSplashHtml({
    status,
    hostUrl: prefs.hostUrl,
    error,
    isWindows: process.platform === "win32",
    portable: isPortableBundle(),
  });
  void mainWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
}

async function connectToHost(): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const portable = isPortableBundle();
  const target = (portable ? DEFAULT_HOST_URL : prefs.hostUrl).replace(/\/+$/, "");

  showSplash(`Starting local Studio for OpenCode engine at ${target}...`);

  await ensureLocalBackendRunning(target);

  const maxAttempts = target.includes("127.0.0.1") || target.includes("localhost") ? 45 : 5;
  for (let i = 0; i < maxAttempts; i++) {
    const requireEngine = portable && i < 30;
    if (await checkStudioHealth(target, 1800, requireEngine)) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        await mainWindow.loadURL(target);
      }
      return;
    }
    await new Promise((r) => setTimeout(r, 600));
  }

  // Fallback on macOS (non-portable): if local server isn't built, try a remote host directly
  if (!portable && process.platform === "darwin" && target.includes("127.0.0.1")) {
    const remoteFallback = process.env.OPENCODE_STUDIO_REMOTE_URL;
    if (remoteFallback && (await checkStudioHealth(remoteFallback, 1800))) {
      if (mainWindow && !mainWindow.isDestroyed()) {
        await mainWindow.loadURL(remoteFallback);
      }
      return;
    }
  }

  showSplash(
    "Disconnected",
    portable
      ? `Could not start the bundled OpenCode engine at ${target}. Make sure port 4096/4097 is free, then click Retry.`
      : process.platform === "win32"
        ? `Could not reach Studio for OpenCode at ${target}. Verify Node.js & Studio for OpenCode build, then click Retry.`
        : `Could not reach the remote Studio host at ${target}. Make sure Tailscale is active and Studio for OpenCode is running on the remote host.`
  );
}

function getAssetPath(filename: string): string {
  const devPath = path.resolve(__dirname, "..", "assets", filename);
  if (fs.existsSync(devPath)) return devPath;
  return path.join(process.resourcesPath, "app", "assets", filename);
}

function buildAppMenu(): void {
  const isMac = process.platform === "darwin";
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" as const },
              { type: "separator" as const },
              {
                label: "Server Connection...",
                accelerator: "CmdOrCtrl+,",
                click: () => showSplash("Choose Studio Server URL"),
              },
              { type: "separator" as const },
              { role: "services" as const },
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : []),
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Reload Workspace",
          accelerator: "CmdOrCtrl+R",
          click: () => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              void connectToHost();
            }
          },
        },
        {
          label: "Switch Server URL...",
          accelerator: "CmdOrCtrl+Shift+L",
          click: () => showSplash("Configure Studio for OpenCode Server URL"),
        },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        { role: "toggleDevTools" },
      ],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function setupWindowsTray(): void {
  if (process.platform !== "win32" || tray) return;
  const portable = isPortableBundle();
  const iconPath = getAssetPath("tray.png");
  const icon = fs.existsSync(iconPath)
    ? nativeImage.createFromPath(iconPath)
    : nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip("Studio for OpenCode");
  const menu = Menu.buildFromTemplate([
    {
      label: "Open Studio",
      click: () => {
        if (!mainWindow || mainWindow.isDestroyed()) {
          createMainWindow();
        } else {
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    ...(portable
      ? []
      : [
          {
            label: "Copy Remote URL",
            click: () => {
              const remoteUrl = process.env.OPENCODE_STUDIO_REMOTE_URL;
              if (remoteUrl) clipboard.writeText(remoteUrl);
            },
          },
        ]),
    { type: "separator" },
    {
      label: "Quit Studio",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.on("click", () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
      createMainWindow();
    } else if (mainWindow.isVisible()) {
      mainWindow.focus();
    } else {
      mainWindow.show();
    }
  });
}

function createMainWindow(): void {
  const isMac = process.platform === "darwin";
  const isWin = process.platform === "win32";
  const bounds = prefs.bounds || { width: 1480, height: 940 };

  mainWindow = new BrowserWindow({
    width: Math.max(960, bounds.width || 1480),
    height: Math.max(640, bounds.height || 940),
    x: bounds.x,
    y: bounds.y,
    minWidth: 960,
    minHeight: 620,
    backgroundColor: "#0b0c0f",
    show: false,
    icon: getAssetPath(isWin ? "icon.ico" : "icon.png"),
    titleBarStyle: isMac ? "hiddenInset" : isWin ? "hidden" : "default",
    ...(isMac ? { trafficLightPosition: { x: 14, y: 16 } } : {}),
    ...(isWin
      ? {
          titleBarOverlay: {
            color: "#101217",
            symbolColor: "#9aa4b2",
            height: 32,
          },
        }
      : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (bounds.maximized) {
    mainWindow.maximize();
  }

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  const persistBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const isMax = mainWindow.isMaximized();
    const b = isMax ? mainWindow.getNormalBounds() : mainWindow.getBounds();
    prefs.bounds = { width: b.width, height: b.height, x: b.x, y: b.y, maximized: isMax };
    savePrefs();
  };
  mainWindow.on("resize", persistBounds);
  mainWindow.on("move", persistBounds);

  // Open external links (OAuth, docs, GitHub) in system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void openExternalSafe(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith("data:")) return;
    try {
      const targetOrigin = new URL(prefs.hostUrl).origin;
      const nextOrigin = new URL(url).origin;
      if (nextOrigin !== targetOrigin) {
        event.preventDefault();
        if (/^https?:\/\//i.test(url)) {
          void openExternalSafe(url);
        }
      }
    } catch {
      event.preventDefault();
    }
  });

  // On Windows (non-portable host mode), minimize to tray on close so peer keeps live connection.
  // In Portable mode, closing the window quits cleanly and terminates the bundled engine.
  mainWindow.on("close", (e) => {
    if (isWin && !isQuitting && tray && !isPortableBundle()) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  void connectToHost();
}

const MAX_DROPPED_FILE_BYTES = 16 * 1024 * 1024;

const DROPPED_EXT_MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".json": "application/json",
  ".csv": "text/csv",
  ".log": "text/plain",
  ".ts": "text/plain",
  ".tsx": "text/plain",
  ".js": "text/plain",
  ".jsx": "text/plain",
  ".py": "text/plain",
  ".rs": "text/plain",
  ".go": "text/plain",
  ".cs": "text/plain",
  ".html": "text/html",
  ".css": "text/css",
  ".xml": "application/xml",
  ".yaml": "text/yaml",
  ".yml": "text/yaml",
};

function isBlockedSecretPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/").toLowerCase();
  const base = path.basename(normalized);
  if (
    base === ".env" ||
    base.startsWith(".env.") ||
    base === "auth.json" ||
    base === "oauth_creds.json" ||
    base === "credentials.json" ||
    base === "id_rsa" ||
    base === "id_ed25519" ||
    base.endsWith(".pem") ||
    base.endsWith(".key") ||
    base.endsWith(".p12") ||
    normalized.includes("/.git/config")
  ) {
    return true;
  }
  return false;
}

function detectImageMimeFromBuffer(buf: Buffer): string | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  if (buf.length >= 6 && (buf.subarray(0, 6).toString("ascii") === "GIF87a" || buf.subarray(0, 6).toString("ascii") === "GIF89a")) {
    return "image/gif";
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  if (
    buf.length >= 4 &&
    ((buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
      (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a))
  ) {
    return "image/tiff";
  }
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) {
    return "image/bmp";
  }
  return null;
}

async function readDroppedLocalFile(pathOrUrl: string): Promise<{
  ok: boolean;
  filename?: string;
  mime?: string;
  url?: string;
  error?: string;
}> {
  const raw = String(pathOrUrl || "").trim();
  if (!raw) return { ok: false, error: "Empty path" };

  let filePath = raw;
  if (/^file:\/\//i.test(raw)) {
    try {
      filePath = fileURLToPath(raw);
    } catch {
      return { ok: false, error: "Invalid file URL" };
    }
  }

  if (!path.isAbsolute(filePath)) {
    return { ok: false, error: "Only absolute local paths are supported" };
  }
  if (isBlockedSecretPath(filePath)) {
    return { ok: false, error: "Refusing to attach sensitive file" };
  }

  const ext = path.extname(filePath).toLowerCase();
  const knownMime = DROPPED_EXT_MIME[ext];
  if (ext && !knownMime) {
    return { ok: false, error: `Unsupported file type: ${ext}` };
  }

  // Wait briefly for macOS NSFilePromiseProvider (Shottr / CleanShot / Screenshot) to flush file bytes
  let stat: fs.Stats | null = null;
  for (let attempt = 0; attempt < 16; attempt++) {
    try {
      const s = fs.statSync(filePath);
      if (s.isFile() && s.size > 0) {
        stat = s;
        break;
      }
      if (!s.isFile()) {
        return { ok: false, error: "Dropped item is not a file" };
      }
    } catch {
      // File promise may still be writing
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  if (!stat) {
    return { ok: false, error: "Dropped file is unavailable or empty" };
  }
  if (stat.size > MAX_DROPPED_FILE_BYTES) {
    return { ok: false, error: `File exceeds ${Math.round(MAX_DROPPED_FILE_BYTES / (1024 * 1024))} MB limit` };
  }

  let buf: Buffer = fs.readFileSync(filePath);
  const sniffedImageMime = detectImageMimeFromBuffer(buf);
  let mime = sniffedImageMime || knownMime || "";
  if (!mime) {
    return { ok: false, error: "Unsupported dropped file format" };
  }

  let filename = path.basename(filePath) || "dropped-image.png";
  if (!ext && sniffedImageMime) {
    const inferredExt = sniffedImageMime.split("/")[1] || "png";
    filename = `${filename}.${inferredExt}`;
  }

  // Convert TIFF/HEIC (common on macOS drag-and-drop) to PNG for universal browser & vision model support
  if (mime === "image/tiff" || mime === "image/heic" || mime === "image/heif") {
    try {
      const img = nativeImage.createFromBuffer(buf);
      if (!img.isEmpty()) {
        const pngBuf = img.toPNG();
        if (pngBuf.length > 0 && pngBuf.length <= MAX_DROPPED_FILE_BYTES) {
          buf = pngBuf;
          mime = "image/png";
          filename = filename.replace(/\.(tiff?|heic|heif)$/i, ".png");
        }
      }
    } catch {
      // keep original bytes if conversion fails
    }
  }

  return {
    ok: true,
    filename,
    mime,
    url: `data:${mime};base64,${buf.toString("base64")}`,
  };
}

// Single-instance guard
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    prefs = loadPrefs();
    buildAppMenu();
    setupWindowsTray();

    // Allow microphone access for local Voice Input (Push-to-Talk) on localhost/Tailscale origins
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
      if (permission === "media") {
        const url = webContents.getURL();
        const isTrustedOrigin =
          /^https?:\/\/(127\.0\.0\.1|localhost|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+)(:\d+)?(\/|$)/i.test(
            url
          );
        if (!isTrustedOrigin) {
          callback(false);
          return;
        }
        if (process.platform === "darwin" && typeof systemPreferences.askForMediaAccess === "function") {
          void systemPreferences
            .askForMediaAccess("microphone")
            .then((granted) => callback(granted))
            .catch(() => callback(false));
          return;
        }
        callback(true);
        return;
      }
      callback(false);
    });

    ipcMain.on("studio:get-host-sync", (event) => {
      event.returnValue = isPortableBundle() ? DEFAULT_HOST_URL : prefs.hostUrl;
    });

    ipcMain.on("studio:get-portable-sync", (event) => {
      event.returnValue = isPortableBundle();
    });

    ipcMain.handle(
      "studio:pick-folder",
      async (
        _event,
        opts?: { title?: string; defaultPath?: string; buttonLabel?: string }
      ) => {
        const targetWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
        const dialogTitle =
          typeof opts?.title === "string" && opts.title.trim()
            ? opts.title.trim()
            : "Select Projects Folder";
        const defaultPath =
          typeof opts?.defaultPath === "string" &&
          opts.defaultPath.trim() &&
          fs.existsSync(opts.defaultPath.trim())
            ? opts.defaultPath.trim()
            : undefined;
        const buttonLabel =
          typeof opts?.buttonLabel === "string" && opts.buttonLabel.trim()
            ? opts.buttonLabel.trim()
            : undefined;
        const openOpts: Electron.OpenDialogOptions = {
          title: dialogTitle,
          ...(defaultPath ? { defaultPath } : {}),
          ...(buttonLabel ? { buttonLabel } : {}),
          properties: ["openDirectory", "createDirectory"],
        };
        const result = targetWin
          ? await dialog.showOpenDialog(targetWin, openOpts)
          : await dialog.showOpenDialog(openOpts);
        if (result.canceled || !result.filePaths?.[0]) return null;
        return result.filePaths[0];
      }
    );

    ipcMain.handle("studio:set-host", async (_event, nextUrl: string) => {
      const clean = String(nextUrl || "").trim().replace(/\/+$/, "");
      if (!/^https?:\/\//i.test(clean)) return;
      prefs.hostUrl = clean;
      savePrefs();
      await connectToHost();
    });

    ipcMain.handle("studio:retry-connect", async () => {
      await connectToHost();
    });

    ipcMain.handle("studio:open-external", async (_event, url: string) => {
      if (/^https?:\/\//i.test(url)) {
        await openExternalSafe(url);
      }
    });

    ipcMain.handle("studio:read-dropped-file", async (_event, pathOrUrl: string) => {
      return readDroppedLocalFile(pathOrUrl);
    });

    createMainWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      } else {
        mainWindow?.show();
      }
    });
  });

  app.on("before-quit", () => {
    isQuitting = true;
    stopOwnedBackend();
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      app.quit();
    }
  });
}
