/** Elapsed time, not a clock: totals may exceed 24 hours. */
export function formatDuration(minutes: number) {
  return (
    String(Math.floor(minutes / 60)).padStart(2, "0") +
    ":" +
    String(minutes % 60).padStart(2, "0")
  );
}
export function parseDuration(value: string): number | null {
  const match = /^(\d{2}):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes > 0 && minutes <= 1440 ? minutes : null;
}
