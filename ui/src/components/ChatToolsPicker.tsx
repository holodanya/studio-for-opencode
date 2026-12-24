import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Filter, Server } from "lucide-react";
import type { ChatToolsPreset, ToolsCatalog } from "../lib/types";
import {
  getDisabledToolsForPreset,
  normalizeDisabledTools,
} from "../lib/chatToolsFilter";
import {
  groupToggleState,
  isOrchestratorAgent,
  isToolDisabled,
  toggleGroupDisabledTools,
  toggleMcpDisabledTools,
  type GroupToggleState,
} from "../lib/chatToolsPickerState";

/**
 * Per-chat tool access filter. The pill sits beside Agent/Trust in
 * ChatModeControls; the popover is portalled so pane-header overflow never clips it.
 *
 * All preset semantics (what "No MCP" / "Lite" mean) live in lib/chatToolsFilter so
 * this component never duplicates them. Toggling any checkbox materialises the active
 * preset's effective disabled set and switches the chat to `custom`.
 */

const PRESET_OPTIONS: Array<{ id: Exclude<ChatToolsPreset, "custom">; label: string; hint: string }> = [
  { id: "all", label: "All", hint: "Every tool is enabled" },
  { id: "no-mcp", label: "No MCP", hint: "MCP servers disabled" },
  { id: "lite", label: "Lite", hint: "Lean tool set for small/local models" },
];

function normalizedList(value: unknown): string[] {
  return normalizeDisabledTools(value);
}

function effectiveDisabled(
  preset: ChatToolsPreset,
  disabledTools: string[],
  catalog?: ToolsCatalog
): string[] {
  if (preset === "custom") return normalizedList(disabledTools);
  return normalizedList(getDisabledToolsForPreset(preset, catalog));
}

function pillLabel(preset: ChatToolsPreset, disabledTools: string[]): string {
  if (preset === "custom") return `-${normalizedList(disabledTools).length}`;
  if (preset === "no-mcp") return "No MCP";
  if (preset === "lite") return "Lite";
  return "All";
}

function mcpToken(server: ToolsCatalog["mcpServers"][number]): string {
  return (server.prefix || server.name || "").trim();
}

const GroupCheckbox: React.FC<{ state: GroupToggleState; onChange: () => void }> = ({
  state,
  onChange,
}) => {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === "mixed";
  }, [state]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={state === "on"}
      aria-checked={state === "mixed" ? "mixed" : state === "on"}
      onChange={onChange}
      className="accent-accent cursor-pointer"
    />
  );
};

export interface ChatToolsPickerProps {
  agent: string;
  preset: ChatToolsPreset;
  disabledTools: string[];
  catalog?: ToolsCatalog;
  onChange: (value: { toolsPreset: ChatToolsPreset; disabledTools: string[] }) => void;
  disabled?: boolean;
}

