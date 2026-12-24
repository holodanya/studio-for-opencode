import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Brain, Minimize2, Sparkles } from "lucide-react";
import {
  AutoCompactSettings,
  OcProviderCatalog,
  SelectedModel,
} from "../lib/types";
import {
  ContextTokenBreakdown,
  resolveActiveVariant,
  resolveSupportedVariants,
} from "../lib/contextMetrics";

const AUTO_COMPACT_PRESETS = [10, 25, 40, 60, 80];

function formatK(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

interface ContextReasoningPillProps {
  catalog: OcProviderCatalog | null;
  selectedModel: SelectedModel | null;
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
  compactLayout?: boolean;
}

export const ContextReasoningPill: React.FC<ContextReasoningPillProps> = ({
  catalog,
  selectedModel,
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
  compactLayout = false,
}) => {
  const [compactOpen, setCompactOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number }>({
    top: 52,
    left: 12,
  });

  useEffect(() => {
    if (!compactOpen) return;
    const updatePos = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = 304;
      const left = Math.max(12, Math.min(window.innerWidth - width - 12, rect.right - width));
      setPopoverPos({ top: rect.bottom + 8, left });
    };
    updatePos();
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!triggerRef.current?.contains(target) && !popoverRef.current?.contains(target)) {
        setCompactOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCompactOpen(false);
    };
    window.addEventListener("resize", updatePos);
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", updatePos);
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [compactOpen]);

  const exactPct = contextLimit > 0 ? Math.min(100, (contextUsed / contextLimit) * 100) : 0;
  const pct = Math.round(exactPct);
  const thresholdTokens =
    contextLimit > 0 ? Math.round((contextLimit * autoCompact.thresholdPct) / 100) : 0;

  const activeModelMeta = useMemo(() => {
    if (!catalog || !selectedModel) return null;
    const prov = catalog.all.find((p) => p.id === selectedModel.providerID);
    return prov?.models?.[selectedModel.modelID] || null;
  }, [catalog, selectedModel]);

  const supportedVariants = useMemo(
    () => resolveSupportedVariants(activeModelMeta),
    [activeModelMeta]
  );

  const isBinaryThinking =
    supportedVariants.length === 2 &&
    supportedVariants.includes("on") &&
    supportedVariants.includes("off");

  const supportsReasoning = Boolean(
    supportedVariants.length > 0 || activeModelMeta?.capabilities?.reasoning
  );

  const activeVariant = useMemo(
    () => resolveActiveVariant(supportedVariants, reasoningEffort),
    [supportedVariants, reasoningEffort]
  );

  const contextTooltip = useMemo(() => {
    if (isPostCompaction) {
      return `Compacted summary (~${formatK(contextUsed)} tok${
        compactionFromTokens > 0 ? `, from ${formatK(compactionFromTokens)}` : ""
      }) · Click to configure Auto-Compact`;
    }
    if (contextBreakdown) {
      const parts = [
        `Context: ${contextUsed.toLocaleString()}${
          contextLimit ? ` / ${contextLimit.toLocaleString()} (${exactPct.toFixed(1)}%)` : " tokens"
        }`,
        `in ${formatK(contextBreakdown.input)}`,
      ];
      if (contextBreakdown.cacheRead > 0) parts.push(`cached ${formatK(contextBreakdown.cacheRead)}`);
      if (contextBreakdown.output > 0) parts.push(`out ${formatK(contextBreakdown.output)}`);
      if (contextBreakdown.reasoning > 0) parts.push(`think ${formatK(contextBreakdown.reasoning)}`);
      if (autoCompact.enabled) parts.push(`Auto-Compact ${autoCompact.thresholdPct}%`);
      return `${parts.join(" · ")} · Click to configure Auto-Compact`;
    }
    return contextLimit
      ? `Context: 0 / ${contextLimit.toLocaleString()} · Click to configure Auto-Compact`
      : "Click to configure Auto-Compact";
  }, [
    isPostCompaction,
    compactionFromTokens,
    contextBreakdown,
    contextUsed,
    contextLimit,
    exactPct,
    autoCompact.enabled,
    autoCompact.thresholdPct,
  ]);

  return (
    <div
      className={`flex items-center rounded-lg border border-line shrink-0 whitespace-nowrap ${
        compactLayout
          ? "h-6 gap-1 px-1.5"
          : "hidden @[690px]:flex h-7 gap-1.5 px-2"
      }`}
    >
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setCompactOpen((v) => !v)}
        className={`flex items-center gap-1 rounded-lg px-1 -mx-0.5 py-0.5 transition-colors cursor-pointer ${
          compactOpen ? "bg-white/[0.08]" : "hover:bg-white/[0.05]"
        }`}
        title={contextTooltip}
      >
        <div
          className={`relative h-1 rounded-full bg-white/10 overflow-hidden shrink-0 ${
            compactLayout ? "hidden @[640px]:block w-10" : "hidden @[1180px]:block w-12"
          }`}
        >
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              isPostCompaction
                ? "bg-ok"
                : pct > 80
                  ? "bg-err"
                  : pct > 60
                    ? "bg-warn"
                    : "bg-accent"
            } ${isBusy && contextUsed > 0 ? "animate-pulse" : ""}`}
            style={{ width: `${contextUsed > 0 ? Math.max(5, pct) : 0}%` }}
          />
          {autoCompact.enabled && (
            <div
              className="absolute top-0 bottom-0 w-px bg-ink-2"
              style={{ left: `${autoCompact.thresholdPct}%` }}
            />
          )}
        </div>
        <span
          className={`font-mono tabular-nums text-meta ${
            isPostCompaction ? "text-ok" : "text-ink-2"
          }`}
        >
          {isPostCompaction ? `~${formatK(contextUsed)}` : formatK(contextUsed)}
          {contextLimit ? (
            <span className={compactLayout ? "hidden @[520px]:inline" : "hidden @[1000px]:inline"}>
              /{formatK(contextLimit)}
            </span>
          ) : (
            ""
          )}
        </span>
        {autoCompact.enabled && (
          <span
            className={`font-mono text-meta tabular-nums text-ink-4 ${
              compactLayout ? "hidden @[440px]:inline" : "hidden @[700px]:inline"
            }`}
          >
            {autoCompact.thresholdPct}%
          </span>
        )}
      </button>

      {compactOpen &&
        createPortal(
          <div
            ref={popoverRef}
            style={{ top: popoverPos.top, left: popoverPos.left, width: 304 }}
            className="fixed z-[120] max-h-[calc(100vh-24px)] overflow-y-auto rounded-2xl bg-surface border border-line-medium shadow-2xl p-3.5 text-zinc-200 app-no-drag"
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-zinc-100">
                <Sparkles className="w-3.5 h-3.5 text-ink-3" />
                <span>Context &amp; Auto-Compact</span>
              </div>
              <span className="font-mono text-meta text-ink-2 tabular-nums">
                {contextLimit > 0 ? `${exactPct.toFixed(1)}%` : "—"}
              </span>
            </div>

            <div className="relative h-2 rounded-full bg-elevated overflow-hidden mb-2">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  isPostCompaction
                    ? "bg-ok"
                    : pct > 80
                      ? "bg-err"
                      : pct > 60
                        ? "bg-warn"
                        : "bg-accent"
                }`}
                style={{ width: `${contextUsed > 0 ? Math.max(3, exactPct) : 0}%` }}
              />
              {autoCompact.enabled && (
                <div
                  className="absolute top-0 bottom-0 w-px bg-ink-2"
                  style={{ left: `${autoCompact.thresholdPct}%` }}
                />
              )}
            </div>

            <div className="flex items-center justify-between text-meta font-mono text-ink-2 mb-2.5">
              <span>
                {isPostCompaction ? `~${contextUsed.toLocaleString()}` : contextUsed.toLocaleString()}{" "}
                {contextLimit ? `/ ${contextLimit.toLocaleString()}` : "tok"}
              </span>
              {isPostCompaction && compactionFromTokens > 0 && (
                <span className="text-ok">
                  compressed from {formatK(compactionFromTokens)}
                </span>
              )}
            </div>

            {!isPostCompaction && contextBreakdown && (
              <div className="grid grid-cols-2 gap-1.5 mb-3 text-meta font-mono text-ink-2 bg-panel border border-line-medium rounded-xl p-2">
                <div>
                  in: <span className="text-zinc-200">{formatK(contextBreakdown.input)}</span>
                </div>
                <div>
                  cached:{" "}
                  <span className="text-zinc-200">{formatK(contextBreakdown.cacheRead)}</span>
                </div>
                <div>
                  out: <span className="text-zinc-200">{formatK(contextBreakdown.output)}</span>
                </div>
                <div>
                  think:{" "}
                  <span className="text-zinc-200">{formatK(contextBreakdown.reasoning)}</span>
                </div>
              </div>
            )}

            <div className="border-t border-line-medium pt-2.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-zinc-100">Auto-Compact</div>
                  <div
                    className="text-meta text-ink-2 truncate"
                    title={
                      selectedModel
                        ? `Saved independently for ${selectedModel.providerID}/${selectedModel.modelID}`
                        : "Saved independently per model"
                    }
                  >
                    {selectedModel
                      ? `Per model · ${selectedModel.modelID}`
                      : "Deep summary at threshold (per model)"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onChangeAutoCompact({
                      ...autoCompact,
                      enabled: !autoCompact.enabled,
                    })
                  }
                  className={`relative w-9 h-5 rounded-full transition-colors cursor-pointer ${
                    autoCompact.enabled ? "bg-accent" : "bg-active"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                      autoCompact.enabled ? "translate-x-4" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              <div className={autoCompact.enabled ? "" : "opacity-55"}>
                <div className="flex items-center justify-between text-meta mb-1">
                  <span className="text-ink-2">Trigger threshold</span>
                  <span className="font-mono text-ink font-medium tabular-nums">
                    {autoCompact.thresholdPct}%
                    {thresholdTokens > 0 ? ` (~${formatK(thresholdTokens)})` : ""}
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={90}
                  step={5}
                  value={autoCompact.thresholdPct}
                  onChange={(e) =>
                    onChangeAutoCompact({
                      enabled: true,
                      thresholdPct: Number(e.target.value),
                    })
                  }
                  className="w-full accent-accent cursor-pointer h-1.5"
                />
                <div className="flex items-center justify-between gap-1 mt-1.5">
                  {AUTO_COMPACT_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => onChangeAutoCompact({ enabled: true, thresholdPct: preset })}
                      className={`flex-1 py-0.5 rounded-lg font-mono text-meta border transition-colors cursor-pointer ${
                        autoCompact.enabled && autoCompact.thresholdPct === preset
                          ? "bg-active border-line-strong text-ink"
                          : "bg-panel border-line-medium text-ink-2 hover:text-zinc-200"
                      }`}
                    >
                      {preset}%
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                disabled={!canCompact || isBusy || contextUsed === 0}
                onClick={() => {
                  setCompactOpen(false);
                  onCompact();
                }}
                className="w-full flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl bg-elevated hover:bg-active border border-line-strong text-[12px] font-medium text-zinc-100 disabled:opacity-40 transition-colors cursor-pointer"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Compact Now</span>
              </button>
            </div>
          </div>,
          document.body
        )}

      {isBinaryThinking ? (
        <div
          className="flex items-center gap-1 pl-1.5 ml-0.5 border-l border-line"
          title={`Thinking toggle for ${selectedModel?.modelID} (On / Off)`}
        >
          <Brain className="w-3.5 h-3.5 text-ink-3 shrink-0" />
          <div className="flex items-center rounded-md bg-canvas p-0.5 border border-line-medium">
            <button
              type="button"
              onClick={() => onSelectEffort("off")}
              className={`px-1.5 py-0.2 rounded text-meta font-mono transition-colors cursor-pointer ${
                activeVariant === "off"
                  ? "bg-active text-zinc-200"
                  : "text-ink-3 hover:text-zinc-300"
              }`}
            >
              Off
            </button>
            <button
              type="button"
              onClick={() => onSelectEffort("on")}
              className={`px-1.5 py-0.2 rounded text-meta font-mono transition-colors cursor-pointer ${
                activeVariant === "on"
                  ? "bg-active text-zinc-200"
                  : "text-ink-3 hover:text-zinc-300"
              }`}
            >
              On
            </button>
          </div>
        </div>
      ) : supportedVariants.length > 0 && activeVariant ? (
        <div
          className="flex items-center gap-1 pl-1.5 ml-0.5 border-l border-line"
          title={`Reasoning effort for ${selectedModel?.modelID}: ${supportedVariants.join(" / ")}`}
        >
          <Brain
            className={`w-3.5 h-3.5 text-ink-3 shrink-0 ${
              compactLayout ? "hidden @[460px]:block" : ""
            }`}
          />
          <select
            value={activeVariant}
            onChange={(e) => onSelectEffort(e.target.value)}
            className="max-w-[84px] bg-transparent font-mono text-zinc-200 focus:outline-none cursor-pointer text-meta"
          >
            {supportedVariants.map((v) => (
              <option key={v} value={v} className="bg-surface text-zinc-100">
                {v}
              </option>
            ))}
          </select>
        </div>
      ) : supportsReasoning ? (
        <div
          className="flex items-center gap-1 pl-1.5 ml-0.5 border-l border-line"
          title="This model has built-in thinking"
        >
          <Brain className="w-3.5 h-3.5 text-ink-3 shrink-0" />
          <span className="font-mono text-meta text-zinc-200/85">Thinking</span>
        </div>
      ) : null}

      {canCompact && contextUsed > 0 && (
        <button
          type="button"
          disabled={isBusy}
          onClick={onCompact}
          title="Compact / summarize session context"
          className={`${
            compactLayout ? "hidden @[600px]:inline-flex" : "hidden @[520px]:inline-flex"
          } items-center pl-1 text-ink-2 hover:text-white disabled:opacity-40 cursor-pointer`}
        >
          <Minimize2 className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
};
