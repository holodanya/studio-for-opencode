import React, { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Bot, Check, ChevronDown, ShieldAlert, ShieldCheck, Zap } from "lucide-react";
import type {
  ChatToolsPreferences,
  ChatToolsPreset,
  OcAgent,
  ToolsCatalog,
  TrustMode,
} from "../lib/types";
import { ChatToolsPicker } from "./ChatToolsPicker";

/**
 * Compact per-chat Agent (Orchestrator/Build/Plan) + Trust (Ask/Auto/Full) selectors.
 * Used in each split-view pane header so every chat keeps its own mode & access level.
 *
 * Menus are rendered through a portal with fixed positioning: pane headers are
 * `overflow-hidden`, so an absolutely positioned dropdown would be clipped invisible.
 */

function PortalMenu({
  anchor,
  width,
  onClose,
  children,
}: {
  anchor: DOMRect;
  width: number;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const left = Math.min(window.innerWidth - width - 12, Math.max(12, anchor.left));
  return createPortal(
    <>
      <div className="fixed inset-0 z-[9998] app-no-drag" onMouseDown={onClose} />
      <div
        style={{ top: anchor.bottom + 6, left, width }}
        className="fixed z-[9999] rounded-xl border border-[#283147] bg-[#10141d] shadow-2xl shadow-black/80 p-1 app-no-drag"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </>,
    document.body
  );
}

const TRUST_OPTIONS: Array<{ id: TrustMode; label: string; desc: string }> = [
  { id: "ask", label: "Ask", desc: "Manually confirm file edits & shell commands" },
  { id: "auto-review", label: "Auto-Review", desc: "AI subagent approves safe work & cancels unsafe" },
  { id: "full-access", label: "Full Access", desc: "This chat runs without prompts (other chats unaffected)" },
];

function agentLabel(name: string): string {
  if (name === "orchestrator") return "Orchestrator";
  if (name === "build") return "Build";
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function agentShort(name: string): string {
  if (name === "orchestrator") return "Orch";
  return agentLabel(name);
}

function TrustIcon({ mode, className }: { mode: TrustMode; className?: string }) {
  if (mode === "ask") return <ShieldAlert className={className} />;
  if (mode === "auto-review") return <ShieldCheck className={className} />;
  return <Zap className={className} />;
}

export interface ChatModeControlsProps {
  agents: OcAgent[];
  agent: string;
  onSelectAgent: (name: string) => void;
  trustMode: TrustMode;
  onChangeTrustMode: (mode: TrustMode) => void;
  toolsPreferences?: ChatToolsPreferences;
  toolsCatalog?: ToolsCatalog;
  onToolsChange?: (value: {
    toolsPreset: ChatToolsPreset;
    disabledTools: string[];
  }) => void;
}

export const ChatModeControls: React.FC<ChatModeControlsProps> = ({
  agents,
  agent,
  onSelectAgent,
  trustMode,
  onChangeTrustMode,
  toolsPreferences,
  toolsCatalog,
  onToolsChange,
}) => {
  const [open, setOpen] = useState<null | "agent" | "trust">(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const agentBtnRef = useRef<HTMLButtonElement>(null);
  const trustBtnRef = useRef<HTMLButtonElement>(null);
  const toggle = (which: "agent" | "trust") => {
    if (open === which) {
      setOpen(null);
      return;
    }
    const btn = which === "agent" ? agentBtnRef.current : trustBtnRef.current;
    setAnchor(btn ? btn.getBoundingClientRect() : null);
    setOpen(which);
  };

  const visible = agents.filter((a) => !a.hidden && a.mode !== "subagent");
  const agentList = (
    visible.length > 0
      ? visible.map((a) => a.name)
      : ["orchestrator", "build", "plan"]
  ).sort((a, b) => {
    const rank = (n: string) => (n === "orchestrator" ? 0 : n === "build" ? 1 : n === "plan" ? 2 : 3);
    return rank(a) - rank(b);
  });

  const close = () => setOpen(null);

  return (
    <div className="flex items-center gap-1 shrink-0 app-no-drag">
      <div className="relative">
        <button
          type="button"
          ref={agentBtnRef}
          onClick={() => toggle("agent")}
          title={`Agent mode for this chat: ${agentLabel(agent)}`}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
            agent === "orchestrator"
              ? "bg-cyan-500/15 border-cyan-400/40 text-cyan-100"
              : agent === "plan"
                ? "bg-indigo-500/20 border-indigo-400/45 text-indigo-100"
                : "bg-[#141821] border-[#242a38] text-slate-200 hover:border-[#344058]"
          }`}
        >
          <Bot className={`w-3 h-3 ${agent === "orchestrator" ? "text-cyan-300" : "text-[#7aa2ff]"}`} />
          <span className="hidden @[720px]:inline max-w-[80px] truncate">{agentShort(agent)}</span>
          <ChevronDown className="w-2.5 h-2.5 text-slate-400" />
        </button>
        {open === "agent" && anchor && (
          <PortalMenu anchor={anchor} width={190} onClose={close}>
              {agentList.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    onSelectAgent(name);
                    close();
                  }}
                  className={`w-full flex items-center justify-between px-2 py-1 rounded-lg text-[12px] text-left cursor-pointer ${
                    name === agent ? "bg-[#1c2539] text-white" : "text-slate-300 hover:bg-white/[0.05]"
                  }`}
                >
                  <span>{agentLabel(name)}</span>
                  {name === agent && <Check className="w-3 h-3 text-[#7aa2ff]" />}
                </button>
              ))}
          </PortalMenu>
        )}
      </div>

      <div className="relative">
        <button
          type="button"
          ref={trustBtnRef}
          onClick={() => toggle("trust")}
          title={`Access for this chat: ${TRUST_OPTIONS.find((o) => o.id === trustMode)?.label}`}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg border text-[11px] font-medium cursor-pointer ${
            trustMode === "full-access"
              ? "bg-amber-500/15 border-amber-500/35 text-amber-200"
              : trustMode === "auto-review"
                ? "bg-[#172033] border-[#31456d] text-[#9cb9ff]"
                : "bg-[#141821] border-[#242a38] text-slate-200"
          }`}
        >
          <TrustIcon mode={trustMode} className="w-3 h-3" />
          <span className="hidden @[780px]:inline">
            {trustMode === "ask" ? "Ask" : trustMode === "auto-review" ? "Auto" : "Full"}
          </span>
          <ChevronDown className="w-2.5 h-2.5 opacity-70" />
        </button>
        {open === "trust" && anchor && (
          <PortalMenu anchor={anchor} width={240} onClose={close}>
              {TRUST_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    onChangeTrustMode(opt.id);
                    close();
                  }}
                  className={`w-full flex items-start justify-between gap-2 px-2 py-1 rounded-lg text-left cursor-pointer ${
                    opt.id === trustMode ? "bg-[#1c2539] text-white" : "text-slate-300 hover:bg-white/[0.05]"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium flex items-center gap-1.5">
                      <TrustIcon mode={opt.id} className="w-3 h-3" />
                      {opt.label}
                    </div>
                    <div className="text-[10.5px] text-slate-400">{opt.desc}</div>
                  </div>
                  {opt.id === trustMode && <Check className="w-3 h-3 text-[#7aa2ff] mt-0.5" />}
                </button>
              ))}
          </PortalMenu>
        )}
      </div>

      {onToolsChange && (
        <ChatToolsPicker
          agent={agent}
          preset={toolsPreferences?.toolsPreset ?? "all"}
          disabledTools={toolsPreferences?.disabledTools ?? []}
          catalog={toolsCatalog}
          onChange={onToolsChange}
        />
      )}
    </div>
  );
};
