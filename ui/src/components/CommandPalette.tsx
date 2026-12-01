import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  Sparkles,
  Folder,
  MessageSquare,
  Cpu,
  Palette,
  BookText,
  Zap,
  Check,
  CornerDownLeft,
  X,
} from "lucide-react";
import {
  COMMAND_GROUP_LABELS,
  CommandGroup,
  CommandItem,
  filterAndRankCommands,
} from "../lib/commandPalette";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  items: CommandItem[];
}

const FILTER_TABS: Array<{ id: CommandGroup | "all"; label: string }> = [
  { id: "all", label: "All" },
  { id: "action", label: "Actions" },
  { id: "template", label: "Templates" },
  { id: "project", label: "Projects" },
  { id: "session", label: "Chats" },
  { id: "model", label: "Models" },
  { id: "theme", label: "Themes" },
];

function renderGroupIcon(group: CommandGroup) {
  switch (group) {
    case "action":
      return <Zap className="w-3.5 h-3.5 text-amber-300/90 shrink-0" />;
    case "template":
      return <BookText className="w-3.5 h-3.5 text-violet-300/90 shrink-0" />;
    case "project":
      return <Folder className="w-3.5 h-3.5 text-sky-300/90 shrink-0" />;
    case "session":
      return <MessageSquare className="w-3.5 h-3.5 text-emerald-300/85 shrink-0" />;
    case "model":
      return <Cpu className="w-3.5 h-3.5 text-[#8ab0ff] shrink-0" />;
    case "theme":
      return <Palette className="w-3.5 h-3.5 text-pink-300/90 shrink-0" />;
  }
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, onClose, items }) => {
  const [query, setQuery] = useState("");
  const [groupFilter, setGroupFilter] = useState<CommandGroup | "all">("all");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setGroupFilter("all");
      setSelectedIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  const results = useMemo(
    () => filterAndRankCommands(items, query, groupFilter, 45),
    [items, query, groupFilter]
  );

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, groupFilter]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(
      `[data-cmd-index="${selectedIndex}"]`
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, open, results.length]);

  const runItem = (item: CommandItem | undefined) => {
    if (!item) return;
    onClose();
    item.onSelect();
  };

  if (!open) return null;

  const showGroupHeaders = !query.trim() && groupFilter === "all";

  return (
    <div
      className="fixed inset-0 z-[10000] bg-black/65 backdrop-blur-sm flex items-start justify-center pt-[10vh] px-4 app-no-drag"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-[640px] rounded-2xl border border-[#2a3347] bg-[#121621]/98 shadow-2xl shadow-black/80 overflow-hidden flex flex-col max-h-[74vh] animate-msg-reveal"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
            return;
          }
          if (e.key === "ArrowDown") {
            e.preventDefault();
            if (results.length > 0) setSelectedIndex((i) => (i + 1) % results.length);
            return;
          }
          if (e.key === "ArrowUp") {
            e.preventDefault();
            if (results.length > 0) {
              setSelectedIndex((i) => (i - 1 + results.length) % results.length);
            }
            return;
          }
          if (e.key === "Enter") {
            e.preventDefault();
            runItem(results[selectedIndex]);
            return;
          }
          if (e.key === "Tab") {
            e.preventDefault();
            const idx = FILTER_TABS.findIndex((t) => t.id === groupFilter);
            const next =
              FILTER_TABS[(idx + (e.shiftKey ? -1 : 1) + FILTER_TABS.length) % FILTER_TABS.length];
            setGroupFilter(next.id);
          }
        }}
      >
        {/* Search input header */}
        <div className="px-4 py-3 border-b border-[#202737] flex items-center gap-3">
          <Search className="w-4 h-4 text-[#7aa2ff] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to project, chat, model, theme, /template, or action…"
            className="flex-1 bg-transparent text-[14px] text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="p-1 rounded-md text-slate-500 hover:text-slate-200 hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <kbd className="px-1.5 py-0.5 rounded-md bg-[#1a2030] border border-[#2a3347] font-mono text-[10px] text-slate-400">
            ESC
          </kbd>
        </div>

        {/* Category filter chips */}
        <div className="px-3 py-2 border-b border-[#1b2130] bg-[#0f131d] flex items-center gap-1 overflow-x-auto">
          {FILTER_TABS.map((tab) => {
            const active = groupFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setGroupFilter(tab.id);
                  inputRef.current?.focus();
                }}
                className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? "bg-[#5b8cff]/20 text-[#b4ccff] border border-[#5b8cff]/45"
                    : "text-slate-400 hover:text-slate-200 hover:bg-white/[0.05] border border-transparent"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Results list */}
        <div ref={listRef} className="flex-1 overflow-y-auto p-2 space-y-0.5">
          {results.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-slate-500 space-y-1">
              <Sparkles className="w-5 h-5 mx-auto text-slate-600 mb-2" />
              <div>No matching commands, projects, chats, or models.</div>
              <div className="text-[11.5px] text-slate-600">
                Try another keyword or press Tab to switch category.
              </div>
            </div>
          ) : (
            results.map((item, idx) => {
              const prevGroup = idx > 0 ? results[idx - 1].group : null;
              const needHeader = showGroupHeaders && item.group !== prevGroup;
              const isSelected = idx === selectedIndex;

              return (
                <React.Fragment key={item.id}>
                  {needHeader && (
                    <div
                      className={`px-2.5 pt-2 pb-1 text-[10.5px] uppercase tracking-wider font-semibold text-slate-500 ${
                        idx > 0 ? "mt-1 border-t border-[#1c2231]" : ""
                      }`}
                    >
                      {COMMAND_GROUP_LABELS[item.group]}
                    </div>
                  )}
                  <button
                    type="button"
                    data-cmd-index={idx}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={() => runItem(item)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-left transition-colors cursor-pointer ${
                      isSelected
                        ? "bg-[#5b8cff]/18 text-white ring-1 ring-[#5b8cff]/35"
                        : "text-slate-200 hover:bg-white/[0.04]"
                    }`}
                  >
                    {item.swatch ? (
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-white/25 shrink-0"
                        style={{ backgroundColor: item.swatch }}
                      />
                    ) : (
                      renderGroupIcon(item.group)
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[13px] font-medium truncate">{item.title}</span>
                        {item.active && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-md bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-mono text-emerald-300 shrink-0">
                            <Check className="w-2.5 h-2.5" />
                            active
                          </span>
                        )}
                      </div>
                      {item.subtitle && (
                        <div className="text-[11.5px] text-slate-400 truncate mt-0.5">
                          {item.subtitle}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!showGroupHeaders && (
                        <span className="px-1.5 py-0.5 rounded-md bg-white/[0.04] border border-white/[0.06] text-[10px] font-mono text-slate-400">
                          {COMMAND_GROUP_LABELS[item.group]}
                        </span>
                      )}
                      {item.badge && (
                        <span className="px-1.5 py-0.5 rounded-md bg-[#1a2132] border border-[#2a354d] text-[10px] font-mono text-[#9cb9ff]">
                          {item.badge}
                        </span>
                      )}
                      {item.shortcut && (
                        <kbd className="px-1.5 py-0.5 rounded-md bg-[#171c29] border border-[#273046] font-mono text-[10.5px] text-slate-300">
                          {item.shortcut}
                        </kbd>
                      )}
                    </div>
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Footer hints */}
        <div className="px-3.5 py-2 border-t border-[#1e2433] bg-[#0e1119] flex items-center justify-between text-[11px] text-slate-500">
          <div className="flex items-center gap-3">
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.2 rounded bg-[#181d2a] border border-[#283146] font-mono text-[10px] text-slate-300">
                ↑↓
              </kbd>
              navigate
            </span>
            <span className="inline-flex items-center gap-1">
              <CornerDownLeft className="w-3 h-3" />
              run
            </span>
            <span className="inline-flex items-center gap-1">
              <kbd className="px-1 py-0.2 rounded bg-[#181d2a] border border-[#283146] font-mono text-[10px] text-slate-300">
                Tab
              </kbd>
              category
            </span>
          </div>
          <span className="font-mono text-[10.5px] text-slate-500">
            {results.length} result{results.length === 1 ? "" : "s"}
          </span>
        </div>
      </div>
    </div>
  );
};
