import React, { useCallback, useEffect, useState } from "react";
import {
  Webhook,
  Shield,
  BookOpen,
  Cpu,
  Plus,
  Trash2,
  Play,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Sparkles,
  Layers,
  Square,
  Loader2,
  MessageSquarePlus,
} from "lucide-react";
import {
  BackgroundTaskSummary,
  HarnessHooksConfig,
  HookEvent,
  HookExecutionEntry,
  LspBinaryInfo,
  MachineTarget,
  PermissionAction,
  ProjectPermissionRule,
  ProjectRuleFile,
  VerifyGateReport,
} from "../lib/types";
import { getStudioApi } from "../lib/api";

interface HarnessPanelProps {
  machine: MachineTarget;
  projectPath: string | null;
  compact?: boolean;
  onPermissionsChanged?: (rules: ProjectPermissionRule[]) => void;
  onSendOutputToChat?: (text: string) => void;
}

type SubTab = "hooks" | "permissions" | "rules" | "lsp" | "bg";

export const HarnessPanel: React.FC<HarnessPanelProps> = ({
  machine,
  projectPath,
  compact = false,
  onPermissionsChanged,
  onSendOutputToChat,
}) => {
  const [subTab, setSubTab] = useState<SubTab>("hooks");
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Background tasks state
  const [bgTasks, setBgTasks] = useState<BackgroundTaskSummary[]>([]);
  const [bgCmd, setBgCmd] = useState("");
  const [bgLog, setBgLog] = useState<{ id: string; label: string; output: string } | null>(null);

  // Hooks state
  const [hooksCfg, setHooksCfg] = useState<HarnessHooksConfig>({
    presets: { autoTypecheck: true, autoFormat: false, verifyBeforeDone: false },
    customHooks: [],
  });
  const [hooksScope, setHooksScope] = useState<"global" | "project">("global");
  const [hookLog, setHookLog] = useState<HookExecutionEntry[]>([]);
  const [newHookName, setNewHookName] = useState("");
  const [newHookEvent, setNewHookEvent] = useState<HookEvent>("PostToolUse");
  const [newHookTool, setNewHookTool] = useState("edit|write");
  const [newHookGlob, setNewHookGlob] = useState("*.ts,*.tsx");
  const [newHookCmd, setNewHookCmd] = useState("");
  const [verifyReport, setVerifyReport] = useState<VerifyGateReport | null>(null);
  const [verifying, setVerifying] = useState(false);

  // Permissions state
  const [permRules, setPermRules] = useState<ProjectPermissionRule[]>([]);
  const [newPermTool, setNewPermTool] = useState("bash");
  const [newPermPattern, setNewPermPattern] = useState("npm test*");
  const [newPermAction, setNewPermAction] = useState<PermissionAction>("allow");
  const [newPermNote, setNewPermNote] = useState("");

  // Rules state
  const [rules, setRules] = useState<ProjectRuleFile[]>([]);
  const [newRuleTitle, setNewRuleTitle] = useState("");
  const [newRulePaths, setNewRulePaths] = useState("ui/**/*.tsx");
  const [newRuleBody, setNewRuleBody] = useState("");

  // LSP state
  const [lspBinaries, setLspBinaries] = useState<LspBinaryInfo[]>([]);
  const [lspActive, setLspActive] = useState<unknown[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const api = getStudioApi(machine);
      const [h, l, bg] = await Promise.all([
        api.getHarnessHooks(projectPath || undefined),
        api.getLspStatus(),
        api.listBgTasks().catch(() => ({ tasks: [] })),
      ]);
      setHooksCfg(h.config);
      setHooksScope(h.scope);
      setHookLog(h.log || []);
      setLspBinaries(l.binaries || []);
      setLspActive(l.activeServers || []);
      setBgTasks(bg.tasks || []);

      if (projectPath) {
        const [p, r] = await Promise.all([
          api.getProjectPermissions(projectPath),
          api.listProjectRules(projectPath),
        ]);
        setPermRules(p.rules || []);
        onPermissionsChanged?.(p.rules || []);
        setRules(r.rules || []);
      } else {
        setPermRules([]);
        setRules([]);
      }
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Failed to load harness settings");
    } finally {
      setLoading(false);
    }
  }, [machine, projectPath, onPermissionsChanged]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const saveHooks = async (next: HarnessHooksConfig, scopeOverride?: "global" | "project") => {
    const scope = scopeOverride || hooksScope;
    const saved = await getStudioApi(machine).saveHarnessHooks({
      directory: scope === "project" ? projectPath || undefined : undefined,
      scope,
      config: next,
    });
    setHooksCfg(saved.config);
    setHooksScope(saved.scope);
    setStatusMsg(`Saved hooks (${saved.scope})`);
  };

  const runningBg = bgTasks.filter((t) => t.status === "running").length;

  return (
    <div className={compact ? "h-full overflow-y-auto p-2.5 space-y-3" : "space-y-4"}>
      <div className="flex items-center justify-between gap-1.5 flex-wrap">
        <div
          className={`flex items-center gap-0.5 bg-[#0b0e14] p-0.5 rounded-xl border border-[#1e2536] ${
            compact ? "w-full grid grid-cols-5" : ""
          }`}
        >
          {(
            [
              { id: "hooks", label: "Hooks", icon: <Webhook className="w-3 h-3 shrink-0" /> },
              {
                id: "permissions",
                label: compact ? "Perms" : `Permissions (${permRules.length})`,
                icon: <Shield className="w-3 h-3 shrink-0" />,
              },
              {
                id: "rules",
                label: compact ? "Rules" : `Rules (${rules.length})`,
                icon: <BookOpen className="w-3 h-3 shrink-0" />,
              },
              { id: "lsp", label: "LSP", icon: <Cpu className="w-3 h-3 shrink-0" /> },
              {
                id: "bg",
                label: runningBg > 0 ? `BG (${runningBg})` : "BG",
                icon: <Layers className="w-3 h-3 shrink-0" />,
              },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center justify-center gap-1 rounded-lg font-medium cursor-pointer transition-colors whitespace-nowrap ${
                compact ? "px-1 py-1 text-[10px]" : "px-2.5 py-1.5 text-[11.5px]"
              } ${
                subTab === t.id
                  ? "bg-[#1b2336] text-white border border-[#303d5a]"
                  : "text-slate-400 hover:text-slate-200 border border-transparent"
              }`}
            >
              {!compact && t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
        {!compact && (
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11.5px] bg-white/[0.05] hover:bg-white/[0.09] text-slate-300 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        )}
      </div>

      {statusMsg && (
        <div className="px-3 py-1.5 rounded-lg bg-[#162033] border border-[#2c4066] text-[11.5px] text-[#9cb9ff] flex items-center justify-between">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg(null)} className="text-slate-400 hover:text-white cursor-pointer">
            ×
          </button>
        </div>
      )}

      {subTab === "hooks" && (
        <div className="space-y-4">
          <div className="rounded-xl border border-[#222a3b] bg-[#131722] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[12.5px] font-semibold text-slate-100">
                  Built-in Deterministic Harness Hooks
                </div>
                <div className="text-[11px] text-slate-400">
                  Run automatically via OpenCode plugin — never forgotten by the model.
                </div>
              </div>
              {projectPath && (
                <div className="flex items-center gap-1 text-[11px] bg-[#0c0f16] p-0.5 rounded-lg border border-[#202737]">
                  {(["global", "project"] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => void saveHooks(hooksCfg, s)}
                      className={`px-2 py-0.5 rounded capitalize cursor-pointer ${
                        hooksScope === s ? "bg-[#1e273c] text-white" : "text-slate-400"
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {(
              [
                {
                  key: "autoTypecheck",
                  label: "Auto-Typecheck on Edit (PostToolUse)",
                  desc: "Runs tsc --noEmit (TS/TSX) or py_compile (Python) right after edit/write and feeds errors directly back to the agent.",
                },
                {
                  key: "autoFormat",
                  label: "Auto-Format on Edit (PostToolUse)",
                  desc: "Formats modified files using project formatter when configured.",
                },
                {
                  key: "verifyBeforeDone",
                  label: "Verify-Before-Done Gate (Stop)",
                  desc: "Enables 1-click project typecheck/test verification gate before finishing a task.",
                },
              ] as const
            ).map((preset) => (
              <label
                key={preset.key}
                className="flex items-start justify-between gap-3 p-2.5 rounded-lg bg-[#0d1018] border border-[#1d2433] cursor-pointer"
              >
                <div>
                  <div className="text-[12px] font-medium text-slate-200">{preset.label}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{preset.desc}</div>
                </div>
                <input
                  type="checkbox"
                  checked={hooksCfg.presets[preset.key]}
                  onChange={(e) =>
                    void saveHooks({
                      ...hooksCfg,
                      presets: { ...hooksCfg.presets, [preset.key]: e.target.checked },
                    })
                  }
                  className="mt-1 accent-[#5b8cff] cursor-pointer"
                />
              </label>
            ))}

            {projectPath && (
              <div className="pt-1 flex items-center gap-2">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={async () => {
                    setVerifying(true);
                    try {
                      const rep = await getStudioApi(machine).runVerifyGate(projectPath);
                      setVerifyReport(rep);
                      void loadAll();
                    } finally {
                      setVerifying(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11.5px] font-medium bg-[#5b8cff]/20 hover:bg-[#5b8cff]/30 text-[#9cb9ff] border border-[#5b8cff]/40 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-3.5 h-3.5" />
                  {verifying ? "Running Verification Gate…" : "Run Verification Gate Now"}
                </button>
                {verifyReport && (
                  <span
                    className={`text-[11.5px] font-medium ${
                      verifyReport.ok ? "text-emerald-300" : "text-rose-300"
                    }`}
                  >
                    {verifyReport.ok
                      ? `All ${verifyReport.steps.length} check(s) passed`
                      : `Failed (${verifyReport.steps.filter((s) => !s.ok).map((s) => s.name).join(", ")})`}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[#222a3b] bg-[#131722] p-3.5 space-y-2.5">
            <div className="text-[12.5px] font-semibold text-slate-100">Custom Lifecycle Hooks</div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={newHookName}
                onChange={(e) => setNewHookName(e.target.value)}
                placeholder="Hook name (e.g. ESLint check)"
                className="px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-[#242c3e] text-[12px] text-slate-200"
              />
              <select
                value={newHookEvent}
                onChange={(e) => setNewHookEvent(e.target.value as HookEvent)}
                className="px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-[#242c3e] text-[12px] text-slate-200"
              >
                <option value="PreToolUse">PreToolUse</option>
                <option value="PostToolUse">PostToolUse</option>
                <option value="Stop">Stop (Verify Gate)</option>
              </select>
              <input
                value={newHookTool}
                onChange={(e) => setNewHookTool(e.target.value)}
                placeholder="Tool regex (edit|write, bash, *)"
                className="px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-[#242c3e] text-[12px] font-mono text-slate-200"
              />
              <input
                value={newHookGlob}
                onChange={(e) => setNewHookGlob(e.target.value)}
                placeholder="File glob (*.ts,*.py)"
                className="px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-[#242c3e] text-[12px] font-mono text-slate-200"
              />
            </div>
            <div className="flex gap-2">
              <input
                value={newHookCmd}
                onChange={(e) => setNewHookCmd(e.target.value)}
                placeholder='Shell command (uses $HOOK_FILE, $HOOK_TOOL)'
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-[#242c3e] text-[12px] font-mono text-slate-200"
              />
              <button
                type="button"
                disabled={!newHookCmd.trim()}
                onClick={() => {
                  const next: HarnessHooksConfig = {
                    ...hooksCfg,
                    customHooks: [
                      ...hooksCfg.customHooks,
                      {
                        id: `hook_${Date.now()}`,
                        name: newHookName.trim() || newHookCmd.trim().slice(0, 32),
                        event: newHookEvent,
                        toolMatcher: newHookTool.trim() || "*",
                        pathGlob: newHookGlob.trim() || undefined,
                        command: newHookCmd.trim(),
                        enabled: true,
                      },
                    ],
                  };
                  setNewHookName("");
                  setNewHookCmd("");
                  void saveHooks(next);
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#5b8cff] hover:bg-[#4a7bf0] text-white cursor-pointer disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>

            {hooksCfg.customHooks.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {hooksCfg.customHooks.map((h) => (
                  <div
                    key={h.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg bg-[#0d1018] border border-[#1d2433]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[12px]">
                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300">
                          {h.event}
                        </span>
                        <span className="font-medium text-slate-200 truncate">{h.name}</span>
                        <span className="font-mono text-[10.5px] text-slate-500">({h.toolMatcher})</span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-400 truncate mt-0.5">
                        {h.command}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        void saveHooks({
                          ...hooksCfg,
                          customHooks: hooksCfg.customHooks.filter((x) => x.id !== h.id),
                        })
                      }
                      className="p-1 text-slate-400 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {hookLog.length > 0 && (
            <div className="rounded-xl border border-[#222a3b] bg-[#131722] p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] font-semibold text-slate-200">Recent Hook Runs</span>
                <button
                  type="button"
                  onClick={async () => {
                    await getStudioApi(machine).clearHarnessHookLog();
                    setHookLog([]);
                  }}
                  className="text-[11px] text-slate-400 hover:text-rose-300 cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <div className="space-y-1 max-h-[160px] overflow-y-auto">
                {hookLog.slice(0, 15).map((entry) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#0c0f16] text-[11px]"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      {entry.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      )}
                      <span className="font-mono text-[10px] text-slate-400">{entry.event}</span>
                      <span className="text-slate-200 truncate">{entry.hookName}</span>
                      {entry.target && (
                        <span className="font-mono text-slate-500 truncate">{entry.target}</span>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-slate-500 shrink-0">
                      {entry.durationMs}ms
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {subTab === "permissions" && (
        <div className="space-y-3">
          {!projectPath ? (
            <div className="text-[12px] text-slate-400">Select a project to manage per-project permission rules.</div>
          ) : (
            <>
              <div className="rounded-xl border border-[#222a3b] bg-[#131722] p-3.5 space-y-2.5">
                <div className="text-[12.5px] font-semibold text-slate-100">
                  Per-Project Permission Rules (.opencode/permissions.local.json)
                </div>
                <div className="text-[11px] text-slate-400">
                  Priority: <span className="text-rose-300">Deny</span> &gt; <span className="text-amber-300">Ask</span> &gt; <span className="text-emerald-300">Allow</span>. Deny rules are also enforced deterministically inside the engine plugin.
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <input
                    value={newPermTool}
                    onChange={(e) => setNewPermTool(e.target.value)}
                    placeholder="Tool (bash, edit, *)"
                    className="px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-[#242c3e] text-[12px] font-mono text-slate-200"
                  />
                  <input
                    value={newPermPattern}
                    onChange={(e) => setNewPermPattern(e.target.value)}
                    placeholder="Glob (npm test*, git diff*)"
                    className="px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-[#242c3e] text-[12px] font-mono text-slate-200"
                  />
                  <select
                    value={newPermAction}
                    onChange={(e) => setNewPermAction(e.target.value as PermissionAction)}
                    className="px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-[#242c3e] text-[12px] text-slate-200"
                  >
                    <option value="allow">Allow (auto-approve)</option>
                    <option value="ask">Ask (always prompt)</option>
                    <option value="deny">Deny (hard block)</option>
                  </select>
                </div>
                <div className="flex gap-2">
                  <input
                    value={newPermNote}
                    onChange={(e) => setNewPermNote(e.target.value)}
                    placeholder="Optional note"
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-[#242c3e] text-[12px] text-slate-200"
                  />
                  <button
                    type="button"
                    disabled={!newPermTool.trim() || !newPermPattern.trim()}
                    onClick={async () => {
                      const res = await getStudioApi(machine).addProjectPermission({
                        directory: projectPath,
                        permission: newPermTool.trim(),
                        pattern: newPermPattern.trim(),
                        action: newPermAction,
                        note: newPermNote.trim() || undefined,
                      });
                      setPermRules(res.rules);
                      onPermissionsChanged?.(res.rules);
                      setNewPermNote("");
                      setStatusMsg("Permission rule saved");
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#5b8cff] hover:bg-[#4a7bf0] text-white cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Rule
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                {permRules.length === 0 ? (
                  <div className="text-[12px] text-slate-500 text-center py-6">
                    No project permission rules yet. You can also click &quot;Always Allow Pattern&quot; directly on any permission banner.
                  </div>
                ) : (
                  permRules.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-[#131722] border border-[#202737]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded border ${
                            r.action === "allow"
                              ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                              : r.action === "deny"
                                ? "bg-rose-500/15 text-rose-300 border-rose-500/35"
                                : "bg-amber-500/15 text-amber-300 border-amber-500/35"
                          }`}
                        >
                          {r.action}
                        </span>
                        <span className="font-mono text-[11.5px] text-slate-200">
                          {r.permission}({r.pattern})
                        </span>
                        {r.note && <span className="text-[11px] text-slate-400 truncate">— {r.note}</span>}
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await getStudioApi(machine).deleteProjectPermission(projectPath, r.id);
                          setPermRules(res.rules);
                          onPermissionsChanged?.(res.rules);
                        }}
                        className="p-1 text-slate-400 hover:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
      )}

      {subTab === "rules" && (
        <div className="space-y-3">
          {!projectPath ? (
            <div className="text-[12px] text-slate-400">Select a project to manage path-scoped rules.</div>
          ) : (
            <>
              <div className="rounded-xl border border-[#222a3b] bg-[#131722] p-3.5 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#7aa2ff]" />
                  <div className="text-[12.5px] font-semibold text-slate-100">
                    Path-Scoped Rules &amp; Quick Learn (.opencode/rules/*.md)
                  </div>
                </div>
                <div className="text-[11px] text-slate-400">
                  Rules with path globs auto-inject ONLY when the agent reads/edits matching files — keeping context lean.
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={newRuleTitle}
                    onChange={(e) => setNewRuleTitle(e.target.value)}
                    placeholder="Rule title (e.g. Use Vitest not Jest)"
                    className="px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-[#242c3e] text-[12px] text-slate-200"
                  />
                  <input
                    value={newRulePaths}
                    onChange={(e) => setNewRulePaths(e.target.value)}
                    placeholder="Path globs (comma-sep, e.g. ui/**/*.tsx)"
                    className="px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-[#242c3e] text-[12px] font-mono text-slate-200"
                  />
                </div>
                <textarea
                  value={newRuleBody}
                  onChange={(e) => setNewRuleBody(e.target.value)}
                  rows={3}
                  placeholder="Write the rule or lesson learned..."
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-[#242c3e] text-[12px] text-slate-200 resize-none"
                />
                <button
                  type="button"
                  disabled={!newRuleTitle.trim() || !newRuleBody.trim()}
                  onClick={async () => {
                    const res = await getStudioApi(machine).saveProjectRule({
                      directory: projectPath,
                      title: newRuleTitle.trim(),
                      paths: newRulePaths
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean),
                      body: newRuleBody.trim(),
                    });
                    setRules(res.rules);
                    setNewRuleTitle("");
                    setNewRuleBody("");
                    setStatusMsg(`Saved rule ${res.rule.filename}`);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-medium bg-[#5b8cff] hover:bg-[#4a7bf0] text-white cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Save Project Rule
                </button>
              </div>

              <div className="space-y-2">
                {rules.map((r) => (
                  <div
                    key={r.filename}
                    className="p-3 rounded-xl bg-[#131722] border border-[#202737] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[12.5px] font-medium text-slate-100 truncate">{r.title}</span>
                        <span className="font-mono text-[10px] text-slate-500">{r.filename}</span>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await getStudioApi(machine).deleteProjectRule(projectPath, r.filename);
                          setRules(res.rules);
                        }}
                        className="p-1 text-slate-400 hover:text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    {r.paths.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {r.paths.map((p) => (
                          <span
                            key={p}
                            className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/25"
                          >
                            {p}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="text-[11.5px] text-slate-300 whitespace-pre-wrap">{r.body}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {subTab === "lsp" && (
        <div className="space-y-3">
          <div className="rounded-xl border border-[#222a3b] bg-[#131722] p-3.5 space-y-2.5">
            <div className="text-[12.5px] font-semibold text-slate-100">
              Language Server (LSP) Code Intelligence
            </div>
            <div className="text-[11px] text-slate-400">
              OpenCode activates installed LSP servers automatically when opening matching source files, giving instant type errors, definitions, and references.
            </div>
            <div className="space-y-1.5">
              {lspBinaries.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0d1018] border border-[#1d2433]"
                >
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-slate-200">{b.name}</div>
                    <div className="font-mono text-[10.5px] text-slate-500 truncate">
                      {b.resolvedPath || b.binary}
                    </div>
                  </div>
                  <span
                    className={`text-[10.5px] font-mono px-2 py-0.5 rounded-full border shrink-0 ${
                      b.installed
                        ? "bg-emerald-500/15 text-emerald-300 border-emerald-500/35"
                        : "bg-slate-500/10 text-slate-400 border-slate-500/25"
                    }`}
                  >
                    {b.installed ? "Installed" : "Not found"}
                  </span>
                </div>
              ))}
            </div>
            <div className="pt-1 text-[11px] text-slate-400">
              Active engine LSP instances right now:{" "}
              <span className="font-mono text-slate-200">{lspActive.length}</span>
            </div>
          </div>
        </div>
      )}

      {subTab === "bg" && (
        <div className="space-y-3">
          <div className="rounded-xl border border-[#222a3b] bg-[#131722] p-3 space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-[12px] font-semibold text-slate-100">Background Tasks</div>
              <button
                type="button"
                onClick={() => void loadAll()}
                className="p-1 text-slate-400 hover:text-white cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
              </button>
            </div>
            <div className="flex gap-1.5">
              <input
                value={bgCmd}
                onChange={(e) => setBgCmd(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && bgCmd.trim()) {
                    e.preventDefault();
                    void (async () => {
                      try {
                        await getStudioApi(machine).startBgTask({
                          command: bgCmd.trim(),
                          cwd: projectPath || undefined,
                        });
                        setBgCmd("");
                        await loadAll();
                      } catch (ex) {
                        setStatusMsg(ex instanceof Error ? ex.message : "Failed to start background task");
                      }
                    })();
                  }
                }}
                placeholder="Run in background (npm test, pytest)…"
                className="flex-1 min-w-0 px-2 py-1.5 rounded-lg bg-[#0b0e14] border border-[#242c3e] text-[11.5px] font-mono text-slate-200"
              />
              <button
                type="button"
                disabled={!bgCmd.trim()}
                onClick={async () => {
                  try {
                    await getStudioApi(machine).startBgTask({
                      command: bgCmd.trim(),
                      cwd: projectPath || undefined,
                    });
                    setBgCmd("");
                    await loadAll();
                  } catch (ex) {
                    setStatusMsg(ex instanceof Error ? ex.message : "Failed to start background task");
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium bg-[#5b8cff] hover:bg-[#4a7bf0] text-white cursor-pointer disabled:opacity-50 shrink-0"
              >
                <Play className="w-3 h-3" />
                Run
              </button>
            </div>

            <div className="space-y-1.5">
              {bgTasks.length === 0 ? (
                <div className="text-[11.5px] text-slate-500 text-center py-4">
                  No background tasks yet.
                </div>
              ) : (
                bgTasks.map((t) => (
                  <div
                    key={t.id}
                    className="p-2 rounded-lg bg-[#0d1018] border border-[#1d2433] space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        {t.status === "running" ? (
                          <Loader2 className="w-3.5 h-3.5 text-[#7aa2ff] animate-spin shrink-0" />
                        ) : t.status === "completed" ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                        )}
                        <span className="font-mono text-[11px] text-slate-100 truncate">
                          {t.label}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-slate-500 shrink-0">
                        {(t.durationMs / 1000).toFixed(1)}s
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={async () => {
                          const data = await getStudioApi(machine).getBgTaskLog(t.id);
                          setBgLog({ id: t.id, label: t.label, output: data.output });
                        }}
                        className="px-2 py-0.5 rounded bg-[#1d2638] hover:bg-[#26324a] text-[10.5px] text-slate-200 cursor-pointer"
                      >
                        Log
                      </button>
                      {onSendOutputToChat && (
                        <button
                          type="button"
                          onClick={async () => {
                            const data = await getStudioApi(machine).getBgTaskLog(t.id);
                            onSendOutputToChat(
                              `Background task \`${t.command}\` (status: ${t.status}, exit: ${t.exitCode ?? "running"}):\n\`\`\`\n${data.output.slice(-3000)}\n\`\`\``
                            );
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#5b8cff]/15 hover:bg-[#5b8cff]/25 text-[10.5px] text-[#9cb9ff] cursor-pointer"
                        >
                          <MessageSquarePlus className="w-3 h-3" />
                          To Chat
                        </button>
                      )}
                      {t.status === "running" ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await getStudioApi(machine).killBgTask(t.id);
                            await loadAll();
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/15 hover:bg-rose-500/25 text-[10.5px] text-rose-300 cursor-pointer"
                        >
                          <Square className="w-3 h-3" />
                          Stop
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={async () => {
                            await getStudioApi(machine).removeBgTask(t.id);
                            if (bgLog?.id === t.id) setBgLog(null);
                            await loadAll();
                          }}
                          className="p-1 text-slate-400 hover:text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            {bgLog && (
              <div className="rounded-lg border border-[#232b3e] bg-[#0a0d13] overflow-hidden">
                <div className="px-2 py-1 bg-[#141925] border-b border-[#1f2637] flex items-center justify-between text-[10.5px]">
                  <span className="font-mono text-slate-200 truncate">{bgLog.label}</span>
                  <button
                    type="button"
                    onClick={() => setBgLog(null)}
                    className="text-slate-400 hover:text-white cursor-pointer"
                  >
                    ×
                  </button>
                </div>
                <pre className="p-2 max-h-[150px] overflow-auto font-mono text-[10.5px] text-slate-300 whitespace-pre-wrap">
                  {bgLog.output || "(no output yet)"}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
