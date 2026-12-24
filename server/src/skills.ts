import fs from "node:fs";
import path from "node:path";

export interface SkillEntry {
  id: string;
  name: string;
  description: string;
  filePath: string;
  preview: string;
  tags: string[];
  lineCount: number;
}

export function parseSkillFrontmatter(raw: string, fallbackName: string): {
  name: string;
  description: string;
  body: string;
  tags: string[];
} {
  let name = fallbackName;
  let description = "";
  const tags: string[] = [];
  let body = raw;

  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (fmMatch) {
    const fm = fmMatch[1];
    body = fmMatch[2] || "";

    const nameMatch = fm.match(/^name:\s*(.+)$/m);
    if (nameMatch) {
      name = nameMatch[1].trim().replace(/^["']|["']$/g, "");
    }

    // Handle single-line or folded multi-line YAML description
    const lines = fm.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^description:\s*(.*)$/);
      if (m) {
        let val = m[1].trim();
        if (val === ">" || val === "|" || val === ">-" || val === "|-") {
          const collected: string[] = [];
          for (let j = i + 1; j < lines.length; j++) {
            if (/^\s+/.test(lines[j])) {
              collected.push(lines[j].trim());
            } else {
              break;
            }
          }
          val = collected.join(" ");
        }
        description = val.replace(/^["']|["']$/g, "");
        break;
      }
    }

    const tagsMatch = fm.match(/^tags:\s*\[([^\]]+)\]/m);
    if (tagsMatch) {
      for (const t of tagsMatch[1].split(",")) {
        const clean = t.trim().replace(/^["']|["']$/g, "");
        if (clean) tags.push(clean);
      }
    }
  }

  if (!description) {
    const firstPara = body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("#"));
    if (firstPara) description = firstPara.slice(0, 220);
  }

  return { name, description, body, tags };
}

export function listLocalSkills(skillsDir: string): SkillEntry[] {
  if (!skillsDir || !fs.existsSync(skillsDir)) return [];
  const entries: SkillEntry[] = [];

  try {
    const items = fs.readdirSync(skillsDir, { withFileTypes: true });
    for (const item of items) {
      if (!item.isDirectory() || item.name.startsWith(".")) continue;
      const skillFile = path.join(skillsDir, item.name, "SKILL.md");
      if (!fs.existsSync(skillFile)) continue;
      try {
        const raw = fs.readFileSync(skillFile, "utf8");
        const parsed = parseSkillFrontmatter(raw, item.name);
        entries.push({
          id: item.name,
          name: parsed.name || item.name,
          description: parsed.description || "Custom skill",
          filePath: skillFile,
          preview: parsed.body.trim().slice(0, 2800),
          tags: parsed.tags,
          lineCount: raw.split(/\r?\n/).length,
        });
      } catch {
        // Skip unreadable skill
      }
    }
  } catch {
    return [];
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));
  return entries;
}
