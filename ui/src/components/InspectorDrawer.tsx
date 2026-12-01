import React from "react";
import { FolderTree, Coins, Activity, Plug, Sliders, Brain, Bot, Webhook } from "lucide-react";
import {
  AutoReviewLogEntry,
  AutoReviewRejectMode,
  FileTreeNode,
  GitDiffSummary,
  InspectorTab,
  MachineTarget,
  OcMcpStatus,
  OcProviderCatalog,
  ProjectPermissionRule,
  ProviderAuthMethod,
  QuotasSnapshot,
  SelectedModel,
  SkillEntry,
  TelemetrySnapshot,
} from "../lib/types";
import { FilesDiffPanel } from "./FilesDiffPanel";
import { QuotasPanel } from "./QuotasPanel";
import { TelemetryPanel } from "./TelemetryPanel";
import { McpSkillsPanel } from "./McpSkillsPanel";
import { ProvidersPanel } from "./ProvidersPanel";
import { MemoryPanel } from "./MemoryPanel";
import { AutoReviewPanel } from "./AutoReviewPanel";
import { HarnessPanel } from "./HarnessPanel";

interface InspectorDrawerProps {
  machine: MachineTarget;
  activeTab: InspectorTab;
  onSelectTab: (tab: InspectorTab) => void;
  projectPath: string | null;
  fileTree: FileTreeNode[];
  gitDiff: GitDiffSummary | null;
  filesLoading: boolean;
  onRefreshFiles: () => void;
  onInsertMention: (text: string) => void;
  localQuotas: QuotasSnapshot | null;
  peerQuotas: QuotasSnapshot | null;
  quotasLoading: boolean;
  onRefreshQuotas: () => void;
  telemetry: TelemetrySnapshot | null;
  telemetryLoading: boolean;
  onRefreshTelemetry: () => void;
  mcpMap: Record<string, OcMcpStatus>;
  skills: SkillEntry[];
  onToggleMcp: (name: string, connect: boolean) => Promise<void>;
  onRefreshMcpSkills: () => void;
  catalog: OcProviderCatalog | null;
  authMethods: Record<string, ProviderAuthMethod[]>;
  onRefreshProviders: () => Promise<void>;
  autoReviewModel: SelectedModel | null;
  onChangeAutoReviewModel: (model: SelectedModel | null) => Promise<void>;
  autoReviewRejectMode?: AutoReviewRejectMode;
  onChangeAutoReviewRejectMode?: (mode: AutoReviewRejectMode) => Promise<void>;
  autoReviewLog: AutoReviewLogEntry[];
  onRefreshAutoReviewLog: () => Promise<void>;
  onClearAutoReviewLog: () => Promise<void>;
  onOpenWorktreeDir?: (worktreePath: string, label: string) => void;
  onPermissionsChanged?: (rules: ProjectPermissionRule[]) => void;
}

const TABS: Array<{
  id: InspectorTab;
  label: string;
  icon: React.ReactNode;
  matches: (tab: InspectorTab) => boolean;
}> = [
  {
    id: "files",
    label: "Diffs",
    icon: <FolderTree className="w-3 h-3 shrink-0" />,
    matches: (t) => t === "files",
  },
  {
    id: "memory",
    label: "Memory",
    icon: <Brain className="w-3 h-3 shrink-0" />,
    matches: (t) => t === "memory",
  },
  {
    id: "review",
    label: "Review",
    icon: <Bot className="w-3 h-3 shrink-0" />,
    matches: (t) => t === "review",
  },
  {
    id: "quotas",
    label: "Quotas",
    icon: <Coins className="w-3 h-3 shrink-0" />,
    matches: (t) => t === "quotas",
  },
  {
    id: "harness",
    label: "Tools",
    icon: <Plug className="w-3 h-3 shrink-0" />,
    matches: (t) => t === "harness" || t === "mcp" || t === "providers" || t === "telemetry",
  },
];

