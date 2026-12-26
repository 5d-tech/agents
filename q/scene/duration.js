/** Millisecond-resolution event timestamps; never invent sub-millisecond precision. */
export function formatDuration(ms, digits = 1) {
  if (!Number.isFinite(ms)) return null;
  const elapsed = Math.max(0, ms);
  // A clock-skewed or abandoned running turn must not read as "66177210s": show hours and days once past an hour (whole-second callers only).
  if (digits === 0 && elapsed >= 3600000) {
    const h = Math.floor(elapsed / 3600000);
    return h >= 24
      ? `${Math.floor(h / 24)}d ${h % 24}h`
      : `${h}h ${String(Math.floor((elapsed % 3600000) / 60000)).padStart(2, "0")}m`;
  }
  return elapsed < 1000
    ? `${Math.floor(elapsed)}ms`
    : `${digits === 0 ? Math.floor(elapsed / 1000) : (elapsed / 1000).toFixed(digits)}s`;
}
