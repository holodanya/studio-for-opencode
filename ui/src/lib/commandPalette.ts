export type CommandGroup =
  | "action"
  | "template"
  | "project"
  | "session"
  | "model"
  | "theme";

export interface CommandItem {
  id: string;
  group: CommandGroup;
  title: string;
  subtitle?: string;
  keywords?: string;
  shortcut?: string;
  badge?: string;
  swatch?: string;
  active?: boolean;
  onSelect: () => void;
}

export const COMMAND_GROUP_LABELS: Record<CommandGroup, string> = {
  action: "Actions",
  template: "Prompt Templates",
  project: "Projects",
  session: "Recent Chats",
  model: "Models",
  theme: "Themes",
};

const EMPTY_QUERY_GROUP_PRIORITY: Record<CommandGroup, number> = {
  action: 60,
  template: 50,
  project: 40,
  session: 30,
  theme: 20,
  model: 10,
};

function fuzzySubsequenceScore(haystack: string, needle: string): number {
  let hi = 0;
  let consecutive = 0;
  let maxConsecutive = 0;
  for (let ni = 0; ni < needle.length; ni++) {
    const ch = needle[ni];
    const found = haystack.indexOf(ch, hi);
    if (found < 0) return 0;
    if (found === hi) {
      consecutive++;
      if (consecutive > maxConsecutive) maxConsecutive = consecutive;
    } else {
      consecutive = 1;
    }
    hi = found + 1;
  }
  return 20 + maxConsecutive * 4 - Math.min(15, Math.floor((hi - needle.length) / 3));
}

export function scoreCommandItem(item: CommandItem, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return EMPTY_QUERY_GROUP_PRIORITY[item.group] + (item.active ? 3 : 0);
  }

  const title = item.title.toLowerCase();
  const sub = (item.subtitle || "").toLowerCase();
  const kw = (item.keywords || "").toLowerCase();
  const combined = `${title} ${sub} ${kw}`.trim();

  const tokens = q.split(/\s+/).filter(Boolean);
  let total = 0;

  for (const token of tokens) {
    let best = 0;
    if (title === token) best = 140;
    else if (title.startsWith(token)) best = 115;
    else if (title.includes(` ${token}`) || title.includes(`/${token}`) || title.includes(`-${token}`)) {
      best = 95;
    } else if (title.includes(token)) {
      best = 80;
    } else if (kw.startsWith(token) || kw.includes(` ${token}`) || kw.includes(`/${token}`)) {
      best = 72;
    } else if (sub.includes(token) || kw.includes(token)) {
      best = 55;
    } else {
      const fz = fuzzySubsequenceScore(combined, token);
      if (fz > 0) best = Math.min(45, fz);
    }

    if (best === 0) return 0;
    total += best;
  }

  if (item.group === "action") total += 6;
  if (item.group === "template" && q.startsWith("/")) total += 30;
  if (item.active) total += 4;
  return total;
}

export function filterAndRankCommands(
  items: CommandItem[],
  query: string,
  groupFilter: CommandGroup | "all" = "all",
  limit = 40
): CommandItem[] {
  const scoped =
    groupFilter === "all" ? items : items.filter((item) => item.group === groupFilter);

  const q = query.trim();
  if (!q) {
    if (groupFilter !== "all") {
      return scoped.slice(0, limit);
    }
    // Balanced curated overview when opening Cmd+K with empty query
    const perGroupCap: Record<CommandGroup, number> = {
      action: 8,
      template: 5,
      project: 6,
      session: 6,
      theme: 5,
      model: 6,
    };
    const counts: Record<CommandGroup, number> = {
      action: 0,
      template: 0,
      project: 0,
      session: 0,
      theme: 0,
      model: 0,
    };
    const orderedGroups: CommandGroup[] = [
      "action",
      "template",
      "project",
      "session",
      "theme",
      "model",
    ];
    const out: CommandItem[] = [];
    for (const grp of orderedGroups) {
      for (const item of scoped) {
        if (item.group !== grp) continue;
        if (counts[grp] >= perGroupCap[grp]) break;
        counts[grp]++;
        out.push(item);
        if (out.length >= limit) return out;
      }
    }
    return out;
  }

  return scoped
    .map((item, idx) => ({ item, idx, score: scoreCommandItem(item, q) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx))
    .slice(0, limit)
    .map((entry) => entry.item);
}
