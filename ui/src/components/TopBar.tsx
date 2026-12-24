import React, { useState } from "react";
import {
  PanelLeftOpen,
  PanelRightOpen,
  PanelRightClose,
  Bot,
  ShieldAlert,
  ShieldCheck,
  Zap,
  Columns2,
  ArrowLeftRight,
  Search,
  Download,
  Command,
  Terminal,
  History,
  MoreHorizontal,
  Webhook,
  GitBranch,
  Shield,
  ChevronDown,
  Check,
} from "lucide-react";
import {
  AutoCompactSettings,
  ChatToolsPreferences,
  ChatToolsPreset,
  InspectorTab,
  MachineTarget,
  OcAgent,
  OcProviderCatalog,
  SelectedModel,
  ToolsCatalog,
  TrustMode,
} from "../lib/types";
import { ContextTokenBreakdown } from "../lib/contextMetrics";
import { formatShortcut } from "../lib/shortcuts";
import { ModelPicker } from "./ModelPicker";
import { ChatToolsPicker } from "./ChatToolsPicker";
import { ContextReasoningPill } from "./ContextReasoningPill";
import { TargetPicker, TargetPickerProps } from "./TargetPicker";

interface TopBarProps {
  sidebarOpen: boolean;
  onOpenSidebar: () => void;
  inspectorOpen: boolean;
  inspectorTab: InspectorTab;
  onToggleInspector: (tab?: InspectorTab) => void;
  splitOpen: boolean;
  onToggleSplit: () => void;
  onSwapSplit?: () => void;
  targetPicker: Omit<TargetPickerProps, "variant" | "compact">;
  catalog: OcProviderCatalog | null;
  selectedModel: SelectedModel | null;
  onSelectModel: (m: SelectedModel) => void;
  onSyncLocal: () => Promise<void>;
  onRefreshModels?: () => Promise<void> | void;
  agents: OcAgent[];
  selectedAgent: string;
  onSelectAgent: (name: string) => void;
  trustMode: TrustMode;
  onChangeTrustMode: (mode: TrustMode) => void;
  toolsPreferences?: ChatToolsPreferences;
  toolsCatalog?: ToolsCatalog;
  onToolsChange?: (value: {
    toolsPreset: ChatToolsPreset;
    disabledTools: string[];
  }) => void;
  reasoningEffort: string;
  onSelectEffort: (effort: string) => void;
  contextUsed: number;
  contextLimit: number;
  contextBreakdown?: ContextTokenBreakdown | null;
  isPostCompaction?: boolean;
  compactionFromTokens?: number;
  autoCompact: AutoCompactSettings;
  onChangeAutoCompact: (next: AutoCompactSettings) => void;
  onCompact: () => void;
  canCompact: boolean;
  isBusy: boolean;
  onOpenCommandPalette?: () => void;
  hasMessages?: boolean;
  chatSearchOpen?: boolean;
  onToggleChatSearch?: () => void;
  onExportMarkdown?: () => void;
  terminalOpen?: boolean;
  onToggleTerminal?: () => void;
  activeMachine?: MachineTarget;
  activeProjectPath?: string | null;
  onOpenWorktreeDir?: (worktreePath: string, label: string) => void;
  onSendBgOutputToChat?: (text: string) => void;
  onOpenRewind?: () => void;
}

const TRUST_OPTIONS: Array<{
  id: TrustMode;
  shortLabel: string;
  fullLabel: string;
  desc: string;
}> = [
  {
    id: "ask",
    shortLabel: "Ask",
    fullLabel: "Ask",
    desc: "Manually confirm file edits & shell commands",
  },
  {
    id: "auto-review",
    shortLabel: "Auto",
    fullLabel: "Auto-Review",
    desc: "AI subagent approves safe work & auto-cancels unsafe",
  },
  {
    id: "full-access",
    shortLabel: "Full",
    fullLabel: "Full Access",
    desc: "Runs autonomously without command prompts",
  },
];

