import { getStudioApi } from "../lib/api";
import { changedAssignments, subagentProviders } from "../lib/subagentProviders";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot,
  Brain,
  Check,
  Code2,
  FlaskConical,
  Globe,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  ChevronRight,
  Zap,
} from "lucide-react";
import type {
  OcProviderCatalog,
  MachineTarget,
  SubagentRoleConfig,
  SubagentsConfigResponse,
} from "../lib/types";
import { getSubagentRoleVisual } from "../lib/subagentTelemetry";

interface SubagentsPanelProps {
  catalog: OcProviderCatalog | null;
  machine: MachineTarget;
  machineLabel: string;
  onRefreshProviders: () => Promise<void>;
  onReloadAgents?: () => Promise<void>;
}

const SCOPE_LABELS: Record<SubagentRoleConfig["toolsScope"], string> = {
  "read-only": "Read-only",
  "web-docs": "Web & Docs",
  "edit-only": "Code Edits",
  "edit-shell": "Code + Shell",
  "shell-test": "Shell / Tests",
  full: "Full Tools",
};

function RoleGlyph({ id }: { id: string }) {
  const vis = getSubagentRoleVisual(id);
  const cls = "w-3.5 h-3.5 shrink-0";
  switch (vis.icon) {
    case "search":
      return <Search className={cls} />;
    case "globe":
      return <Globe className={cls} />;
    case "code":
      return <Code2 className={cls} />;
    case "brain":
      return <Brain className={cls} />;
    case "shield":
      return <ShieldCheck className={cls} />;
    case "flask":
      return <FlaskConical className={cls} />;
    case "zap":
      return <Zap className={cls} />;
    default:
      return <Bot className={cls} />;
  }
}

