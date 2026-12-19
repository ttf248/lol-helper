export function formatMatchDateTime(
  datePart?: string | null,
  timePart?: string | null,
): string {
  return [datePart?.trim(), timePart?.trim()].filter(Boolean).join(" ");
}

export function formatCompactNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "--";
  }
  const abs = Math.abs(value);
  if (abs >= 100_000) return `${Math.round(value / 1000)}K`;
  if (abs >= 10_000) return `${(value / 1000).toFixed(1)}K`;
  return Math.round(value).toLocaleString("zh-CN");
}

export function formatRate(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "--";
  }
  return `${(Math.round(value * 10) / 10).toFixed(1)}%`;
}

export function formatMetric(
  value: number | null | undefined,
  suffix = "",
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "--";
  }
  return `${value.toFixed(1)}${suffix}`;
}
