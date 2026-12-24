import React from "react";
import {
  Cpu,
  HardDrive,
  RefreshCw,
  Zap,
  Database,
  Server,
  Radio,
  CheckCircle2,
  XCircle,
} from "lucide-react";
import { TelemetrySnapshot } from "../lib/types";

interface TelemetryPanelProps {
  telemetry: TelemetrySnapshot | null;
  loading: boolean;
  onRefresh: () => void;
}

const MeterBar: React.FC<{ pct: number; colorClass: string }> = ({ pct, colorClass }) => (
  <div className="w-full h-1.5 rounded-full bg-elevated overflow-hidden">
    <div
      className={`h-full rounded-full transition-all duration-300 ${colorClass}`}
      style={{ width: `${Math.min(100, Math.max(2, pct))}%` }}
    />
  </div>
);

export const TelemetryPanel: React.FC<TelemetryPanelProps> = ({
  telemetry,
  loading,
  onRefresh,
}) => {
  if (!telemetry) {
    return (
      <div className="p-6 text-center text-[12.5px] text-ink-3">
        Loading system telemetry...
      </div>
    );
  }

  const vramPct =
    telemetry.gpu.vramUsedMb && telemetry.gpu.vramTotalMb
      ? Math.round((telemetry.gpu.vramUsedMb / telemetry.gpu.vramTotalMb) * 100)
      : 0;
  const ramPct = telemetry.host.ramTotalGb
    ? Math.round((telemetry.host.ramUsedGb / telemetry.host.ramTotalGb) * 100)
    : 0;

  return (
    <div className="h-full overflow-y-auto p-3 space-y-3">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-[12.5px] font-semibold text-zinc-100">
            {telemetry.host.hostname}
          </div>
          <div className="font-mono text-meta text-ink-3">
            {telemetry.host.platform} · {telemetry.host.cpuCount} threads
          </div>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-surface hover:bg-active border border-line-medium text-meta text-zinc-300 cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* GPU Card */}
      <div className="p-3 rounded-xl bg-surface border border-line-medium space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[12px] font-semibold text-zinc-100">
            <Cpu className="w-3.5 h-3.5 text-accent-bright" />
            {telemetry.gpu.name}
          </span>
          <span className="font-mono text-meta text-ink-2">
            {telemetry.gpu.utilizationPct !== null ? `${telemetry.gpu.utilizationPct}%` : "idle"}
          </span>
        </div>

        {telemetry.gpu.utilizationPct !== null && (
          <div className="space-y-1">
            <div className="flex justify-between text-meta text-ink-2">
              <span>GPU 3D/Compute</span>
              <span className="font-mono">{telemetry.gpu.utilizationPct}%</span>
            </div>
            <MeterBar pct={telemetry.gpu.utilizationPct} colorClass="bg-accent" />
          </div>
        )}

        <div className="space-y-1">
          <div className="flex justify-between text-meta text-ink-2">
            <span>Dedicated VRAM</span>
            <span className="font-mono">
              {telemetry.gpu.vramUsedMb !== null
                ? `${(telemetry.gpu.vramUsedMb / 1024).toFixed(1)} / ${(
                    (telemetry.gpu.vramTotalMb || 16384) / 1024
                  ).toFixed(0)} GB`
                : `${((telemetry.gpu.vramTotalMb || 16384) / 1024).toFixed(0)} GB Total`}
            </span>
          </div>
          <MeterBar
            pct={vramPct}
            colorClass={vramPct > 85 ? "bg-err" : vramPct > 65 ? "bg-warn" : "bg-ok"}
          />
        </div>

        <div className="space-y-1 pt-1 border-t border-line">
          <div className="flex justify-between text-meta text-ink-2">
            <span className="flex items-center gap-1">
              <HardDrive className="w-3 h-3" /> System RAM
            </span>
            <span className="font-mono">
              {telemetry.host.ramUsedGb} / {telemetry.host.ramTotalGb} GB
            </span>
          </div>
          <MeterBar pct={ramPct} colorClass="bg-zinc-400" />
        </div>
      </div>

      {/* Local Backends */}
      <div className="p-3 rounded-xl bg-surface border border-line-medium space-y-2">
        <div className="text-meta font-medium text-ink-3">
          Local Runtimes
        </div>
        <div className="flex items-center justify-between text-[12px]">
          <span className="text-zinc-200">Local LLM server (:1234)</span>
          <span className="inline-flex items-center gap-1 font-mono text-meta">
            {telemetry.lmStudio.online ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-ok" />
                <span className="text-ok">Online</span>
              </>
            ) : (
              <>
                <XCircle className="w-3.5 h-3.5 text-ink-3" />
                <span className="text-ink-3">Offline</span>
              </>
            )}
          </span>
        </div>

        {telemetry.lmStudio.loadedModels.length > 0 && (
          <div className="space-y-1 pt-1">
            {telemetry.lmStudio.loadedModels.map((m) => (
              <div
                key={m.id}
                className="px-2 py-1 rounded bg-panel border border-line font-mono text-meta text-ink-2 truncate"
              >
                ● {m.id}
                {m.contextLength ? ` · ${Math.round(m.contextLength / 1024)}K` : ""}
              </div>
            ))}
          </div>
        )}

        {telemetry.host.studioUrlTailscale && (
          <div className="flex items-center justify-between text-[11.5px] pt-1 border-t border-line">
            <span className="flex items-center gap-1.5 text-ink-2">
              <Radio className="w-3.5 h-3.5 text-ink-3" /> Remote access URL
            </span>
            <span className="font-mono text-zinc-200">
              {telemetry.host.studioUrlTailscale.replace(/^https?:\/\//, "")}
            </span>
          </div>
        )}
      </div>

      {/* RTK & Context-Mode Token Savings (shown only when installed) */}
      {(telemetry.rtk.available || telemetry.contextMode.available) && (
        <div className="p-3 rounded-xl bg-surface border border-line-medium space-y-2.5">
          <div className="flex items-center gap-1.5 text-meta font-medium text-ink-3">
            <Zap className="w-3.5 h-3.5 text-ink-3" /> Token Efficiency
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="p-2 rounded-lg bg-panel border border-line">
              <div className="text-meta text-ink-3">RTK Auto-Filter</div>
              <div className="mt-0.5 font-mono text-[13px] font-semibold text-ink">
                {telemetry.rtk.savedPct || (telemetry.rtk.available ? "Active" : "N/A")}
              </div>
              {telemetry.rtk.savedTokens && (
                <div className="font-mono text-caption text-ink-3">
                  {telemetry.rtk.savedTokens} saved
                </div>
              )}
            </div>
            <div className="p-2 rounded-lg bg-panel border border-line">
              <div className="text-meta text-ink-3 flex items-center gap-1">
                <Database className="w-3 h-3 text-zinc-300" /> Context-Mode
              </div>
              <div className="mt-0.5 font-mono text-[13px] font-semibold text-zinc-200">
                {telemetry.contextMode.available ? `${telemetry.contextMode.dbCount} DBs` : "Ready"}
              </div>
              <div className="font-mono text-caption text-ink-3">
                {telemetry.contextMode.totalKb} KB indexed
              </div>
            </div>
          </div>

          {telemetry.rtk.summary && (
            <pre className="p-2 rounded-lg bg-canvas border border-line font-mono text-meta text-ink-2 whitespace-pre-wrap max-h-32 overflow-y-auto">
              {telemetry.rtk.summary}
            </pre>
          )}
        </div>
      )}

      {/* Queue Status */}
      {telemetry.queue.available && (
        <div className="p-3 rounded-xl bg-surface border border-line-medium space-y-1.5">
          <div className="flex items-center justify-between text-meta font-medium text-ink-3">
            <span className="flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-zinc-300" /> Background Queue
            </span>
            <span className="font-mono text-zinc-300">{telemetry.queue.pendingCount} pending</span>
          </div>
          {telemetry.queue.lastJob && (
            <div className="text-meta font-mono text-ink-2 truncate">
              Last: {telemetry.queue.lastJob.file || "job"} (exit {telemetry.queue.lastJob.exitCode ?? 0})
            </div>
          )}
        </div>
      )}
    </div>
  );
};
