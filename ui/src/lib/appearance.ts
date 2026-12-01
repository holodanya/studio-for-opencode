export type ThemeId = "obsidian" | "pine-jade" | "tokyo-dusk" | "amber-noir" | "nord-frost";
export type AccentId =
  | "auto"
  | "cobalt"
  | "jade"
  | "violet"
  | "amber"
  | "rose"
  | "cyan"
  | "coral";
export type BackgroundStyle = "clean" | "aurora" | "dot-grid";
export type DensityStyle = "compact" | "comfortable" | "spacious";
export type ChatWidthStyle = "focused" | "standard" | "wide" | "full";
export type RadiusStyle = "sharp" | "rounded" | "pill";

export interface AppearanceSettings {
  themeId: ThemeId;
  accentId: AccentId;
  backgroundStyle: BackgroundStyle;
  density: DensityStyle;
  chatWidth: ChatWidthStyle;
  fontSize: number; // 13..17
  radiusStyle: RadiusStyle;
  animations: boolean;
}

export interface AccentPreset {
  id: Exclude<AccentId, "auto">;
  label: string;
  accent: string;
  hover: string;
  bright: string;
  pale: string;
  rgb: string; // "r, g, b" for rgba() glows and tints
}

export interface StudioTheme {
  id: ThemeId;
  name: string;
  tagline: string;
  defaultAccent: Exclude<AccentId, "auto">;
  preview: {
    canvas: string;
    sidebar: string;
    card: string;
    accent: string;
  };
  vars: {
    canvas: string;
    canvasDeep: string;
    sidebar: string;
    panel: string;
    surface: string;
    card: string;
    elevated: string;
    activeItem: string;
    borderSubtle: string;
    borderMedium: string;
    borderStrong: string;
    codeBg: string;
    inlineCodeBg: string;
    textPrimary: string;
    textProse: string;
  };
}

export const STORAGE_APPEARANCE = "ocs.appearance.v1";
export const APPEARANCE_CHANGED_EVENT = "ocs:appearance-changed";

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  themeId: "obsidian",
  accentId: "auto",
  backgroundStyle: "clean",
  density: "comfortable",
  chatWidth: "standard",
  fontSize: 15,
  radiusStyle: "rounded",
  animations: true,
};

export const ACCENT_PRESETS: AccentPreset[] = [
  {
    id: "cobalt",
    label: "Cobalt",
    accent: "#5b8cff",
    hover: "#4a7bf0",
    bright: "#7aa2ff",
    pale: "#9cb9ff",
    rgb: "91, 140, 255",
  },
  {
    id: "jade",
    label: "Jade",
    accent: "#2dc792",
    hover: "#22b07f",
    bright: "#52e2ae",
    pale: "#92f0cc",
    rgb: "45, 199, 146",
  },
  {
    id: "violet",
    label: "Violet",
    accent: "#9b7bff",
    hover: "#8864f5",
    bright: "#b59dff",
    pale: "#d1c2ff",
    rgb: "155, 123, 255",
  },
  {
    id: "amber",
    label: "Amber",
    accent: "#e89b1c",
    hover: "#d2880f",
    bright: "#fbbf24",
    pale: "#fde08a",
    rgb: "232, 155, 28",
  },
  {
    id: "cyan",
    label: "Glacier",
    accent: "#2fb5e8",
    hover: "#1da1d4",
    bright: "#56ccf5",
    pale: "#9de3fc",
    rgb: "47, 181, 232",
  },
  {
    id: "rose",
    label: "Rose",
    accent: "#f45d84",
    hover: "#e0466e",
    bright: "#fb7c9d",
    pale: "#ffb3c7",
    rgb: "244, 93, 132",
  },
  {
    id: "coral",
    label: "Coral",
    accent: "#f07845",
    hover: "#dc6432",
    bright: "#fb9264",
    pale: "#ffc1a6",
    rgb: "240, 120, 69",
  },
];

