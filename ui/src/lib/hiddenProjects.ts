import type { MachineTarget, ProjectInfo } from "./types";

export const STORAGE_HIDDEN_PROJECTS = "ocs.hiddenProjects.v1";

export function makeHiddenProjectKey(machine: MachineTarget, directory: string): string {
  return `${machine}::${directory}`;
}

export function loadHiddenProjects(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_HIDDEN_PROJECTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(parsed.filter((item): item is string => typeof item === "string" && item.includes("::")))
    );
  } catch {
    return [];
  }
}

export function saveHiddenProjects(keys: string[]): void {
  try {
    localStorage.setItem(STORAGE_HIDDEN_PROJECTS, JSON.stringify(Array.from(new Set(keys))));
  } catch {
    // ignore storage errors
  }
}

export function hideProjectKey(keys: string[], key: string): string[] {
  if (keys.includes(key)) return keys;
  return [...keys, key];
}

export function unhideProjectKey(keys: string[], key: string): string[] {
  return keys.filter((k) => k !== key);
}

export function filterVisibleProjects(
  projects: ProjectInfo[],
  machine: MachineTarget,
  hiddenKeys: ReadonlySet<string>
): { visible: ProjectInfo[]; hidden: ProjectInfo[] } {
  const visible: ProjectInfo[] = [];
  const hidden: ProjectInfo[] = [];
  for (const proj of projects) {
    if (hiddenKeys.has(makeHiddenProjectKey(machine, proj.path))) {
      hidden.push(proj);
    } else {
      visible.push(proj);
    }
  }
  return { visible, hidden };
}
