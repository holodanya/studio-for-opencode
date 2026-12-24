import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  X,
  Sliders,
  Plug,
  Activity,
  Monitor,
  Palette,
  Copy,
  Check,
  RefreshCw,
  Bot,
  Layers,
  Webhook,
} from "lucide-react";
import {
  AutoReviewLogEntry,
  AutoReviewRejectMode,
  MachineTarget,
  OcMcpStatus,
  OcProviderCatalog,
  PeerStatus,
  ProjectPermissionRule,
  ProviderAuthMethod,
  SelectedModel,
  SkillEntry,
  StudioHealth,
  TelemetrySnapshot,
} from "../lib/types";
import { AppearanceSettings } from "../lib/appearance";
import { AppearancePanel } from "./AppearancePanel";
import { ProvidersPanel } from "./ProvidersPanel";
import { McpSkillsPanel } from "./McpSkillsPanel";
import { TelemetryPanel } from "./TelemetryPanel";
import { AutoReviewPanel } from "./AutoReviewPanel";
import { SubagentsPanel } from "./SubagentsPanel";
import { HarnessPanel } from "./HarnessPanel";
import { getStudioApi } from "../lib/api";

export type SettingsTab =
  | "appearance"
  | "providers"
  | "subagents"
  | "harness"
  | "autoreview"
  | "mcp"
  | "telemetry"
  | "connection";

interface SettingsModalProps {
  open: boolean;
  initialTab: SettingsTab;
  appearance: AppearanceSettings;
  onChangeAppearance: (next: AppearanceSettings) => void;
  machine: MachineTarget;
  activeMachineLabel: string;
  peerStatus: PeerStatus | null;
  onRefreshPeer: () => void;
  onClose: () => void;
  health: StudioHealth | null;
  catalog: OcProviderCatalog | null;
  authMethods: Record<string, ProviderAuthMethod[]>;
  onRefreshProviders: () => Promise<void>;
  mcpMap: Record<string, OcMcpStatus>;
  skills: SkillEntry[];
  onToggleMcp: (name: string, connect: boolean) => Promise<void>;
  onRefreshMcpSkills: () => void;
  onInsertSkill: (name: string) => void;
  telemetry: TelemetrySnapshot | null;
  telemetryLoading: boolean;
  onRefreshTelemetry: () => void;
  autoReviewModel: SelectedModel | null;
  onChangeAutoReviewModel: (model: SelectedModel | null) => Promise<void>;
  autoReviewRejectMode?: AutoReviewRejectMode;
  onChangeAutoReviewRejectMode?: (mode: AutoReviewRejectMode) => Promise<void>;
  autoReviewLog: AutoReviewLogEntry[];
  onRefreshAutoReviewLog: () => Promise<void>;
  onClearAutoReviewLog: () => Promise<void>;
  onReloadAgents?: () => Promise<void>;
  activeProjectPath?: string | null;
  onPermissionsChanged?: (rules: ProjectPermissionRule[]) => void;
}

