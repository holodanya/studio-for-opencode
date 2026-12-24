import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bot,
  Brain,
  Check,
  Code2,
  FlaskConical,
  Globe,
  Layers,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import type {
  OcProviderCatalog,
  SubagentPresetId,
  SubagentRoleConfig,
  SubagentsConfigResponse,
} from "../lib/types";
import { getQuotaTierBadge, getSubagentRoleVisual } from "../lib/subagentTelemetry";

interface SubagentsPanelProps {
  catalog: OcProviderCatalog | null;
  onLoadConfig: () => Promise<SubagentsConfigResponse>;
  onSaveConfig: (payload: {
    preset?: SubagentPresetId;
    updates?: Array<{ id: string; model?: string; steps?: number }>;
  }) => Promise<SubagentsConfigResponse & { ok: boolean }>;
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
  catalog,
  onLoadConfig,
  onSaveConfig,
  onReloadAgents,
}) => {
  const [config, setConfig] = useState<SubagentsConfigResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [draftModels, setDraftModels] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await onLoadConfig();
      setConfig(res);
      const drafts: Record<string, string> = {};
      for (const r of res.roles) drafts[r.id] = r.model;
      setDraftModels(drafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load subagents config");
    } finally {
      setLoading(false);
    }
  }, [onLoadConfig]);

  useEffect(() => {
    void load();
  }, [load]);

  const modelGroups = useMemo(() => {
    const recommended: Array<{ value: string; label: string }> = [
      { value: "opencode-go/deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash 1017 (OpenCode Go · 50x Cache · Default Coder)" },
      { value: "opencode-go/deepseek-v4-pro", label: "DeepSeek V4 Pro (OpenCode Go · 30x Cache · Senior Coder / Architect)" },
      { value: "opencode-go/claude-haiku-5-5", label: "Claude Haiku 5.5 (OpenCode Go · Fast Coder Alt)" },
      { value: "opencode-go/gpt-6-luna", label: "GPT-6 Luna (OpenCode Go · Fast Coder Alt)" },
      { value: "opencode-go/mimo-v2.6-pro", label: "MiMo-V2.6-Pro (OpenCode Go · Legacy)" },
      { value: "opencode-go/qwen4-max", label: "Qwen 4 Max (OpenCode Go · priciest Go quota)" },
      { value: "opencode-go/glm-5.3", label: "GLM-5.3 (OpenCode Go · Independent Review)" },
      { value: "opencode-go/glm-5.3-flash", label: "GLM-5.3 Flash (OpenCode Go · Fast Research)" },
      { value: "opencode-go/minimax-m3", label: "MiniMax M3 (OpenCode Go · Large Pool)" },
      { value: "opencode-go/minimax-m3.1-flash", label: "MiniMax M3.1 Flash (OpenCode Go · Fast Verify)" },
      { value: "opencode-go/qwen3.8-flash", label: "Qwen 3.8 Flash (OpenCode Go · Fast Edits)" },
      { value: "opencode-go/kimi-k3.1-pro", label: "Kimi K3.1 Pro (OpenCode Go · Deep Reasoning)" },
      { value: "venice/qwen-3-8-flash", label: "Qwen 3.8 Flash (Venice · Pay-as-you-go)" },
      { value: "venice/deepseek-v4-1-flash-1017", label: "DeepSeek V4.1 Flash 1017 (Venice · Pay-as-you-go)" },
      { value: "venice/qwen-4-max", label: "Qwen 4 Max (Venice · Pay-as-you-go)" },
      { value: "venice/z-ai-glm-5-3", label: "GLM-5.3 (Venice · Pay-as-you-go)" },
      { value: "nano-gpt/deepseek/deepseek-v4-pro-0813", label: "DeepSeek V4 Pro (NanoGPT Pro · Code Gen)" },
      { value: "opencode/deepseek-v4.1-flash-free", label: "DeepSeek V4.1 Flash Free (OpenCode · $0)" },
      { value: "opencode/mimo-v2.6-flash-free", label: "MiMo V2.6 Flash Free (OpenCode · $0)" },
      { value: "openai/gpt-5.4-mini", label: "GPT-5.4 Mini (OpenAI Plus)" },
      { value: "openai/gpt-5.6-sol", label: "GPT-5.6 Sol (OpenAI Plus)" },
    ];
    const recSet = new Set(recommended.map((m) => m.value));
    const extras: Array<{ value: string; label: string }> = [];

    if (catalog) {
      const connected = new Set(catalog.connected || []);
      for (const prov of catalog.all || []) {
        if (!connected.has(prov.id) && prov.id !== "opencode" && prov.id !== "lmstudio") continue;
        for (const m of Object.values(prov.models || {})) {
          const val = `${prov.id}/${m.id}`;
          if (recSet.has(val)) continue;
          // Keep dropdown responsive: include connected openai/opencode/lmstudio/google + top nano-gpt
          if (
            prov.id !== "nano-gpt" ||
            /deepseek-v4|kimi-k2\.7|kimi-k3|qwen3-coder|glm-5\.3|minimax-m3/i.test(m.id)
          ) {
            extras.push({
              value: val,
              label: `${m.name || m.id} (${prov.name || prov.id})`,
            });
          }
        }
      }
    }
    return { recommended, extras };
  }, [catalog]);

  const hasDirtyChanges = useMemo(() => {
    if (!config) return false;
    return config.roles.some((r) => draftModels[r.id] && draftModels[r.id] !== r.model);
  }, [config, draftModels]);

  const handleApplyPreset = async (presetId: SubagentPresetId) => {
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const updated = await onSaveConfig({ preset: presetId });
      setConfig(updated);
      const drafts: Record<string, string> = {};
      for (const r of updated.roles) drafts[r.id] = r.model;
      setDraftModels(drafts);
      await onReloadAgents?.();
      setSavedMsg("Preset applied & live-reloaded in OpenCode");
      setTimeout(() => setSavedMsg(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply preset");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCustom = async () => {
    if (!config) return;
    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const updates = config.roles
        .filter((r) => draftModels[r.id] && draftModels[r.id] !== r.model)
        .map((r) => ({ id: r.id, model: draftModels[r.id] }));
      if (updates.length === 0) return;
      const updated = await onSaveConfig({ updates });
      setConfig(updated);
      await onReloadAgents?.();
      setSavedMsg("Subagent models saved & live-reloaded");
      setTimeout(() => setSavedMsg(null), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save subagent models");
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 justify-center text-[12.5px] text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-[#7aa2ff]" />
        <span>Loading Orchestrator & Subagent roster…</span>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Architecture Banner */}
      <div className="rounded-xl border border-[#5b8cff]/25 bg-gradient-to-br from-[#12192d]/80 to-[#0e121d]/90 p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-slate-100">
              <Layers className="w-4 h-4 text-[#7aa2ff]" />
              <span>Adaptive Parallel Orchestrator (Default Mode)</span>
            </div>
            <p className="text-[11.5px] text-slate-400 leading-relaxed">
              Your main TopBar model acts as the <strong className="text-slate-200">Orchestrator</strong>:
              trivial questions get a direct 1-turn reply, while analysis, coding, research, and reviews
              automatically fan out to specialized parallel subagents below—protecting your primary subscription quota.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={saving}
            title="Refresh config"
            className="p-1.5 rounded-lg border border-white/[0.08] text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-950/25 px-3 py-2 text-[12px] text-rose-200">
          {error}
        </div>
      )}

      {savedMsg && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/25 px-3 py-2 text-[12px] text-emerald-200 flex items-center gap-2">
          <Check className="w-3.5 h-3.5 text-emerald-400" />
          <span>{savedMsg}</span>
        </div>
      )}

      {/* 1-Click Quota Presets */}
      {config && (
        <div className="space-y-2">
          <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
            Quota & Quality Presets
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {config.presets.map((preset) => {
              const active = config.activePreset === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  disabled={saving}
                  onClick={() => void handleApplyPreset(preset.id)}
                  className={`text-left p-2.5 rounded-xl border transition-all cursor-pointer ${
                    active
                      ? "border-[#5b8cff]/55 bg-[#151e34] shadow-[0_0_16px_rgba(91,140,255,0.12)]"
                      : "border-white/[0.07] bg-[#10141f] hover:border-white/[0.16] hover:bg-[#141927]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[12px] font-semibold text-slate-100">{preset.name}</span>
                    {active && <Sparkles className="w-3.5 h-3.5 text-[#7aa2ff] shrink-0" />}
                  </div>
                  <p className="mt-1 text-[10.5px] text-slate-400 leading-snug">{preset.tagline}</p>
                  <div className="mt-1.5 text-[10px] font-mono text-teal-300/80">{preset.quotaNote}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Per-role Model Assignment */}
      {config && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
              Subagent Roles ({config.roles.length})
            </div>
            {hasDirtyChanges && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveCustom()}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#5b8cff] hover:bg-[#4c7ef0] text-white text-[11.5px] font-medium cursor-pointer disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                <span>Save & Live-Reload</span>
              </button>
            )}
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#0e121b] divide-y divide-white/[0.06] overflow-hidden">
            {config.roles.map((role) => {
              const vis = getSubagentRoleVisual(role.id);
              const selectedVal = draftModels[role.id] || role.model;
              const providerId = selectedVal.includes("/") ? selectedVal.split("/")[0] : "";
              const quota = getQuotaTierBadge(providerId);
              const isInKnownOptions =
                modelGroups.recommended.some((m) => m.value === selectedVal) ||
                modelGroups.extras.some((m) => m.value === selectedVal);

              return (
                <div
                  key={role.id}
                  className="px-3 py-2.5 flex flex-col sm:flex-row sm:items-center gap-2.5 justify-between"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[11px] font-semibold ${vis.badgeClass}`}
                      >
                        <RoleGlyph id={role.id} />
                        <span>{role.label}</span>
                      </span>
                      <span className="font-mono text-[10.5px] text-slate-500">@{role.id}</span>
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.04] text-[10px] text-slate-400">
                        {SCOPE_LABELS[role.toolsScope]}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        max {role.steps} steps
                      </span>
                      {role.id === "senior-coder" && (
                        <span className="px-1.5 py-0.5 rounded bg-cyan-500/12 border border-cyan-400/25 text-[10px] font-medium text-cyan-300">
                          Escalation · max 1
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400">{role.tagline}</div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {typeof role.variant === "string" && role.variant.trim() !== "" && (
                      <span
                        title={`Model variant: ${role.variant}`}
                        className="px-1.5 py-0.5 rounded-md border border-violet-400/30 bg-violet-500/12 text-[10px] font-semibold text-violet-200"
                      >
                        {role.variant}
                      </span>
                    )}
                    {quota && (
                      <span
                        className={`hidden md:inline-block px-1.5 py-0.5 rounded-md border text-[10px] font-medium ${quota.pillClass}`}
                      >
                        {quota.shortLabel}
                      </span>
                    )}
                    <select
                      value={selectedVal}
                      disabled={saving}
                      onChange={(e) =>
                        setDraftModels((prev) => ({ ...prev, [role.id]: e.target.value }))
                      }
                      className="w-full sm:w-64 rounded-lg bg-[#141925] border border-white/[0.1] px-2.5 py-1.5 text-[11.5px] font-mono text-slate-200 focus:outline-none focus:border-[#5b8cff]/60 cursor-pointer"
                    >
                      {!isInKnownOptions && (
                        <option value={selectedVal}>{selectedVal}</option>
                      )}
                      <optgroup label="Recommended Quota-Smart Models">
                        {modelGroups.recommended.map((m) => (
                          <option key={m.value} value={m.value}>
                            {m.label}
                          </option>
                        ))}
                      </optgroup>
                      {modelGroups.extras.length > 0 && (
                        <optgroup label="Other Connected Models">
                          {modelGroups.extras.map((m) => (
                            <option key={m.value} value={m.value}>
                              {m.label}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
