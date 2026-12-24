import type { CreateProjectPayload } from "./types";

/**
 * Produces a filesystem-safe folder name suggestion from a human-readable
 * project display name (preserving Unicode letters, spaces, hyphens, underscores).
 */
export function suggestFolderName(projectName: string): string {
  return projectName
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "-")
    .replace(/\.+$/g, "")
    .replace(/^\.+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Joins a base directory and a child folder name using the base directory's
 * native separator (Windows backslash vs POSIX forward slash).
 */
export function joinPreviewPath(baseDir: string, segment: string): string {
  const cleanBase = baseDir.trim();
  const cleanSeg = segment.trim();
  if (!cleanBase) return cleanSeg;
  if (!cleanSeg) return cleanBase;
  const isWin = cleanBase.includes("\\") || /^[a-zA-Z]:/.test(cleanBase);
  const sep = isWin ? "\\" : "/";
  const trimmedBase = cleanBase.replace(/[\\/]+$/, "");
  return `${trimmedBase}${sep}${cleanSeg}`;
}

/**
 * Extracts the final directory name from either a POSIX or Windows path.
 */
export function extractFolderBasename(folderPath: string): string {
  const cleaned = folderPath.trim().replace(/[\\/]+$/, "");
  if (!cleaned) return "";
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  if (parts.length === 0) return "";
  const last = parts[parts.length - 1];
  // Avoid returning drive letter like "C:" as a project name
  if (/^[a-zA-Z]:$/.test(last)) return "";
  return last;
}

export interface CreateProjectDraft {
  name: string;
  projectsRoot: string;
  customDirectory: string;
  usingCustomDirectory: boolean;
  createSubfolder: boolean;
  subfolderName: string;
  subfolderTouched: boolean;
  initGit: boolean;
}

export interface ResolvedCreateProjectPlan {
  valid: boolean;
  error: string | null;
  previewPath: string;
  payload: CreateProjectPayload | null;
}

export function resolveCreateProjectPlan(draft: CreateProjectDraft): ResolvedCreateProjectPlan {
  const cleanName = draft.name.trim();
  const suggestedSeg = suggestFolderName(cleanName);

  if (draft.usingCustomDirectory) {
    const cleanDir = draft.customDirectory.trim();
    const effectiveSub = (draft.subfolderTouched ? draft.subfolderName : suggestedSeg).trim();
    const previewPath = draft.createSubfolder
      ? cleanDir
        ? joinPreviewPath(cleanDir, effectiveSub || "<folder>")
        : ""
      : cleanDir;

    if (!cleanName) {
      return { valid: false, error: null, previewPath, payload: null };
    }
    if (cleanName.length > 80) {
      return {
        valid: false,
        error: "Project name must be 80 characters or fewer",
        previewPath,
        payload: null,
      };
    }
    if (!cleanDir) {
      return {
        valid: false,
        error: "Choose or enter a project folder path",
        previewPath: "",
        payload: null,
      };
    }
    if (draft.createSubfolder) {
      if (!effectiveSub) {
        return {
          valid: false,
          error: "Enter a subfolder name",
          previewPath,
          payload: null,
        };
      }
      if (
        /[<>:"/\\|?*\x00-\x1f]/.test(effectiveSub) ||
        effectiveSub.startsWith(".") ||
        effectiveSub.includes("..")
      ) {
        return {
          valid: false,
          error: "Subfolder name contains invalid characters",
          previewPath,
          payload: null,
        };
      }
    }

    return {
      valid: true,
      error: null,
      previewPath,
      payload: {
        name: cleanName,
        directory: cleanDir,
        createSubfolder: draft.createSubfolder,
        ...(draft.createSubfolder ? { subfolderName: effectiveSub } : {}),
        initGit: draft.initGit,
      },
    };
  }

  // Default location inside projectsRoot
  const folderSeg = (draft.subfolderTouched ? draft.subfolderName : suggestedSeg).trim();
  const previewPath = draft.projectsRoot
    ? joinPreviewPath(draft.projectsRoot, folderSeg || "<folder>")
    : folderSeg;

  if (!cleanName) {
    return { valid: false, error: null, previewPath, payload: null };
  }
  if (cleanName.length > 80) {
    return {
      valid: false,
      error: "Project name must be 80 characters or fewer",
      previewPath,
      payload: null,
    };
  }
  if (!folderSeg) {
    return {
      valid: false,
      error: "Enter a valid folder name",
      previewPath,
      payload: null,
    };
  }
  if (
    /[<>:"/\\|?*\x00-\x1f]/.test(folderSeg) ||
    folderSeg.startsWith(".") ||
    folderSeg.includes("..")
  ) {
    return {
      valid: false,
      error: "Folder name contains invalid characters",
      previewPath,
      payload: null,
    };
  }

  return {
    valid: true,
    error: null,
    previewPath,
    payload: {
      name: cleanName,
      subfolderName: folderSeg,
      initGit: draft.initGit,
    },
  };
}