export const STUDIO_THEMES: StudioTheme[] = [
  {
    id: "obsidian",
    name: "Obsidian Studio",
    tagline: "Deep graphite-navy & electric cobalt",
    defaultAccent: "cobalt",
    preview: {
      canvas: "#0b0c0f",
      sidebar: "#0e1016",
      card: "#151820",
      accent: "#5b8cff",
    },
    vars: {
      canvas: "#0b0c0f",
      canvasDeep: "#090a0e",
      sidebar: "#0e1016",
      panel: "#101217",
      surface: "#131720",
      card: "#151820",
      elevated: "#1b1f2a",
      activeItem: "#1a2234",
      borderSubtle: "#1d2230",
      borderMedium: "#222836",
      borderStrong: "#2d3548",
      codeBg: "#0c0f16",
      inlineCodeBg: "#161b26",
      textPrimary: "#edf0f5",
      textProse: "#e6eaf2",
    },
  },
  {
    id: "pine-jade",
    name: "Pine Ink & Jade",
    tagline: "Forest-black ink with crisp jade accent",
    defaultAccent: "jade",
    preview: {
      canvas: "#080d0b",
      sidebar: "#0b120f",
      card: "#111c17",
      accent: "#2dc792",
    },
    vars: {
      canvas: "#080d0b",
      canvasDeep: "#060a08",
      sidebar: "#0b120f",
      panel: "#0d1612",
      surface: "#111c17",
      card: "#13201b",
      elevated: "#182822",
      activeItem: "#142c24",
      borderSubtle: "#182922",
      borderMedium: "#1f342c",
      borderStrong: "#2a473c",
      codeBg: "#070c0a",
      inlineCodeBg: "#11201a",
      textPrimary: "#ebf5f0",
      textProse: "#dfece6",
    },
  },
  {
    id: "tokyo-dusk",
    name: "Tokyo Dusk",
    tagline: "Midnight indigo with luminous violet",
    defaultAccent: "violet",
    preview: {
      canvas: "#0d0c16",
      sidebar: "#11101d",
      card: "#181629",
      accent: "#9b7bff",
    },
    vars: {
      canvas: "#0d0c16",
      canvasDeep: "#090811",
      sidebar: "#11101d",
      panel: "#131222",
      surface: "#17162a",
      card: "#1a1830",
      elevated: "#221f3d",
      activeItem: "#252044",
      borderSubtle: "#211f38",
      borderMedium: "#2a2747",
      borderStrong: "#38335e",
      codeBg: "#0b0a14",
      inlineCodeBg: "#1a1830",
      textPrimary: "#f0eefb",
      textProse: "#e6e3f5",
    },
  },
  {
    id: "amber-noir",
    name: "Carbon & Amber",
    tagline: "Warm espresso carbon & molten gold",
    defaultAccent: "amber",
    preview: {
      canvas: "#0d0b09",
      sidebar: "#120f0c",
      card: "#1a1612",
      accent: "#e89b1c",
    },
    vars: {
      canvas: "#0d0b09",
      canvasDeep: "#090806",
      sidebar: "#120f0c",
      panel: "#15110e",
      surface: "#191511",
      card: "#1e1914",
      elevated: "#27211b",
      activeItem: "#2b2116",
      borderSubtle: "#251f19",
      borderMedium: "#302820",
      borderStrong: "#42362b",
      codeBg: "#0b0907",
      inlineCodeBg: "#211b15",
      textPrimary: "#f5f0e8",
      textProse: "#ebe3d8",
    },
  },
  {
    id: "nord-frost",
    name: "Nord Frost",
    tagline: "Calm Nordic slate & glacier cyan",
    defaultAccent: "cyan",
    preview: {
      canvas: "#141922",
      sidebar: "#181e29",
      card: "#202836",
      accent: "#2fb5e8",
    },
    vars: {
      canvas: "#141922",
      canvasDeep: "#10151d",
      sidebar: "#181e29",
      panel: "#1b222f",
      surface: "#1f2736",
      card: "#222b3b",
      elevated: "#2a3548",
      activeItem: "#24354c",
      borderSubtle: "#273142",
      borderMedium: "#303d52",
      borderStrong: "#3f4f69",
      codeBg: "#11161f",
      inlineCodeBg: "#232e40",
      textPrimary: "#eef4fb",
      textProse: "#e3ecf7",
    },
  },
];

const CHAT_WIDTH_MAP: Record<ChatWidthStyle, string> = {
  focused: "720px",
  standard: "800px",
  wide: "1040px",
  full: "100%",
};

const DENSITY_GAP_MAP: Record<DensityStyle, string> = {
  compact: "0.95rem",
  comfortable: "1.5rem",
  spacious: "2.15rem",
};

const VALID_THEMES = new Set<string>(STUDIO_THEMES.map((t) => t.id));
const VALID_ACCENTS = new Set<string>(["auto", ...ACCENT_PRESETS.map((a) => a.id)]);
const VALID_BG = new Set<string>(["clean", "aurora", "dot-grid"]);
const VALID_DENSITY = new Set<string>(["compact", "comfortable", "spacious"]);
const VALID_WIDTH = new Set<string>(["focused", "standard", "wide", "full"]);
const VALID_RADIUS = new Set<string>(["sharp", "rounded", "pill"]);

