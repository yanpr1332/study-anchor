/** Bound user-configurable focus length before it reaches the timer or IPC. */
export function parseFocusMinutes(value: string): number | null {
  if (!/^[1-9][0-9]{0,2}$/.test(value)) return null;
  const minutes = Number(value);
  return minutes >= 1 && minutes <= 180 ? minutes : null;
}

/** Keep milliseconds between pause/resume; round only for display and persistence. */
export function focusBudgetLeft(deadline: number, now: number, segmentBudget: number): number {
  return Math.max(0, Math.min(segmentBudget, deadline - now));
}

/** The native guard accepts only whole seconds, but cannot extend the timer. */
export function focusSegmentDeadline(
  now: number, budget: number, nativeEnd?: number, requestedSeconds?: number,
): number {
  if (!(nativeEnd !== undefined && Number.isFinite(nativeEnd) && requestedSeconds !== undefined))
    return now + budget;
  return Math.min(nativeEnd, nativeEnd - requestedSeconds * 1000 + budget);
}