export const SubagentsPanel: React.FC<SubagentsPanelProps> = ({
  catalog, machine, machineLabel, onRefreshProviders, onReloadAgents,
}) => {
  const [config, setConfig] = useState<SubagentsConfigResponse | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [targets, setTargets] = useState<string[]>([]);
  const [provider, setProvider] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const providers = useMemo(() => subagentProviders(catalog), [catalog]);
  const models = useMemo(() => new Map(providers.flatMap(p =>
    p.models.map(m => [m.key, { ...m, provider: p.name }] as const)
  )), [providers]);
  const roles = config?.roles ?? [];
  const changes = changedAssignments(roles, draft);
  const unavailable = changes.some(c => !models.has(c.model));
  const current = (r: SubagentRoleConfig) => draft[r.id] || r.model;
  const preset = config?.presets.find(p => roles.every(r => p.models[r.id] === current(r)));

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      setConfig(await getStudioApi(machine).getSubagentsConfig());
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }, [machine]);
  useEffect(() => { void load(); }, [load]);

  async function save() {
    setBusy(true);
    setError("");
    try {
      const updated = await getStudioApi(machine).updateSubagentsConfig({ updates: changes });
      setConfig(updated);
      setDraft({});
      setSelected([]);
      setSaved(true);
      void onReloadAgents?.().catch(() => {});
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }

  function edit(next: Record<string, string>) {
    setSaved(false);
    setError("");
    setDraft(next);
  }

  function choose(ids: string[]) {
    const first = roles.find(r => ids.includes(r.id));
    const id = first && current(first).split("/")[0];
    setProvider(providers.find(p => p.id === id)?.id ?? providers[0]?.id ?? "");
    setSearch("");
    setTargets(ids);
  }

  if (targets.length) {
    const active = providers.find(p => p.id === provider);
    const query = search.trim().toLowerCase();
    const matches = active?.models.filter(m => (m.name + " " + m.id).toLowerCase().includes(query)) ?? [];
    const editing = roles.filter(r => targets.includes(r.id));
    return (
      <div className="flex flex-col h-full gap-3" onKeyDown={e => {
        if (e.key === "Escape") { e.preventDefault(); setTargets([]); }
      }}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Choose provider and model</h3>
            <p className="text-meta text-ink-3">{editing.map(r => r.label).join(", ")}</p>
          </div>
          <button className="btn-secondary" onClick={() => setTargets([])}>Back</button>
        </div>
        <div className="flex gap-2 flex-wrap">
          <select aria-label="Provider" className="field flex-1 min-w-36" value={provider}
            onChange={e => { setProvider(e.target.value); setSearch(""); }}>
            {providers.map(p => <option key={p.id} value={p.id}>{p.name} ({p.models.length})</option>)}
          </select>
          <input autoFocus aria-label="Search models" className="field flex-[2] min-w-40"
            value={search} onChange={e => setSearch(e.target.value)} placeholder="Search by model name or ID" />
        </div>
        <div className="text-meta text-ink-3">{matches.length} models · Models marked as incompatible with tools are hidden</div>
        <div key={provider + search} className="flex-1 overflow-y-auto rounded-xl border border-line divide-y divide-line">
          {matches.length === 0 && <p className="p-4 text-ink-3 text-meta">No matching models</p>}
          {matches.map(m => {
            const checked = editing.every(r => current(r) === m.key);
            return (
              <button key={m.key} aria-pressed={checked}
                className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-elevated aria-pressed:bg-surface cursor-pointer"
                onClick={() => {
                  edit({ ...draft, ...Object.fromEntries(targets.map(id => [id, m.key])) });
                  setTargets([]);
                  setSelected([]);
                }}>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] text-ink">{m.name}</span>
                  <span className="block text-caption font-mono break-all text-ink-3">{m.id}</span>
                </span>
                {checked && <Check className="size-4 text-ok" />}
              </button>
            );
          })}
        </div>
        <p className="text-meta text-ink-3">Review your changes on the next screen before saving.</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col h-full gap-3">
      <div className="flex gap-2 items-center">
        <h3 className="text-sm font-semibold flex-1">Subagent providers <span className="text-ink-3 font-normal">· {machineLabel}</span></h3>
        <button className="btn-ghost" title="Refresh providers and roles" aria-label="Refresh providers and roles"
          disabled={busy || !!changes.length} onClick={() => {
            void load();
            void onRefreshProviders().catch(e => setError(String(e)));
          }}><RefreshCw className={busy ? "size-4 animate-spin" : "size-4"} /></button>
      </div>
      {error && <p role="alert" className="text-meta text-err break-words">{error}</p>}
      {config && <>
        <div className="flex gap-2 items-center">
          <span className="text-meta text-ink-3">Preset</span>
          <select aria-label="Preset" className="field min-w-0 flex-1" disabled={busy} value={preset?.id ?? ""}
            title={preset && [preset.tagline, preset.quotaNote].join("\n")}
            onChange={e => {
              const next = config.presets.find(p => p.id === e.target.value);
              if (next) { edit(next.models); setSelected([]); }
            }}>
            <option disabled value="">Custom</option>
            {config.presets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <div className="flex items-center justify-between gap-2 px-2">
          <label className="flex items-center gap-2 cursor-pointer text-meta text-ink-2">
            <input type="checkbox" className="accent-accent" checked={selected.length === roles.length}
              onChange={e => setSelected(e.target.checked ? roles.map(r => r.id) : [])} />
            Select all ({roles.length})
          </label>
          <button className="btn-secondary" disabled={busy || !providers.length}
            onClick={() => choose(selected.length ? selected : roles.map(r => r.id))}>
            {selected.length ? "Change selected (" + selected.length + ")" : "Change all"}
          </button>
        </div>
        {!providers.length && <p className="text-meta text-ink-3">Connect a provider in Providers, then refresh.</p>}
        <div className="overflow-y-auto min-h-32 flex-1 rounded-xl border border-line divide-y divide-line">
          {roles.map(r => {
            const key = current(r);
            const model = models.get(key);
            const dirty = key !== r.model;
            return (
              <div key={r.id} className="flex items-center gap-2 pl-2 hover:bg-surface">
                <input type="checkbox" aria-label={"Select " + r.label} className="accent-accent"
                  checked={selected.includes(r.id)} onChange={e => setSelected(e.target.checked
                    ? [...selected, r.id] : selected.filter(id => id !== r.id))} />
                <button className="flex flex-1 items-center text-left min-w-0 py-2 pr-2 gap-2 cursor-pointer"
                  disabled={busy || !providers.length} title={r.tagline + "\n" + key}
                  onClick={() => choose([r.id])}>
                  <span className="w-[36%] shrink-0">
                    <span className="flex items-center gap-1.5 text-[13px] font-medium"><RoleGlyph id={r.id} />{r.label}</span>
                    <span className="block truncate text-caption text-ink-3">{SCOPE_LABELS[r.toolsScope]} · {r.steps} steps</span>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={model ? "text-meta text-ink-2" : "text-meta text-warn"}>
                      {model?.provider ?? key.split("/")[0] + " · Unavailable"}
                      {dirty && <span className="ml-2 text-ok">Changed</span>}
                    </span>
                    <span className="block truncate text-caption font-mono text-ink-3">
                      {key.slice(key.indexOf("/") + 1)}{!dirty && r.variant && " · " + r.variant}
                    </span>
                  </span>
                  <ChevronRight className="size-4 text-ink-3" />
                </button>
              </div>
            );
          })}
        </div>
        <div className="flex items-center gap-2">
          <span role="status" className="flex-1 text-meta text-ink-3">
            {unavailable ? "Replace unavailable models before saving." : saved ? "Saved. Applies when the engine is idle."
              : changes.length ? changes.length + (changes.length === 1 ? " pending change" : " pending changes") : "Click a role to change its provider or model."}
          </span>
          {!!changes.length && <button className="btn-ghost" disabled={busy} onClick={() => edit({})}>Discard</button>}
          <button className="btn-primary" disabled={busy || unavailable || !changes.length} onClick={save}>
            {busy && <Loader2 className="size-3 animate-spin" />} Save changes
          </button>
        </div>
      </>}
    </div>
  );
};
