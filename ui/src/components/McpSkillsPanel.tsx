import React, { useMemo, useState } from "react";
import {
  Plug,
  Sparkles,
  Search,
  RefreshCw,
  Power,
  PowerOff,
  ChevronDown,
  ChevronRight,
  Plus,
} from "lucide-react";
import { OcMcpStatus, SkillEntry } from "../lib/types";

interface McpSkillsPanelProps {
  mcpMap: Record<string, OcMcpStatus>;
  skills: SkillEntry[];
  onToggleMcp: (name: string, connect: boolean) => Promise<void>;
  onRefresh: () => void;
  onInsertSkill: (skillName: string) => void;
}

export const McpSkillsPanel: React.FC<McpSkillsPanelProps> = ({
  mcpMap,
  skills,
  onToggleMcp,
  onRefresh,
  onInsertSkill,
}) => {
  const [skillQuery, setSkillQuery] = useState("");
  const [expandedSkill, setExpandedSkill] = useState<string | null>(null);
  const [busyMcp, setBusyMcp] = useState<string | null>(null);

  const mcpEntries = useMemo(
    () => Object.entries(mcpMap).sort(([a], [b]) => a.localeCompare(b)),
    [mcpMap]
  );

  const filteredSkills = useMemo(() => {
    const q = skillQuery.trim().toLowerCase();
    if (!q) return skills;
    return skills.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
    );
  }, [skills, skillQuery]);

  return (
    <div className="h-full overflow-y-auto p-3 space-y-4">
      {/* MCP Servers Section */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-semibold text-slate-400">
            <Plug className="w-3.5 h-3.5 text-[#7aa2ff]" />
            MCP Servers ({mcpEntries.length})
          </span>
          <button
            type="button"
            onClick={onRefresh}
            className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="space-y-1.5">
          {mcpEntries.length === 0 ? (
            <div className="p-3 rounded-lg bg-[#131720] border border-[#202635] text-[12px] text-slate-500">
              No MCP servers reported yet.
            </div>
          ) : (
            mcpEntries.map(([name, info]) => {
              const connected = info.status === "connected";
              const failed = info.status === "failed";
              return (
                <div
                  key={name}
                  className="p-2.5 rounded-xl bg-[#131720] border border-[#202635] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          connected
                            ? "bg-emerald-400"
                            : failed
                              ? "bg-rose-400"
                              : "bg-slate-500"
                        }`}
                      />
                      <span className="text-[12.5px] font-medium text-slate-100 truncate">
                        {name}
                      </span>
                    </div>
                    <div className="pl-4 font-mono text-[10.5px] text-slate-500 truncate">
                      {info.error ? info.error : info.status}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyMcp === name}
                    onClick={async () => {
                      setBusyMcp(name);
                      try {
                        await onToggleMcp(name, !connected);
                      } finally {
                        setBusyMcp(null);
                      }
                    }}
                    className={`p-1.5 rounded-lg border transition-colors cursor-pointer shrink-0 disabled:opacity-40 ${
                      connected
                        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300 hover:bg-rose-500/15 hover:border-rose-500/30 hover:text-rose-300"
                        : "bg-[#1a202e] border-[#2a3347] text-slate-300 hover:border-[#5b8cff] hover:text-white"
                    }`}
                    title={connected ? "Disconnect MCP" : "Connect MCP"}
                  >
                    {connected ? <PowerOff className="w-3.5 h-3.5" /> : <Power className="w-3.5 h-3.5" />}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Skills Section */}
      <div className="space-y-2 pt-2 border-t border-[#1e2432]">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-semibold text-slate-400">
            <Sparkles className="w-3.5 h-3.5 text-violet-400" />
            Global Skills ({skills.length})
          </span>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={skillQuery}
            onChange={(e) => setSkillQuery(e.target.value)}
            placeholder="Search SKILL.md catalog..."
            className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-[#0d1016] border border-[#1f2532] text-[12px] text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-[#5b8cff]"
          />
        </div>

        <div className="space-y-1.5">
          {filteredSkills.map((skill) => {
            const isOpen = expandedSkill === skill.id;
            return (
              <div
                key={skill.id}
                className="rounded-xl bg-[#131720] border border-[#202635] overflow-hidden"
              >
                <div className="p-2.5 flex items-start gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedSkill(isOpen ? null : skill.id)}
                    className="mt-0.5 text-slate-500 hover:text-slate-200 cursor-pointer"
                  >
                    {isOpen ? (
                      <ChevronDown className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <div
                    onClick={() => setExpandedSkill(isOpen ? null : skill.id)}
                    className="min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="font-mono text-[12px] font-medium text-slate-100 truncate">
                      {skill.name}
                    </div>
                    <div className="text-[11px] text-slate-400 line-clamp-2 mt-0.5 leading-snug">
                      {skill.description}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onInsertSkill(skill.name)}
                    title="Insert @skill into composer"
                    className="p-1 rounded-md bg-[#1b2232] hover:bg-[#5b8cff]/25 text-slate-300 hover:text-[#9cb9ff] border border-[#293349] cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>

                {isOpen && (
                  <pre className="px-3 py-2 border-t border-[#1e2432] bg-[#0b0d12] font-mono text-[10.5px] text-slate-400 whitespace-pre-wrap max-h-56 overflow-y-auto">
                    {skill.preview}
                  </pre>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
