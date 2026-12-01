import React from "react";
import { Check, RotateCcw, Sparkles, Grid3x3, Square, Minus, Plus } from "lucide-react";
import {
  ACCENT_PRESETS,
  AccentId,
  AppearanceSettings,
  BackgroundStyle,
  ChatWidthStyle,
  DEFAULT_APPEARANCE,
  DensityStyle,
  RadiusStyle,
  resolveAccentPreset,
  STUDIO_THEMES,
} from "../lib/appearance";

interface AppearancePanelProps {
  settings: AppearanceSettings;
  onChange: (next: AppearanceSettings) => void;
}

const BACKDROP_OPTIONS: Array<{
  id: BackgroundStyle;
  label: string;
  hint: string;
  icon: React.ReactNode;
}> = [
  { id: "clean", label: "Clean", hint: "Pure solid canvas", icon: <Square className="w-3.5 h-3.5" /> },
  {
    id: "aurora",
    label: "Aurora Glow",
    hint: "Subtle ambient accent bloom",
    icon: <Sparkles className="w-3.5 h-3.5" />,
  },
  {
    id: "dot-grid",
    label: "Dot Grid",
    hint: "Precision blueprint matrix",
    icon: <Grid3x3 className="w-3.5 h-3.5" />,
  },
];

const WIDTH_OPTIONS: Array<{ id: ChatWidthStyle; label: string }> = [
  { id: "focused", label: "Focused" },
  { id: "standard", label: "Standard" },
  { id: "wide", label: "Wide" },
  { id: "full", label: "Full" },
];

const DENSITY_OPTIONS: Array<{ id: DensityStyle; label: string }> = [
  { id: "compact", label: "Compact" },
  { id: "comfortable", label: "Comfortable" },
  { id: "spacious", label: "Spacious" },
];

const RADIUS_OPTIONS: Array<{ id: RadiusStyle; label: string }> = [
  { id: "sharp", label: "Sharp" },
  { id: "rounded", label: "Rounded" },
  { id: "pill", label: "Soft" },
];