export const ChatToolsPicker: React.FC<ChatToolsPickerProps> = ({
  agent,
  preset,
  disabledTools,
  catalog,
  onChange,
  disabled = false,
}) => {
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);

  const effective = useMemo(
    () => effectiveDisabled(preset, disabledTools, catalog),
    [preset, disabledTools, catalog]
  );

  const label = pillLabel(preset, effective);
  const active = preset !== "all" || effective.length > 0;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    const updateAnchor = () => {
      const el = btnRef.current;
      if (el) setAnchor(el.getBoundingClientRect());
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", updateAnchor);
    window.addEventListener("scroll", updateAnchor, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", updateAnchor);
      window.removeEventListener("scroll", updateAnchor, true);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      const timer = window.setTimeout(() => {
        const first = dialogRef.current?.querySelector<HTMLElement>(
          "button:not([disabled]), input:not([disabled])"
        );
        first?.focus();
      }, 0);
      return () => window.clearTimeout(timer);
    }
    if (wasOpen.current) {
      wasOpen.current = false;
      btnRef.current?.focus();
    }
  }, [open]);

  const toggleOpen = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const el = btnRef.current;
    setAnchor(el ? el.getBoundingClientRect() : null);
    setOpen(true);
  };

  const applyPreset = (next: Exclude<ChatToolsPreset, "custom">) => {
    onChange({
      toolsPreset: next,
      disabledTools: normalizedList(getDisabledToolsForPreset(next, catalog)),
    });
  };

  const toggleGroup = (group: ToolsCatalog["groups"][number]) => {
    const patterns = group.patterns ?? [];
    onChange({
      toolsPreset: "custom",
      disabledTools: toggleGroupDisabledTools(effective, patterns, catalog),
    });
  };

  const toggleMcp = (server: ToolsCatalog["mcpServers"][number]) => {
    const token = mcpToken(server);
    if (!token) return;
    onChange({
      toolsPreset: "custom",
      disabledTools: toggleMcpDisabledTools(effective, token, catalog),
    });
  };

  const margin = 12;
  const gap = 6;
  const viewportH = window.innerHeight;
  const viewportW = window.innerWidth;
  const width = Math.min(340, Math.max(240, viewportW - margin * 2));
  const left = anchor
    ? Math.min(viewportW - width - margin, Math.max(margin, anchor.left))
    : margin;
  const spaceBelow = anchor ? viewportH - anchor.bottom - gap - margin : viewportH - margin * 2;
  const spaceAbove = anchor ? anchor.top - gap - margin : 0;
  const placeAbove = !!anchor && spaceBelow < 260 && spaceAbove > spaceBelow;
  const available = Math.max(0, placeAbove ? spaceAbove : spaceBelow);
  const maxHeight = Math.max(0, Math.min(Math.max(available, 120), viewportH - margin * 2));
  const top = placeAbove || !anchor ? undefined : anchor.bottom + gap;
  const bottom = placeAbove && anchor ? viewportH - (anchor.top - gap) : undefined;

  return (
    <div className="relative">
      <button
        type="button"
        ref={btnRef}
        disabled={disabled}
        onClick={toggleOpen}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Tool filter: ${label}`}
        title={`Tool filter for this chat: ${label}`}
        className={`tb-btn disabled:opacity-40 disabled:cursor-not-allowed ${
          open || active ? "is-active" : ""
        }`}
      >
        <Filter className="w-3.5 h-3.5 text-ink-3" />
        <span className="hidden @[900px]:inline text-ink-3 font-normal">Tools</span>
        <span className="hidden @[850px]:inline max-w-[72px] truncate text-ink">{label}</span>
        <ChevronDown className="w-3 h-3 text-ink-4" />
      </button>

      {open &&
        anchor &&
        createPortal(
          <>
            <div
              className="fixed inset-0 z-[9998] app-no-drag"
              onMouseDown={() => setOpen(false)}
            />
            <div
              ref={dialogRef}
              role="dialog"
              aria-label="Tool access filter"
              style={{
                top,
                bottom,
                left,
                width,
                maxHeight,
              }}
              className="menu fixed z-[9999] overflow-y-auto !p-2 app-no-drag"
              onMouseDown={(e) => e.stopPropagation()}
            >
              {isOrchestratorAgent(agent) && (
                <div
                  role="note"
                  className="mb-2 rounded-lg border border-line px-2 py-1.5 text-meta leading-snug text-ink-2"
                >
                  Фильтр инструментов не применяется в режиме Orchestrator, чтобы не
                  блокировать субагентов — переключись на Build для локальной модели
                </div>
              )}

              <div className="px-1 pb-1 text-meta font-medium text-ink-3">
                Preset
              </div>
              <div className="grid grid-cols-3 gap-1">
                {PRESET_OPTIONS.map((opt) => {
                  const selected = preset === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={selected}
                      title={opt.hint}
                      onClick={() => applyPreset(opt.id)}
                      className={`px-2 py-1 rounded-lg border text-[11.5px] font-medium cursor-pointer ${
                        selected
                          ? "bg-active border-line-strong text-ink"
                          : "border-line text-ink-2 hover:bg-elevated hover:text-ink"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {catalog?.groups && catalog.groups.length > 0 && (
                <>
                  <div className="px-1 pt-2 pb-1 text-meta font-medium text-ink-3">
                    Tool groups
                  </div>
                  <div className="space-y-0.5">
                    {catalog.groups.map((group) => {
                      const patterns = group.patterns ?? [];
                      const state = groupToggleState(effective, patterns);
                      return (
                        <label
                          key={group.id}
                          className="flex items-center gap-2 px-2 py-1 rounded-lg text-[12px] text-zinc-300 hover:bg-white/[0.05] cursor-pointer"
                        >
                          <GroupCheckbox state={state} onChange={() => toggleGroup(group)} />
                          <span className="flex-1 truncate">{group.label}</span>
                        </label>
                      );
                    })}
                  </div>
                </>
              )}

              {catalog?.mcpServers && catalog.mcpServers.length > 0 && (
                <>
                  <div className="px-1 pt-2 pb-1 text-meta font-medium text-ink-3">
                    MCP servers
                  </div>
                  <div className="space-y-0.5">
                    {catalog.mcpServers.map((server) => {
                      const token = mcpToken(server);
                      const enabled = !!token && !isToolDisabled(effective, token);
                      return (
                        <label
                          key={`${server.name}:${token}`}
                          className="flex items-center gap-2 px-2 py-1 rounded-lg text-[12px] text-zinc-300 hover:bg-white/[0.05] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={() => toggleMcp(server)}
                            className="accent-accent cursor-pointer"
                          />
                          <Server className="w-3 h-3 text-ink-3 shrink-0" />
                          <span className="flex-1 truncate">{server.name}</span>
                          {server.status && (
                            <span className="text-caption text-ink-3 shrink-0">
                              {server.status}
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          </>,
          document.body
        )}
    </div>
  );
};
