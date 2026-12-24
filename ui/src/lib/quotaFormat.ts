export function formatUsedPercent(percentUsed: number): string {
  if (!Number.isFinite(percentUsed) || percentUsed <= 0) return "0%";
  if (percentUsed < 1) return "<1%";
  return `${Math.round(percentUsed)}%`;
}