export const AppearancePanel: React.FC<AppearancePanelProps> = ({ settings, onChange }) => {
  const activeAccent = resolveAccentPreset(settings);
  const isDefault =
    JSON.stringify(settings) === JSON.stringify(DEFAULT_APPEARANCE);

  const patch = (partial: Partial<AppearanceSettings>) => {
    onChange({ ...settings, ...partial });
  };

  return (
    <div className="h-full overflow-y-auto p-4 space-y-5">
      {/* Section 1: Themes */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[13px] font-semibold text-slate-100">Color Theme</div>
            <div className="text-[11.5px] text-slate-400">
              Instant live switch across sidebar, canvas, cards, and code blocks
            </div>
          </div>
          {!isDefault && (
            <button
              type="button"
              onClick={() => onChange({ ...DEFAULT_APPEARANCE })}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#171c28] hover:bg-[#20283a] border border-[#263046] text-[11.5px] text-slate-300 cursor-pointer transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              Reset defaults
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {STUDIO_THEMES.map((theme) => {
            const active = settings.themeId === theme.id;
            const dotAccent =
              settings.accentId === "auto" ? theme.preview.accent : activeAccent.accent;
            return (
              <button
                key={theme.id}
                type="button"
                onClick={() => patch({ themeId: theme.id })}
                className={`group text-left rounded-xl p-2.5 border transition-all cursor-pointer ${
                  active
                    ? "bg-[#1a2234] border-[#5b8cff] shadow-md"
                    : "bg-[#12151d] border-[#222836] hover:border-[#323b50]"
                }`}
              >
                {/* Mini app preview */}
                <div
                  className="h-14 rounded-lg overflow-hidden border flex mb-2"
                  style={{
                    backgroundColor: theme.preview.canvas,
                    borderColor: theme.vars.borderMedium,
                  }}
                >
                  <div
                    className="w-7 h-full border-r p-1.5 flex flex-col gap-1"
                    style={{
                      backgroundColor: theme.preview.sidebar,
                      borderColor: theme.vars.borderSubtle,
                    }}
                  >
                    <span
                      className="h-1.5 w-3.5 rounded-full"
                      style={{ backgroundColor: dotAccent }}
                    />
                    <span className="h-1 w-4 rounded-full bg-white/15" />
                    <span className="h-1 w-3 rounded-full bg-white/10" />
                  </div>
                  <div className="flex-1 p-1.5 flex flex-col justify-between">
                    <div className="flex items-center justify-between">
                      <span className="h-1.5 w-10 rounded-full bg-white/20" />
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: dotAccent }}
                      />
                    </div>
                    <div className="space-y-1">
                      <div
                        className="h-3 rounded px-1.5 flex items-center"
                        style={{ backgroundColor: theme.preview.card }}
                      >
                        <span className="h-1 w-9 rounded-full bg-white/30" />
                      </div>
                      <div className="flex justify-end">
                        <span
                          className="h-2.5 w-7 rounded"
                          style={{ backgroundColor: dotAccent }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1">
                  <span className="text-[12px] font-semibold text-slate-100 truncate">
                    {theme.name}
                  </span>
                  {active && (
                    <span className="w-4 h-4 rounded-full bg-[#5b8cff] text-white inline-flex items-center justify-center shrink-0">
                      <Check className="w-2.5 h-2.5 stroke-[3]" />
                    </span>
                  )}
                </div>
                <div className="text-[10.5px] text-slate-400 truncate mt-0.5">{theme.tagline}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 2: Accent Color */}
      <div className="p-3.5 rounded-xl bg-[#131720] border border-[#222836] space-y-2.5">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[12.5px] font-semibold text-slate-100">Accent Color</div>
            <div className="text-[11px] text-slate-400">
              Override buttons, active states, links, and focus rings on any theme
            </div>
          </div>
          <span className="text-[11px] font-mono text-slate-400">
            {settings.accentId === "auto" ? `Theme (${activeAccent.label})` : activeAccent.label}
          </span>
        </div>
        <div className="flex items-center gap-2 flex-wrap pt-0.5">
          <button
            type="button"
            onClick={() => patch({ accentId: "auto" })}
            className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium border cursor-pointer transition-colors ${
              settings.accentId === "auto"
                ? "bg-[#5b8cff]/20 border-[#5b8cff]/60 text-[#9cb9ff]"
                : "bg-[#0e1016] border-[#222836] text-slate-400 hover:text-slate-200"
            }`}
          >
            Auto
          </button>
          {ACCENT_PRESETS.map((preset) => {
            const active = settings.accentId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                title={preset.label}
                onClick={() => patch({ accentId: preset.id as AccentId })}
                className={`w-7 h-7 rounded-full flex items-center justify-center cursor-pointer transition-transform ${
                  active ? "scale-110 ring-2 ring-white/80 ring-offset-2 ring-offset-[#131720]" : "hover:scale-105"
                }`}
                style={{ backgroundColor: preset.accent }}
              >
                {active && <Check className="w-3.5 h-3.5 text-white stroke-[3]" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 3: Canvas Backdrop */}
      <div className="p-3.5 rounded-xl bg-[#131720] border border-[#222836] space-y-2.5">
        <div>
          <div className="text-[12.5px] font-semibold text-slate-100">Canvas Backdrop</div>
          <div className="text-[11px] text-slate-400">
            Subtle cosmetic texture behind the chat stream
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {BACKDROP_OPTIONS.map((opt) => {
            const active = settings.backgroundStyle === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => patch({ backgroundStyle: opt.id })}
                className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  active
                    ? "bg-[#5b8cff]/15 border-[#5b8cff]/60 text-white"
                    : "bg-[#0e1016] border-[#222836] text-slate-300 hover:border-[#30384c]"
                }`}
              >
                <div className="flex items-center gap-1.5 text-[12px] font-medium">
                  <span className={active ? "text-[#7aa2ff]" : "text-slate-400"}>{opt.icon}</span>
                  <span>{opt.label}</span>
                </div>
                <div className="text-[10.5px] text-slate-500 mt-0.5">{opt.hint}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Section 4: Layout & Typography */}
      <div className="p-3.5 rounded-xl bg-[#131720] border border-[#222836] space-y-3.5">
        <div className="text-[12.5px] font-semibold text-slate-100">Layout &amp; Typography</div>

        {/* Chat Width */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <span className="text-[12px] text-slate-300">Chat column width</span>
          <div className="inline-flex rounded-lg bg-[#0c0e14] border border-[#222836] p-0.5">
            {WIDTH_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => patch({ chatWidth: opt.id })}
                className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                  settings.chatWidth === opt.id
                    ? "bg-[#5b8cff] text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Message Density */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <span className="text-[12px] text-slate-300">Message spacing</span>
          <div className="inline-flex rounded-lg bg-[#0c0e14] border border-[#222836] p-0.5">
            {DENSITY_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => patch({ density: opt.id })}
                className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                  settings.density === opt.id
                    ? "bg-[#5b8cff] text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Corner Radius */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <span className="text-[12px] text-slate-300">Corner style</span>
          <div className="inline-flex rounded-lg bg-[#0c0e14] border border-[#222836] p-0.5">
            {RADIUS_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => patch({ radiusStyle: opt.id })}
                className={`px-2.5 py-1 rounded-md text-[11.5px] font-medium cursor-pointer transition-colors ${
                  settings.radiusStyle === opt.id
                    ? "bg-[#5b8cff] text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Font Size */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <span className="text-[12px] text-slate-300">Reading font size</span>
            <span className="ml-2 font-mono text-[11px] text-slate-500">{settings.fontSize}px</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={settings.fontSize <= 13}
              onClick={() => patch({ fontSize: Math.max(13, settings.fontSize - 1) })}
              className="p-1.5 rounded-lg bg-[#0c0e14] border border-[#222836] text-slate-300 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={13}
              max={17}
              step={1}
              value={settings.fontSize}
              onChange={(e) => patch({ fontSize: Number(e.target.value) })}
              className="w-24 accent-[#5b8cff] cursor-pointer h-1.5"
            />
            <button
              type="button"
              disabled={settings.fontSize >= 17}
              onClick={() => patch({ fontSize: Math.min(17, settings.fontSize + 1) })}
              className="p-1.5 rounded-lg bg-[#0c0e14] border border-[#222836] text-slate-300 hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Animations toggle */}
        <div className="flex items-center justify-between gap-3 pt-1 border-t border-[#1e2432]">
          <div>
            <div className="text-[12px] text-slate-200">Smooth animations</div>
            <div className="text-[10.5px] text-slate-500">
              Message entrance reveal &amp; streaming cursor pulse
            </div>
          </div>
          <button
            type="button"
            onClick={() => patch({ animations: !settings.animations })}
            className={`relative w-9 h-5 rounded-full transition-colors cursor-pointer ${
              settings.animations ? "bg-[#5b8cff]" : "bg-[#232a3a]"
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                settings.animations ? "translate-x-4" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </div>
    </div>
  );
};
