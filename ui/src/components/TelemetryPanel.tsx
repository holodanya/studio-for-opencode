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
  <div className="w-full h-1.5 rounded-full bg-[#1e2330] overflow-hidden">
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
      <div className="p-6 text-center text-[12.5px] text-slate-500">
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
          <div className="text-[12.5px] font-semibold text-slate-100">
            {telemetry.host.hostname}
          </div>
          <div className="font-mono text-[10.5px] text-slate-500">
            {telemetry.host.platform} · {telemetry.host.cpuCount} threads
          </div>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#161b26] hover:bg-[#1f2636] border border-[#242c3d] text-[11px] text-slate-300 cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* GPU Card */}
      <div className="p-3 rounded-xl bg-[#131720] border border-[#202635] space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[12px] font-semibold text-slate-100">
            <Cpu className="w-3.5 h-3.5 text-[#7aa2ff]" />
            {telemetry.gpu.name}
          </span>
          <span className="font-mono text-[11px] text-slate-400">
            {telemetry.gpu.utilizationPct !== null ? `${telemetry.gpu.utilizationPct}%` : "idle"}
          </span>
        </div>

        {telemetry.gpu.utilizationPct !== null && (
          <div className="space-y-1">
            <div className="flex justify-between text-[11px] text-slate-400">
              <span>GPU 3D/Compute</span>
              <span className="font-mono">{telemetry.gpu.utilizationPct}%</span>
            </div>
            <MeterBar pct={telemetry.gpu.utilizationPct} colorClass="bg-[#5b8cff]" />
          </div>
        )}

        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-slate-400">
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
            colorClass={vramPct > 85 ? "bg-rose-500" : vramPct > 65 ? "bg-amber-400" : "bg-emerald-400"}
          />
        </div>

        <div className="space-y-1 pt-1 border-t border-[#1e2432]">
          <div className="flex justify-between text-[11px] text-slate-400">
            <span className="flex items-center gap-1">
              <HardDrive className="w-3 h-3" /> System RAM
            </span>
            <span className="font-mono">
              {telemetry.host.ramUsedGb} / {telemetry.host.ramTotalGb} GB
            </span>
          </div>
          <MeterBar pct={ramPct} colorClass="bg-sky-400" />
        </div>
      </div>

      {/* Local Backends */}
      <div className="p-3 rounded-xl bg-[#131720] border border-[#202635] space-y-2">
        <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
          Local Runtimes
        </div>
        <div className="flex items-center justify-between text-[12px]">
          <span className="text-slate-200">LM Studio (:1234)</span>
          <span className="inline-flex items-center gap-1 font-mono text-[11px]">
            {telemetry.lmStudio.online ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-400">Online</span>
              </>
            ) : (
              <>
                <XCircle className="w-3.5 h-3.5 text-slate-500" />
                <span className="text-slate-500">Offline</span>
              </>
            )}
          </span>
        </div>

        {telemetry.lmStudio.loadedModels.length > 0 && (
          <div className="space-y-1 pt-1">
            {telemetry.lmStudio.loadedModels.map((m) => (
              <div
                key={m.id}
                className="px-2 py-1 rounded bg-[#0d1017] border border-[#1d2330] font-mono text-[11px] text-emerald-300 truncate"
              >
                ● {m.id}
                {m.contextLength ? ` · ${Math.round(m.contextLength / 1024)}K` : ""}
              </div>
            ))}
          </div>
        )}

        {telemetry.host.studioUrlTailscale && (
          <div className="flex items-center justify-between text-[11.5px] pt-1 border-t border-[#1e2432]">
            <span className="flex items-center gap-1.5 text-slate-400">
              <Radio className="w-3.5 h-3.5 text-emerald-400" /> Remote Tailscale URL
            </span>
            <span className="font-mono text-slate-200">
              {telemetry.host.studioUrlTailscale.replace(/^https?:\/\//, "")}
            </span>
          </div>
        )}
      </div>

      {/* RTK & Context-Mode Token Savings (shown only when installed) */}
      {(telemetry.rtk.available || telemetry.contextMode.available) && (
        <div className="p-3 rounded-xl bg-[#131720] border border-[#202635] space-y-2.5">
          <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-semibold text-slate-500">
            <Zap className="w-3.5 h-3.5 text-amber-400" /> Token Efficiency
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="p-2 rounded-lg bg-[#0d1017] border border-[#1e2432]">
              <div className="text-[10.5px] text-slate-500">RTK Auto-Filter</div>
              <div className="mt-0.5 font-mono text-[13px] font-semibold text-amber-300">
                {telemetry.rtk.savedPct || (telemetry.rtk.available ? "Active" : "N/A")}
              </div>
              {telemetry.rtk.savedTokens && (
                <div className="font-mono text-[10px] text-slate-500">
                  {telemetry.rtk.savedTokens} saved
                </div>
              )}
            </div>
            <div className="p-2 rounded-lg bg-[#0d1017] border border-[#1e2432]">
              <div className="text-[10.5px] text-slate-500 flex items-center gap-1">
                <Database className="w-3 h-3 text-violet-400" /> Context-Mode
              </div>
              <div className="mt-0.5 font-mono text-[13px] font-semibold text-violet-300">
                {telemetry.contextMode.available ? `${telemetry.contextMode.dbCount} DBs` : "Ready"}
              </div>
              <div className="font-mono text-[10px] text-slate-500">
                {telemetry.contextMode.totalKb} KB indexed
              </div>
            </div>
          </div>

          {telemetry.rtk.summary && (
            <pre className="p-2 rounded-lg bg-[#0a0c11] border border-[#1b202d] font-mono text-[10.5px] text-slate-400 whitespace-pre-wrap max-h-32 overflow-y-auto">
              {telemetry.rtk.summary}
            </pre>
          )}
        </div>
      )}

      {/* Queue Status */}
      {telemetry.queue.available && (
        <div className="p-3 rounded-xl bg-[#131720] border border-[#202635] space-y-1.5">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider font-semibold text-slate-500">
            <span className="flex items-center gap-1.5">
              <Server className="w-3.5 h-3.5 text-sky-400" /> AI-CommandRunner Queue
            </span>
            <span className="font-mono text-slate-300">{telemetry.queue.pendingCount} pending</span>
          </div>
          {telemetry.queue.lastJob && (
            <div className="text-[11px] font-mono text-slate-400 truncate">
              Last: {telemetry.queue.lastJob.file || "job"} (exit {telemetry.queue.lastJob.exitCode ?? 0})
            </div>
          )}
        </div>
      )}
    </div>
  );
};
