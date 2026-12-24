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
          <span className="flex items-center gap-1.5 text-meta font-medium text-ink-2">
            <Plug className="w-3.5 h-3.5 text-accent-bright" />
            MCP Servers ({mcpEntries.length})
          </span>
          <button
            type="button"
            onClick={onRefresh}
            className="p-1 rounded text-ink-2 hover:text-white hover:bg-white/[0.06] cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="space-y-1.5">
          {mcpEntries.length === 0 ? (
            <div className="p-3 rounded-lg bg-surface border border-line-medium text-[12px] text-ink-3">
              No MCP servers reported yet.
            </div>
          ) : (
            mcpEntries.map(([name, info]) => {
              const connected = info.status === "connected";
              const failed = info.status === "failed";
              return (
                <div
                  key={name}
                  className="p-2.5 rounded-xl bg-surface border border-line-medium flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          connected
                            ? "bg-ok"
                            : failed
                              ? "bg-err"
                              : "bg-zinc-500"
                        }`}
                      />
                      <span className="text-[12.5px] font-medium text-zinc-100 truncate">
                        {name}
                      </span>
                    </div>
                    <div className="pl-4 font-mono text-meta text-ink-3 truncate">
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
                        ? "bg-white/[0.04] border-line-medium text-ink-2 hover:bg-elevated hover:border-line-strong hover:text-err"
                        : "bg-elevated border-line-strong text-zinc-300 hover:border-accent hover:text-white"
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
      <div className="space-y-2 pt-2 border-t border-line">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-meta font-medium text-ink-2">
            <Sparkles className="w-3.5 h-3.5 text-zinc-300" />
            Global Skills ({skills.length})
          </span>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-ink-3 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={skillQuery}
            onChange={(e) => setSkillQuery(e.target.value)}
            placeholder="Search SKILL.md catalog..."
            className="w-full pl-8 pr-2.5 py-1.5 rounded-lg bg-panel border border-line text-[12px] text-zinc-200 placeholder:text-ink-3 focus:outline-none focus:border-accent"
          />
        </div>

        <div className="space-y-1.5">
          {filteredSkills.map((skill) => {
            const isOpen = expandedSkill === skill.id;
            return (
              <div
                key={skill.id}
                className="rounded-xl bg-surface border border-line-medium overflow-hidden"
              >
                <div className="p-2.5 flex items-start gap-2">
                  <button
                    type="button"
                    onClick={() => setExpandedSkill(isOpen ? null : skill.id)}
                    className="mt-0.5 text-ink-3 hover:text-zinc-200 cursor-pointer"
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
                    <div className="font-mono text-[12px] font-medium text-zinc-100 truncate">
                      {skill.name}
                    </div>
                    <div className="text-meta text-ink-2 line-clamp-2 mt-0.5 leading-snug">
                      {skill.description}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onInsertSkill(skill.name)}
                    title="Insert @skill into composer"
                    className="p-1 rounded-md bg-elevated hover:bg-accent/15 text-zinc-300 hover:text-accent-pale border border-line-strong cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>

                {isOpen && (
                  <pre className="px-3 py-2 border-t border-line bg-canvas font-mono text-meta text-ink-2 whitespace-pre-wrap max-h-56 overflow-y-auto">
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