const NAV_ITEMS: Array<{ id: SettingsTab; label: string; icon: React.ReactNode }> = [
  { id: "appearance", label: "Appearance & Themes", icon: <Palette className="w-4 h-4" /> },
  { id: "providers", label: "Providers & Models", icon: <Sliders className="w-4 h-4" /> },
  { id: "subagents", label: "Orchestrator & Agents", icon: <Layers className="w-4 h-4" /> },
  { id: "harness", label: "Harness, Hooks & Rules", icon: <Webhook className="w-4 h-4" /> },
  { id: "autoreview", label: "Auto-Review Subagent", icon: <Bot className="w-4 h-4" /> },
  { id: "mcp", label: "MCP & Skills", icon: <Plug className="w-4 h-4" /> },
  { id: "telemetry", label: "GPU & Telemetry", icon: <Activity className="w-4 h-4" /> },
  { id: "connection", label: "Machines & Server", icon: <Monitor className="w-4 h-4" /> },
];

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  initialTab,
  appearance,
  onChangeAppearance,
  machine,
  activeMachineLabel,
  peerStatus,
  onRefreshPeer,
  onClose,
  health,
  catalog,
  authMethods,
  onRefreshProviders,
  mcpMap,
  skills,
  onToggleMcp,
  onRefreshMcpSkills,
  onInsertSkill,
  telemetry,
  telemetryLoading,
  onRefreshTelemetry,
  autoReviewModel,
  onChangeAutoReviewModel,
  autoReviewRejectMode,
  onChangeAutoReviewRejectMode,
  autoReviewLog,
  onRefreshAutoReviewLog,
  onClearAutoReviewLog,
  onReloadAgents,
  activeProjectPath = null,
  onPermissionsChanged,
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [copied, setCopied] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [hostInput, setHostInput] = useState(
    () => window.studioDesktop?.hostUrl || "http://127.0.0.1:4097"
  );

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return createPortal(
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[9999] bg-black/70 flex items-center justify-center p-4 app-no-drag"
    >
      <div className={`${tab === "subagents" ? "w-[940px]" : "w-[820px]"} max-w-[96vw] h-[640px] max-h-[88vh] rounded-2xl border border-line-strong bg-panel shadow-2xl flex overflow-hidden`}>
        {/* Left settings nav */}
        <div className="w-[215px] shrink-0 bg-panel border-r border-line p-3 flex flex-col">
          <div className="px-2.5 py-2 text-[13px] font-semibold text-zinc-100">
            Settings
          </div>
          <nav className="mt-1 space-y-1 flex-1">
            {NAV_ITEMS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[12.5px] font-medium transition-colors cursor-pointer ${
                    active
                      ? "bg-elevated text-white border border-line-strong"
                      : "text-ink-2 hover:text-zinc-200 hover:bg-white/[0.04] border border-transparent"
                  }`}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
          <div className="px-2.5 pt-2 border-t border-line text-meta font-mono text-ink-3">
            OpenCode v{health?.engine.version || "1.19.6"} · Studio v{health?.studioVersion || "0.1.0-beta.3"}
          </div>
        </div>

        {/* Right content area */}
        <div className="flex-1 min-w-0 flex flex-col">
          <div className="h-12 px-4 border-b border-line flex items-center justify-between shrink-0">
            <span className="text-[13.5px] font-semibold text-zinc-100">
              {NAV_ITEMS.find((i) => i.id === tab)?.label}
            </span>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-ink-2 hover:text-white hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-hidden">
            {tab === "appearance" && (
              <AppearancePanel settings={appearance} onChange={onChangeAppearance} />
            )}
            {tab === "providers" && (
              <ProvidersPanel
                machine={machine}
                catalog={catalog}
                authMethods={authMethods}
                onRefresh={onRefreshProviders}
              />
            )}
            {tab === "subagents" && (
              <div className="h-full overflow-y-auto p-4">
                <SubagentsPanel
                  catalog={catalog}
                  key={machine}
                  machine={machine}
                  machineLabel={activeMachineLabel}
                  onRefreshProviders={onRefreshProviders}
                  onReloadAgents={onReloadAgents}
                />
              </div>
            )}
            {tab === "harness" && (
              <div className="h-full overflow-y-auto p-4">
                <HarnessPanel
                  machine={machine}
                  projectPath={activeProjectPath}
                  onPermissionsChanged={onPermissionsChanged}
                />
              </div>
            )}
            {tab === "autoreview" && (
              <AutoReviewPanel
                machine={machine}
                catalog={catalog}
                reviewerModel={autoReviewModel}
                onChangeReviewerModel={onChangeAutoReviewModel}
                rejectMode={autoReviewRejectMode}
                onChangeRejectMode={onChangeAutoReviewRejectMode}
                logEntries={autoReviewLog}
                onRefreshLog={onRefreshAutoReviewLog}
                onClearLog={onClearAutoReviewLog}
              />
            )}
            {tab === "mcp" && (
              <McpSkillsPanel
                mcpMap={mcpMap}
                skills={skills}
                onToggleMcp={onToggleMcp}
                onRefresh={onRefreshMcpSkills}
                onInsertSkill={(name) => {
                  onInsertSkill(name);
                  onClose();
                }}
              />
            )}
            {tab === "telemetry" && (
              <TelemetryPanel
                telemetry={telemetry}
                loading={telemetryLoading}
                onRefresh={onRefreshTelemetry}
              />
            )}
            {tab === "connection" && (
              <div className="h-full overflow-y-auto p-4 space-y-4">
                <div className="p-4 rounded-xl bg-surface border border-line-medium space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-ok" />
                      <span className="text-[13.5px] font-semibold text-white">
                        {activeMachineLabel} ({machine === "peer" ? "Remote Peer" : "Local Host"})
                      </span>
                    </div>
                    <span className="font-mono text-meta px-2 py-0.5 rounded bg-white/[0.04] text-ok">
                      Connected
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-[12px] font-mono">
                    <div className="p-2.5 rounded-lg bg-canvas border border-line">
                      <div className="text-meta text-ink-3">Engine</div>
                      <div className="text-zinc-200 mt-0.5">
                        opencode v{health?.engine.version || "1.19.6"} (PID {health?.engine.pid ?? "—"})
                      </div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-canvas border border-line">
                      <div className="text-meta text-ink-3">Projects Root</div>
                      <div className="text-zinc-200 mt-0.5 truncate">
                        {health?.projectsRoot || "~/Projects"}
                      </div>
                    </div>
                  </div>

                  {health?.tailscaleUrl && (
                    <div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-canvas border border-line">
                      <div>
                        <div className="text-meta text-ink-3">Tailscale Remote URL</div>
                        <div className="font-mono text-[12px] text-zinc-200">
                          {health.tailscaleUrl}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(health.tailscaleUrl!).then(() => {
                            setCopied(true);
                            setTimeout(() => setCopied(false), 1500);
                          });
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-elevated hover:bg-active text-[11.5px] text-zinc-200 cursor-pointer"
                      >
                        {copied ? <Check className="w-3.5 h-3.5 text-ok" /> : <Copy className="w-3.5 h-3.5" />}
                        {copied ? "Copied" : "Copy"}
                      </button>
                    </div>
                  )}

                  <div className="pt-1 flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={restarting}
                      onClick={async () => {
                        setRestarting(true);
                        try {
                          await getStudioApi(machine).restartEngine();
                          await onRefreshProviders();
                        } finally {
                          setRestarting(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-elevated hover:bg-active border border-line-strong text-[12px] text-zinc-200 cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${restarting ? "animate-spin" : ""}`} />
                      Restart Engine
                    </button>
                    {peerStatus && (
                      <button
                        type="button"
                        onClick={onRefreshPeer}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface hover:bg-elevated border border-line-medium text-[12px] text-zinc-300 cursor-pointer"
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${
                            peerStatus.online ? "bg-ok" : "bg-warn"
                          }`}
                        />
                        Peer: {peerStatus.name} ({peerStatus.online ? "Online" : "Offline"}) · Refresh
                      </button>
                    )}
                  </div>
                </div>

                {window.studioDesktop?.isDesktop && (
                  <div className="p-4 rounded-xl bg-surface border border-line-medium space-y-2.5">
                    <div className="text-[12.5px] font-semibold text-zinc-100">
                      Desktop App Server Endpoint
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={hostInput}
                        onChange={(e) => setHostInput(e.target.value)}
                        className="flex-1 px-3 py-1.5 rounded-lg bg-canvas border border-line-medium font-mono text-[12px] text-zinc-100 focus:outline-none focus:border-accent"
                      />
                      <button
                        type="button"
                        onClick={() => void window.studioDesktop?.setHostUrl(hostInput)}
                        className="px-3.5 py-1.5 rounded-lg bg-accent hover:bg-accent-hover text-accent-fg text-[12px] font-medium cursor-pointer"
                      >
                        Switch Host
                      </button>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setHostInput("http://127.0.0.1:4097")}
                        className="text-meta font-mono text-ink-2 hover:text-white cursor-pointer"
                      >
                        Preset: Localhost (:4097)
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
