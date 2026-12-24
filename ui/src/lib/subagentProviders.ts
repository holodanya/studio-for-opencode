import type { OcProviderCatalog, SubagentRoleConfig } from "./types";

export function subagentProviders(catalog: OcProviderCatalog | null) {
  if (!catalog) return [];
  const connected = new Set(catalog.connected);
  return catalog.all.filter(p => connected.has(p.id)).map(p => ({
    id: p.id,
    name: p.name || p.id,
    models: Object.values(p.models)
      .filter(m => m.capabilities?.toolcall !== false && m.status !== "deprecated")
      .map(m => ({ key: p.id + "/" + m.id, name: m.name || m.id, id: m.id }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  })).filter(p => p.models.length).sort((a, b) => a.name.localeCompare(b.name));
}

export function changedAssignments(roles: SubagentRoleConfig[], draft: Record<string, string>) {
  return roles.filter(r => draft[r.id] && draft[r.id] !== r.model)
    .map(r => ({ id: r.id, model: draft[r.id] }));
}