export const TopBar: React.FC<TopBarProps> = React.memo(({
  sidebarOpen,
  onOpenSidebar,
  inspectorOpen,
  onToggleInspector,
  splitOpen,
  onToggleSplit,
  onSwapSplit,
  targetPicker,
  catalog,
  selectedModel,
  onSelectModel,
  onSyncLocal,
  onRefreshModels,
  agents,
  selectedAgent,
  onSelectAgent,
  trustMode,
  onChangeTrustMode,
  toolsPreferences,
  toolsCatalog,
  onToolsChange,
  reasoningEffort,
  onSelectEffort,
  contextUsed,
  contextLimit,
  contextBreakdown,
  isPostCompaction = false,
  compactionFromTokens = 0,
  autoCompact,
  onChangeAutoCompact,
  onCompact,
  canCompact,
  isBusy,
  onOpenCommandPalette,
  hasMessages = false,
  chatSearchOpen = false,
  onToggleChatSearch,
  onExportMarkdown,
  terminalOpen = false,
  onToggleTerminal,
  onOpenRewind,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);
  const [trustMenuOpen, setTrustMenuOpen] = useState(false);

  const visibleAgents = agents.filter((a) => !a.hidden && a.mode !== "subagent");
  const agentList =
    visibleAgents.length > 0
      ? [...visibleAgents].sort((a, b) => {
          const rank = (n: string) =>
            n === "orchestrator" ? 0 : n === "build" ? 1 : n === "plan" ? 2 : 3;
          return rank(a.name) - rank(b.name);
        })
      : [
          { name: "orchestrator", mode: "primary" },
          { name: "build", mode: "primary" },
          { name: "plan", mode: "primary" },
        ];
  const activeAgentLabel =
    selectedAgent === "orchestrator"
      ? "Orchestrator"
      : selectedAgent === "build"
        ? "Build"
        : selectedAgent.charAt(0).toUpperCase() + selectedAgent.slice(1);

  const isMacDesktop =
    typeof window !== "undefined" &&
    window.studioDesktop?.isDesktop &&
    window.studioDesktop.platform === "darwin";
  const isWinDesktop =
    typeof window !== "undefined" &&
    window.studioDesktop?.isDesktop &&
    window.studioDesktop.platform === "win32";

  const closeAllMenus = () => {
    setMenuOpen(false);
    setAgentMenuOpen(false);
    setTrustMenuOpen(false);
  };

  return (
    <header
      className={`@container h-11 shrink-0 px-2.5 bg-panel border-b border-line flex items-center justify-between gap-6 app-drag ${
        isMacDesktop && !sidebarOpen ? "pl-[86px]" : ""
      } ${isWinDesktop && !inspectorOpen ? "pr-[148px]" : ""}`}
    >
      {/* Left: Model + Agent + Classic Segmented Trust Pill */}
      <div className="flex items-center gap-1.5 min-w-0 flex-1">
        {!sidebarOpen && (
          <button
            type="button"
            onClick={onOpenSidebar}
            title={`Expand sidebar (${formatShortcut("mod+B")})`}
            className="tb-icon"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        )}

        {!splitOpen && (
          <ModelPicker
            catalog={catalog}
            selected={selectedModel}
            onSelect={onSelectModel}
            onOpenProviders={() => onToggleInspector("providers")}
            onSyncLocal={onSyncLocal}
            onRefreshModels={onRefreshModels}
          />
        )}

        {/* Custom Dark-Glass Agent Mode Selector (zero native OS select popups) */}
        <div className={`relative hidden shrink-0 ${splitOpen ? "" : "@[500px]:block"}`}>
          <button
            type="button"
            onClick={() => {
              const next = !agentMenuOpen;
              closeAllMenus();
              setAgentMenuOpen(next);
            }}
            title="Orchestrator: pure parallel conductor (forces subagents) · Build: direct edits + subagents · Plan: read-only (Shift+Tab)"
            className={`tb-btn ${agentMenuOpen ? "is-active" : ""}`}
          >
            <Bot className="w-3.5 h-3.5 shrink-0 text-ink-3" />
            <span className="hidden @[910px]:inline max-w-[96px] truncate text-ink">{activeAgentLabel}</span>
            <ChevronDown className="w-3 h-3 text-ink-4 shrink-0" />
          </button>

          {agentMenuOpen && (
            <>
              <div className="fixed inset-0 z-[9990] app-no-drag" onClick={closeAllMenus} />
              <div className="menu absolute left-0 top-full mt-1.5 z-[9991] w-[272px] space-y-px">
                {agentList.map((a) => {
                  const isSel = selectedAgent === a.name;
                  const label =
                    a.name === "orchestrator"
                      ? "Orchestrator"
                      : a.name === "build"
                        ? "Build"
                        : a.name.charAt(0).toUpperCase() + a.name.slice(1);
                  const sub =
                    a.name === "orchestrator"
                      ? "Pure conductor — delegates all edits & tests to parallel subagents"
                      : a.name === "build"
                        ? "Direct edits + parallel subagents (with auto-nudge)"
                        : a.name === "plan"
                          ? "Read-only planning (Shift+Tab)"
                          : "Primary agent";
                  return (
                    <button
                      key={a.name}
                      type="button"
                      onClick={() => {
                        onSelectAgent(a.name);
                        closeAllMenus();
                      }}
                      className={`menu-item !items-start ${isSel ? "is-selected" : ""}`}
                    >
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-ink">{label}</div>
                        <div className="text-meta leading-[15px] text-ink-3 mt-0.5">{sub}</div>
                      </div>
                      {isSel && <Check className="w-3.5 h-3.5 text-ink mt-0.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Classic 3-state Segmented Trust Mode Pill on normal/wide TopBar */}
        <div
          className={`hidden items-center p-0.5 rounded-xl bg-panel border border-line-medium text-[11.5px] shrink-0 whitespace-nowrap`}
          title="Trust mode: Ask = manual confirmation · Auto-Review = AI subagent reviews edits & commands · Full Access = runs autonomously"
        >
          <button
            type="button"
            onClick={() => onChangeTrustMode("ask")}
            title="Ask: manually confirm every file edit & shell command"
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg font-medium whitespace-nowrap transition-colors cursor-pointer ${
              trustMode === "ask"
                ? "bg-zinc-700/60 text-zinc-100 shadow-sm"
                : "text-ink-2 hover:text-zinc-200"
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            <span>Ask</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTrustMode("auto-review")}
            title="Auto-Review: AI subagent reviews commands — auto-approves safe work and auto-cancels unsafe ones with feedback"
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg font-medium whitespace-nowrap transition-colors cursor-pointer ${
              trustMode === "auto-review"
                ? "bg-active text-accent-pale shadow-sm"
                : "text-ink-2 hover:text-zinc-200"
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden @[1120px]:inline">Auto-Review</span>
            <span className="@[1120px]:hidden">Auto</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeTrustMode("full-access")}
            title="Full Access: auto-approves all edits & shell commands without review"
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg font-medium whitespace-nowrap transition-colors cursor-pointer ${
              trustMode === "full-access"
                ? "bg-white/[0.04] text-warn shadow-sm"
                : "text-ink-2 hover:text-zinc-200"
            }`}
          >
            <Zap className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden @[1120px]:inline">Full Access</span>
            <span className="@[1120px]:hidden">Full</span>
          </button>
        </div>

        {/* Sleek Custom Dark-Glass Trust Mode Popover on narrower viewports (< 820px) — zero native OS select */}
        <div className={`relative hidden shrink-0 ${splitOpen ? "" : "@[500px]:block"}`}>
          <button
            type="button"
            onClick={() => {
              const next = !trustMenuOpen;
              closeAllMenus();
              setTrustMenuOpen(next);
            }}
            title="Trust mode: who approves edits and shell commands"
            className={`tb-btn ${trustMenuOpen ? "is-active" : ""}`}
          >
            {trustMode === "ask" ? (
              <ShieldAlert className="w-3.5 h-3.5 shrink-0 text-ink-3" />
            ) : trustMode === "auto-review" ? (
              <ShieldCheck className="w-3.5 h-3.5 shrink-0 text-ink-3" />
            ) : (
              <Zap className="w-3.5 h-3.5 shrink-0 text-warn" />
            )}
            <span className="hidden @[740px]:inline text-ink">
              {trustMode === "ask" ? "Ask" : trustMode === "auto-review" ? "Auto" : "Full"}
            </span>
            <ChevronDown className="w-3 h-3 text-ink-4 shrink-0" />
          </button>

          {trustMenuOpen && (
            <>
              <div className="fixed inset-0 z-[9990] app-no-drag" onClick={closeAllMenus} />
              <div className="menu absolute left-0 top-full mt-1.5 z-[9991] w-[272px] space-y-px">
                {TRUST_OPTIONS.map((opt) => {
                  const isSel = trustMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        onChangeTrustMode(opt.id);
                        closeAllMenus();
                      }}
                      className={`menu-item !items-start ${isSel ? "is-selected" : ""}`}
                    >
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-ink flex items-center gap-1.5">
                          {opt.id === "ask" ? (
                            <ShieldAlert className="w-3.5 h-3.5 text-ink-3" />
                          ) : opt.id === "auto-review" ? (
                            <ShieldCheck className="w-3.5 h-3.5 text-ink-3" />
                          ) : (
                            <Zap className="w-3.5 h-3.5 text-warn" />
                          )}
                          <span>{opt.fullLabel}</span>
                        </div>
                        <div className="text-meta leading-[15px] text-ink-3 mt-0.5">{opt.desc}</div>
                      </div>
                      {isSel && <Check className="w-3.5 h-3.5 text-ink mt-0.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {!splitOpen && onToolsChange && (
          <div className="shrink-0">
            <ChatToolsPicker
              agent={selectedAgent}
              preset={toolsPreferences?.toolsPreset ?? "all"}
              disabledTools={toolsPreferences?.disabledTools ?? []}
              catalog={toolsCatalog}
              onChange={onToolsChange}
            />
          </div>
        )}

        {splitOpen && (
          <span className="hidden @[480px]:inline-flex items-center ml-1 text-[12px] text-ink-3 shrink-0 whitespace-nowrap">
            Split view
          </span>
        )}
      </div>

      {/* Right: Context + Project + Single Actions Menu + 3 Layout Toggles */}
      <div className="flex items-center gap-1 shrink-0">
        {!splitOpen && (
          <>
            <ContextReasoningPill
              catalog={catalog}
              selectedModel={selectedModel}
              reasoningEffort={reasoningEffort}
              onSelectEffort={onSelectEffort}
              contextUsed={contextUsed}
              contextLimit={contextLimit}
              contextBreakdown={contextBreakdown}
              isPostCompaction={isPostCompaction}
              compactionFromTokens={compactionFromTokens}
              autoCompact={autoCompact}
              onChangeAutoCompact={onChangeAutoCompact}
              onCompact={onCompact}
              canCompact={canCompact}
              isBusy={isBusy}
            />

            <TargetPicker {...targetPicker} variant="pill" />
          </>
        )}

        {splitOpen && onSwapSplit && (
          <button
            type="button"
            onClick={onSwapSplit}
            title="Swap left and right chats"
            className="tb-icon"
          >
            <ArrowLeftRight className="w-4 h-4" />
          </button>
        )}

        {/* Unified Actions & Harness Menu */}
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              const next = !menuOpen;
              closeAllMenus();
              setMenuOpen(next);
            }}
            title="Harness tools, Rewind, Worktrees, Search & Export"
            className={`tb-icon ${menuOpen ? "is-active" : ""}`}
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          {menuOpen && (
            <>
              <div className="fixed inset-0 z-[9990] app-no-drag" onClick={closeAllMenus} />
              <div className="menu fixed top-11 right-3 z-[9991] w-[264px] space-y-px text-[12px]">
                <div className="menu-label">
                  Workflow
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSelectAgent(selectedAgent === "plan" ? "orchestrator" : "plan");
                    closeAllMenus();
                  }}
                  className="menu-item"
                >
                  <span className="inline-flex items-center gap-2">
                    <Shield className="w-3.5 h-3.5 text-ink-3" />
                    {selectedAgent === "plan" ? "Switch to Orchestrator" : "Plan mode (read-only)"}
                  </span>
                  <kbd className="text-meta font-mono text-ink-4">Shift+Tab</kbd>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleInspector("harness");
                    closeAllMenus();
                  }}
                  className="menu-item"
                >
                  <span className="inline-flex items-center gap-2">
                    <Webhook className="w-3.5 h-3.5 text-ink-3" />
                    Hooks, rules, LSP and background tasks
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleInspector("files");
                    closeAllMenus();
                  }}
                  className="menu-item"
                >
                  <span className="inline-flex items-center gap-2">
                    <GitBranch className="w-3.5 h-3.5 text-ink-3" />
                    Git diff and worktrees
                  </span>
                </button>
                {hasMessages && onOpenRewind && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenRewind();
                      closeAllMenus();
                    }}
                    className="menu-item"
                  >
                    <span className="inline-flex items-center gap-2">
                      <History className="w-3.5 h-3.5 text-ink-3" />
                      Rewind to checkpoint
                    </span>
                    <kbd className="text-meta font-mono text-ink-4">Esc×2</kbd>
                  </button>
                )}

                <div className="menu-sep" />
                <div className="menu-label">
                  Chat
                </div>
                {onOpenCommandPalette && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenCommandPalette();
                      closeAllMenus();
                    }}
                    className="menu-item"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Command className="w-3.5 h-3.5 text-ink-3" />
                      Command palette
                    </span>
                    <kbd className="text-meta font-mono text-ink-4">{formatShortcut("mod+K")}</kbd>
                  </button>
                )}
                {hasMessages && onToggleChatSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      onToggleChatSearch();
                      closeAllMenus();
                    }}
                    className={`menu-item ${chatSearchOpen ? "is-selected" : ""}`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Search className="w-3.5 h-3.5 text-ink-3" />
                      Find in chat
                    </span>
                    <kbd className="text-meta font-mono text-ink-4">{formatShortcut("mod+F")}</kbd>
                  </button>
                )}
                {hasMessages && onExportMarkdown && (
                  <button
                    type="button"
                    onClick={() => {
                      onExportMarkdown();
                      closeAllMenus();
                    }}
                    className="menu-item"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Download className="w-3.5 h-3.5 text-ink-3" />
                      Export as Markdown
                    </span>
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {onToggleTerminal && (
          <button
            type="button"
            onClick={onToggleTerminal}
            title={
              terminalOpen
                ? `Hide terminal (${formatShortcut("mod+`")})`
                : `Open integrated terminal (${formatShortcut("mod+`")})`
            }
            className={`tb-icon ${terminalOpen ? "is-active" : ""}`}
          >
            <Terminal className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          onClick={onToggleSplit}
          title={
            splitOpen
              ? `Close split view (${formatShortcut("mod+\\")})`
              : `Split view — 2 parallel chats (${formatShortcut("mod+\\")})`
          }
          className={`tb-icon ${splitOpen ? "is-active" : ""}`}
        >
          <Columns2 className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => onToggleInspector()}
          title={inspectorOpen ? "Close inspector" : "Open inspector (Diffs / Worktrees / Harness / Tools)"}
          className={`tb-icon ${inspectorOpen ? "is-active" : ""}`}
        >
          {inspectorOpen ? (
            <PanelRightClose className="w-4 h-4" />
          ) : (
            <PanelRightOpen className="w-4 h-4" />
          )}
        </button>
      </div>
    </header>
  );
});

TopBar.displayName = "TopBar";