export function normalizeAppearance(
  raw: Partial<AppearanceSettings> | null | undefined
): AppearanceSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_APPEARANCE };
  const themeId =
    typeof raw.themeId === "string" && VALID_THEMES.has(raw.themeId)
      ? (raw.themeId as ThemeId)
      : DEFAULT_APPEARANCE.themeId;
  const accentId =
    typeof raw.accentId === "string" && VALID_ACCENTS.has(raw.accentId)
      ? (raw.accentId as AccentId)
      : DEFAULT_APPEARANCE.accentId;
  const backgroundStyle =
    typeof raw.backgroundStyle === "string" && VALID_BG.has(raw.backgroundStyle)
      ? (raw.backgroundStyle as BackgroundStyle)
      : DEFAULT_APPEARANCE.backgroundStyle;
  const density =
    typeof raw.density === "string" && VALID_DENSITY.has(raw.density)
      ? (raw.density as DensityStyle)
      : DEFAULT_APPEARANCE.density;
  const chatWidth =
    typeof raw.chatWidth === "string" && VALID_WIDTH.has(raw.chatWidth)
      ? (raw.chatWidth as ChatWidthStyle)
      : DEFAULT_APPEARANCE.chatWidth;
  const fontSize =
    typeof raw.fontSize === "number" && Number.isFinite(raw.fontSize)
      ? Math.min(17, Math.max(13, Math.round(raw.fontSize)))
      : DEFAULT_APPEARANCE.fontSize;
  const radiusStyle =
    typeof raw.radiusStyle === "string" && VALID_RADIUS.has(raw.radiusStyle)
      ? (raw.radiusStyle as RadiusStyle)
      : DEFAULT_APPEARANCE.radiusStyle;
  const animations =
    typeof raw.animations === "boolean" ? raw.animations : DEFAULT_APPEARANCE.animations;

  return {
    themeId,
    accentId,
    backgroundStyle,
    density,
    chatWidth,
    fontSize,
    radiusStyle,
    animations,
  };
}

export function getThemeById(id: ThemeId): StudioTheme {
  return STUDIO_THEMES.find((t) => t.id === id) || STUDIO_THEMES[0];
}

export function resolveAccentPreset(settings: AppearanceSettings): AccentPreset {
  const theme = getThemeById(settings.themeId);
  const targetId = settings.accentId === "auto" ? theme.defaultAccent : settings.accentId;
  return ACCENT_PRESETS.find((a) => a.id === targetId) || ACCENT_PRESETS[0];
}

export function resolveAppearanceCssVars(
  settings: AppearanceSettings
): Record<string, string> {
  const theme = getThemeById(settings.themeId);
  const accent = resolveAccentPreset(settings);
  const v = theme.vars;

  return {
    "--bg-canvas": v.canvas,
    "--bg-canvas-deep": v.canvasDeep,
    "--bg-sidebar": v.sidebar,
    "--bg-panel": v.panel,
    "--bg-surface": v.surface,
    "--bg-card": v.card,
    "--bg-elevated": v.elevated,
    "--bg-active": v.activeItem,
    "--border-subtle": v.borderSubtle,
    "--border-medium": v.borderMedium,
    "--border-strong": v.borderStrong,
    "--code-bg": v.codeBg,
    "--inline-code-bg": v.inlineCodeBg,
    "--text-primary": v.textPrimary,
    "--text-prose": v.textProse,
    "--accent": accent.accent,
    "--accent-hover": accent.hover,
    "--accent-bright": accent.bright,
    "--accent-pale": accent.pale,
    "--accent-rgb": accent.rgb,
    "--accent-soft": `rgba(${accent.rgb}, 0.14)`,
    "--accent-soft-hover": `rgba(${accent.rgb}, 0.22)`,
    "--accent-border": `rgba(${accent.rgb}, 0.36)`,
    "--studio-chat-max-w": CHAT_WIDTH_MAP[settings.chatWidth],
    "--studio-font-size": `${settings.fontSize}px`,
    "--studio-msg-gap": DENSITY_GAP_MAP[settings.density],
  };
}

export function loadAppearance(storageKey = STORAGE_APPEARANCE): AppearanceSettings {
  try {
    if (typeof localStorage === "undefined") return { ...DEFAULT_APPEARANCE };
    const raw = JSON.parse(localStorage.getItem(storageKey) || "null");
    return normalizeAppearance(raw);
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function saveAppearance(
  settings: AppearanceSettings,
  storageKey = STORAGE_APPEARANCE
): AppearanceSettings {
  const normalized = normalizeAppearance(settings);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(storageKey, JSON.stringify(normalized));
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(APPEARANCE_CHANGED_EVENT));
    }
  } catch {
    // ignore storage errors
  }
  applyAppearanceToDom(normalized);
  return normalized;
}

export function applyAppearanceToDom(settings: AppearanceSettings): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const vars = resolveAppearanceCssVars(settings);
  for (const [k, val] of Object.entries(vars)) {
    root.style.setProperty(k, val);
  }
  root.setAttribute("data-theme", settings.themeId);
  root.setAttribute("data-bg-style", settings.backgroundStyle);
  root.setAttribute("data-density", settings.density);
  root.setAttribute("data-radius", settings.radiusStyle);
  root.setAttribute("data-animations", settings.animations ? "on" : "off");
}
