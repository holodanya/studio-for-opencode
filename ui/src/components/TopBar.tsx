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

export const TopBar: React.FC<TopBarProps> = ({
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
      className={`@container h-12 shrink-0 px-3 bg-[#101217] border-b border-[#1f2430] flex items-center justify-between gap-2 app-drag ${
        isMacDesktop && !sidebarOpen ? "pl-[78px]" : ""
      } ${isWinDesktop && !inspectorOpen ? "pr-[140px]" : ""}`}
    >
      {/* Left: Model + Agent + Classic Segmented Trust Pill */}
      <div className="flex items-center gap-1.5 min-w-0 flex-1 app-no-drag">
        {!sidebarOpen && (
          <button
            type="button"
            onClick={onOpenSidebar}
            title={`Expand sidebar (${formatShortcut("mod+B")})`}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer shrink-0"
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
        <div className={`relative hidden shrink-0 ${splitOpen ? "" : "@[440px]:block"}`}>
          <button
            type="button"
            onClick={() => {
              const next = !agentMenuOpen;
              closeAllMenus();
              setAgentMenuOpen(next);
            }}
            title="Orchestrator: pure parallel conductor (forces subagents) · Build: direct edits + subagents · Plan: read-only (Shift+Tab)"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border text-[11.5px] font-medium transition-colors cursor-pointer ${
              selectedAgent === "orchestrator"
                ? "bg-cyan-500/18 border-cyan-400/50 text-cyan-100"
                : selectedAgent === "plan"
                  ? "bg-indigo-500/20 border-indigo-400/50 text-indigo-100"
                  : "bg-[#141821] border-[#242a38] text-slate-200 hover:border-[#344058]"
            }`}
          >
            <Bot
              className={`w-3.5 h-3.5 shrink-0 ${
                selectedAgent === "orchestrator" ? "text-cyan-300" : "text-[#7aa2ff]"
              }`}
            />
            <span className="max-w-[96px] truncate">{activeAgentLabel}</span>
            <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
          </button>

          {agentMenuOpen && (
            <>
              <div className="fixed inset-0 z-[9990]" onClick={closeAllMenus} />
              <div className="absolute left-0 top-full mt-1.5 z-[9991] w-[265px] rounded-2xl border border-[#283147] bg-[#10141d] shadow-2xl shadow-black/80 p-1.5 space-y-0.5">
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
                      className={`w-full flex items-start justify-between gap-2 px-2.5 py-1.5 rounded-xl text-left transition-colors cursor-pointer ${
                        isSel
                          ? "bg-[#1c2539] text-white"
                          : "text-slate-300 hover:bg-white/[0.05] hover:text-white"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium">{label}</div>
                        <div className="text-[10.5px] text-slate-400">{sub}</div>
                      </div>
                      {isSel && <Check className="w-3.5 h-3.5 text-[#7aa2ff] mt-0.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        {/* Classic 3-state Segmented Trust Mode Pill on normal/wide TopBar */}
        <div
          className={`hidden items-center p-0.5 rounded-xl bg-[#0d1016] border border-[#232938] text-[11.5px] shrink-0 whitespace-nowrap`}
          title="Trust mode: Ask = manual confirmation · Auto-Review = AI subagent reviews edits & commands · Full Access = runs autonomously"
        >
          <button
            type="button"
            onClick={() => onChangeTrustMode("ask")}
            title="Ask: manually confirm every file edit & shell command"
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg font-medium whitespace-nowrap transition-colors cursor-pointer ${
              trustMode === "ask"
                ? "bg-slate-700/60 text-slate-100 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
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
                ? "bg-[#1c263b] text-[#9cb9ff] shadow-sm"
                : "text-slate-400 hover:text-slate-200"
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
                ? "bg-amber-500/20 text-amber-300 shadow-sm"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Zap className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden @[1120px]:inline">Full Access</span>
            <span className="@[1120px]:hidden">Full</span>
          </button>
        </div>

        {/* Sleek Custom Dark-Glass Trust Mode Popover on narrower viewports (< 820px) — zero native OS select */}
        <div className={`relative hidden shrink-0 ${splitOpen ? "" : "@[540px]:block"}`}>
          <button
            type="button"
            onClick={() => {
              const next = !trustMenuOpen;
              closeAllMenus();
              setTrustMenuOpen(next);
            }}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-xl border text-[11.5px] font-medium transition-colors cursor-pointer ${
              trustMode === "full-access"
                ? "bg-amber-500/15 border-amber-500/35 text-amber-200"
                : trustMode === "auto-review"
                  ? "bg-[#172033] border-[#31456d] text-[#9cb9ff]"
                  : "bg-[#141821] border-[#242a38] text-slate-200"
            }`}
          >
            {trustMode === "ask" ? (
              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            ) : trustMode === "auto-review" ? (
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Zap className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>
              {trustMode === "ask" ? "Ask" : trustMode === "auto-review" ? "Auto" : "Full"}
            </span>
            <ChevronDown className="w-3 h-3 opacity-70 shrink-0" />
          </button>

          {trustMenuOpen && (
            <>
              <div className="fixed inset-0 z-[9990]" onClick={closeAllMenus} />
              <div className="absolute left-0 top-full mt-1.5 z-[9991] w-[250px] rounded-2xl border border-[#283147] bg-[#10141d] shadow-2xl shadow-black/80 p-1.5 space-y-0.5">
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
                      className={`w-full flex items-start justify-between gap-2 px-2.5 py-1.5 rounded-xl text-left transition-colors cursor-pointer ${
                        isSel
                          ? "bg-[#1c2539] text-white"
                          : "text-slate-300 hover:bg-white/[0.05] hover:text-white"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium flex items-center gap-1.5">
                          {opt.id === "ask" ? (
                            <ShieldAlert className="w-3.5 h-3.5 text-slate-300" />
                          ) : opt.id === "auto-review" ? (
                            <ShieldCheck className="w-3.5 h-3.5 text-[#9cb9ff]" />
                          ) : (
                            <Zap className="w-3.5 h-3.5 text-amber-300" />
                          )}
                          <span>{opt.fullLabel}</span>
                        </div>
                        <div className="text-[10.5px] text-slate-400 mt-0.5">{opt.desc}</div>
                      </div>
                      {isSel && <Check className="w-3.5 h-3.5 text-[#7aa2ff] mt-0.5 shrink-0" />}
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
          <span className="hidden @[480px]:inline-flex items-center gap-1 ml-0.5 px-2 py-0.5 rounded-lg bg-violet-500/10 border border-violet-400/25 text-[11px] font-mono text-violet-200/90 shrink-0 whitespace-nowrap">
            Split View
          </span>
        )}
      </div>

      {/* Right: Context + Project + Single Actions Menu + 3 Layout Toggles */}
      <div className="flex items-center gap-1.5 shrink-0 app-no-drag">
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
            className="p-1.5 rounded-xl border bg-[#141821] border-[#242a38] text-slate-400 hover:text-white transition-colors cursor-pointer"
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
            className={`p-1.5 rounded-xl border transition-colors cursor-pointer ${
              menuOpen
                ? "bg-[#1a2236] border-[#3d5488] text-white"
                : "bg-[#141821] border-[#242a38] text-slate-400 hover:text-white"
            }`}
          >
            <MoreHorizontal className="w-4 h-4" />
          </button>

          {menuOpen && (
            <>
              <div className="fixed inset-0 z-[9990]" onClick={closeAllMenus} />
              <div className="fixed top-12 right-4 z-[9991] w-[264px] rounded-2xl border border-[#283147] bg-[#10141d] shadow-2xl shadow-black/80 p-1.5 space-y-0.5 text-[12px]">
                <div className="px-2.5 py-1 text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                  Harness &amp; Workflow
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSelectAgent(selectedAgent === "plan" ? "orchestrator" : "plan");
                    closeAllMenus();
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-white/[0.06] cursor-pointer text-left"
                >
                  <span className="inline-flex items-center gap-2">
                    <Shield className="w-3.5 h-3.5 text-indigo-300" />
                    {selectedAgent === "plan" ? "Switch to Orchestrator" : "Plan Mode (Read-Only)"}
                  </span>
                  <kbd className="text-[10px] font-mono text-slate-500">Shift+Tab</kbd>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleInspector("harness");
                    closeAllMenus();
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-white/[0.06] cursor-pointer text-left"
                >
                  <span className="inline-flex items-center gap-2">
                    <Webhook className="w-3.5 h-3.5 text-[#7aa2ff]" />
                    Hooks, Rules, LSP &amp; BG
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleInspector("files");
                    closeAllMenus();
                  }}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-white/[0.06] cursor-pointer text-left"
                >
                  <span className="inline-flex items-center gap-2">
                    <GitBranch className="w-3.5 h-3.5 text-emerald-300" />
                    Git Diff &amp; Worktrees
                  </span>
                </button>
                {hasMessages && onOpenRewind && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenRewind();
                      closeAllMenus();
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-white/[0.06] cursor-pointer text-left"
                  >
                    <span className="inline-flex items-center gap-2">
                      <History className="w-3.5 h-3.5 text-amber-300" />
                      Checkpoint Rewind
                    </span>
                    <kbd className="text-[10px] font-mono text-slate-500">Esc×2</kbd>
                  </button>
                )}

                <div className="my-1 border-t border-[#1e2535]" />
                <div className="px-2.5 py-1 text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                  Chat &amp; Actions
                </div>
                {onOpenCommandPalette && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenCommandPalette();
                      closeAllMenus();
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-white/[0.06] cursor-pointer text-left"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Command className="w-3.5 h-3.5 text-slate-400" />
                      Command Palette
                    </span>
                    <kbd className="text-[10px] font-mono text-slate-500">{formatShortcut("mod+K")}</kbd>
                  </button>
                )}
                {hasMessages && onToggleChatSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      onToggleChatSearch();
                      closeAllMenus();
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg hover:bg-white/[0.06] cursor-pointer text-left ${
                      chatSearchOpen ? "text-[#9cb9ff]" : "text-slate-200"
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Search className="w-3.5 h-3.5 text-slate-400" />
                      Find in Chat
                    </span>
                    <kbd className="text-[10px] font-mono text-slate-500">{formatShortcut("mod+F")}</kbd>
                  </button>
                )}
                {hasMessages && onExportMarkdown && (
                  <button
                    type="button"
                    onClick={() => {
                      onExportMarkdown();
                      closeAllMenus();
                    }}
                    className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-slate-200 hover:bg-white/[0.06] cursor-pointer text-left"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Download className="w-3.5 h-3.5 text-slate-400" />
                      Export Markdown (.md)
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
            className={`p-1.5 rounded-xl border transition-colors cursor-pointer ${
              terminalOpen
                ? "bg-[#1a2236] border-[#3d5488] text-[#9cb9ff]"
                : "bg-[#141821] border-[#242a38] text-slate-400 hover:text-white"
            }`}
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
          className={`p-1.5 rounded-xl border transition-colors cursor-pointer ${
            splitOpen
              ? "bg-violet-500/20 border-violet-400/40 text-violet-200"
              : "bg-[#141821] border-[#242a38] text-slate-400 hover:text-white"
          }`}
        >
          <Columns2 className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => onToggleInspector()}
          title={inspectorOpen ? "Close inspector" : "Open inspector (Diffs / Worktrees / Harness / Tools)"}
          className={`p-1.5 rounded-xl border transition-colors cursor-pointer ${
            inspectorOpen
              ? "bg-[#1a2132] border-[#313e59] text-[#8ab0ff]"
              : "bg-[#141821] border-[#242a38] text-slate-400 hover:text-white"
          }`}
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
};