export const InspectorDrawer: React.FC<InspectorDrawerProps> = ({
  machine,
  activeTab,
  onSelectTab,
  projectPath,
  fileTree,
  gitDiff,
  filesLoading,
  onRefreshFiles,
  onInsertMention,
  localQuotas,
  peerQuotas,
  quotasLoading,
  onRefreshQuotas,
  telemetry,
  telemetryLoading,
  onRefreshTelemetry,
  mcpMap,
  skills,
  onToggleMcp,
  onRefreshMcpSkills,
  catalog,
  authMethods,
  onRefreshProviders,
  autoReviewModel,
  onChangeAutoReviewModel,
  autoReviewRejectMode,
  onChangeAutoReviewRejectMode,
  autoReviewLog,
  onRefreshAutoReviewLog,
  onClearAutoReviewLog,
  onOpenWorktreeDir,
  onPermissionsChanged,
}) => {
  const isWinDesktop =
    typeof window !== "undefined" &&
    window.studioDesktop?.isDesktop &&
    window.studioDesktop.platform === "win32";

  const isToolsTab =
    activeTab === "harness" ||
    activeTab === "mcp" ||
    activeTab === "providers" ||
    activeTab === "telemetry";

  return (
    <aside className="@container w-[312px] xl:w-[344px] max-w-[38vw] min-w-[252px] shrink-0 h-full bg-[#101217] border-l border-[#1f2430] flex flex-col overflow-hidden">
      {isWinDesktop && (
        <div className="h-8 shrink-0 bg-[#101217] border-b border-[#1a1f29] app-drag flex items-center px-3 text-[10.5px] font-mono text-slate-500">
          Inspector
        </div>
      )}
      <div className="h-12 px-1.5 border-b border-[#1c212c] grid grid-cols-5 items-center gap-1 app-drag shrink-0">
        {TABS.map((t) => {
          const active = t.matches(activeTab);
          return (
            <button
              key={t.id}
              type="button"
              title={t.label}
              onClick={() => onSelectTab(t.id)}
              className={`app-no-drag min-w-0 inline-flex flex-col @[400px]:flex-row items-center justify-center gap-0.5 @[400px]:gap-1 py-1 @[400px]:py-1.5 px-1 rounded-lg font-medium whitespace-nowrap overflow-hidden transition-colors cursor-pointer ${
                active
                  ? "bg-[#192132] text-white border border-[#2c3852]"
                  : "text-slate-400 hover:text-slate-200 hover:bg-white/[0.04] border border-transparent"
              }`}
            >
              {t.icon}
              <span className="text-[9.5px] @[400px]:text-[11px] leading-tight truncate max-w-full">
                {t.label}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
        {activeTab === "files" && (
          <FilesDiffPanel
            machine={machine}
            projectPath={projectPath}
            tree={fileTree}
            diff={gitDiff}
            loading={filesLoading}
            onRefresh={onRefreshFiles}
            onInsertMention={(rel) => onInsertMention(`@${rel} `)}
            onInsertComment={(comment) => onInsertMention(comment)}
            onOpenWorktreeDir={onOpenWorktreeDir}
          />
        )}
        {activeTab === "memory" && (
          <MemoryPanel
            machine={machine}
            onInsertMemory={(text) => onInsertMention(text)}
          />
        )}
        {activeTab === "review" && (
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
        {activeTab === "quotas" && (
          <QuotasPanel
            localQuotas={localQuotas}
            peerQuotas={peerQuotas}
            loading={quotasLoading}
            onRefresh={onRefreshQuotas}
            onOpenProviders={() => onSelectTab("providers")}
          />
        )}
        {isToolsTab && (
          <div className="flex-1 min-h-0 flex flex-col">
            <div className="px-2 pt-2 pb-1.5 border-b border-[#191e28] bg-[#0e1118]/70">
              <div className="grid grid-cols-4 p-0.5 rounded-xl bg-[#0b0d13] border border-[#1e2534] text-[10px]">
                <button
                  type="button"
                  onClick={() => onSelectTab("harness")}
                  className={`inline-flex items-center justify-center gap-1 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                    activeTab === "harness"
                      ? "bg-[#1a2234] text-white shadow-sm"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Webhook className="w-3 h-3 shrink-0" />
                  <span>Harness</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTab("mcp")}
                  className={`inline-flex items-center justify-center gap-1 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                    activeTab === "mcp"
                      ? "bg-[#1a2234] text-white shadow-sm"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Plug className="w-3 h-3 shrink-0" />
                  <span>MCP</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTab("telemetry")}
                  className={`inline-flex items-center justify-center gap-1 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                    activeTab === "telemetry"
                      ? "bg-[#1a2234] text-white shadow-sm"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Activity className="w-3 h-3 shrink-0" />
                  <span>System</span>
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTab("providers")}
                  className={`inline-flex items-center justify-center gap-1 py-1 rounded-lg font-medium transition-colors cursor-pointer ${
                    activeTab === "providers"
                      ? "bg-[#1a2234] text-white shadow-sm"
                      : "text-slate-400 hover:text-slate-200"
                  }`}
                >
                  <Sliders className="w-3 h-3 shrink-0" />
                  <span>Models</span>
                </button>
              </div>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">
              {activeTab === "harness" ? (
                <HarnessPanel
                  machine={machine}
                  projectPath={projectPath}
                  compact
                  onPermissionsChanged={onPermissionsChanged}
                  onSendOutputToChat={(txt) => onInsertMention(txt)}
                />
              ) : activeTab === "mcp" ? (
                <McpSkillsPanel
                  mcpMap={mcpMap}
                  skills={skills}
                  onToggleMcp={onToggleMcp}
                  onRefresh={onRefreshMcpSkills}
                  onInsertSkill={(name) => onInsertMention(`Use skill @${name} `)}
                />
              ) : activeTab === "telemetry" ? (
                <TelemetryPanel
                  telemetry={telemetry}
                  loading={telemetryLoading}
                  onRefresh={onRefreshTelemetry}
                />
              ) : (
                <ProvidersPanel
                  machine={machine}
                  catalog={catalog}
                  authMethods={authMethods}
                  onRefresh={onRefreshProviders}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
