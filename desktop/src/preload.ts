import { contextBridge, ipcRenderer, webUtils } from "electron";

let currentHostUrl = "";
let isPortableMode = false;
try {
  currentHostUrl = ipcRenderer.sendSync("studio:get-host-sync") as string;
  isPortableMode = Boolean(ipcRenderer.sendSync("studio:get-portable-sync"));
} catch {
  currentHostUrl = "";
  isPortableMode = false;
}

export interface DroppedFileReadResult {
  ok: boolean;
  filename?: string;
  mime?: string;
  url?: string;
  error?: string;
}

contextBridge.exposeInMainWorld("studioDesktop", {
  isDesktop: true,
  isPortable: isPortableMode,
  platform: process.platform,
  hostUrl: currentHostUrl,
  setHostUrl: (url: string) => ipcRenderer.invoke("studio:set-host", url),
  openExternal: (url: string) => ipcRenderer.invoke("studio:open-external", url),
  pickFolder: (opts?: { title?: string; defaultPath?: string; buttonLabel?: string }) =>
    ipcRenderer.invoke("studio:pick-folder", opts) as Promise<string | null>,
  retryConnect: () => ipcRenderer.invoke("studio:retry-connect"),
  getPathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  },
  readDroppedFile: (pathOrUrl: string): Promise<DroppedFileReadResult> =>
    ipcRenderer.invoke("studio:read-dropped-file", pathOrUrl) as Promise<DroppedFileReadResult>,
});
