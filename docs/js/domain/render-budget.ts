export const FLOOR_MS = 50;
export const SKIP_FACTOR = 2;
export const MAX_RENDER_INTERVAL_MS = 1500;

// Decision: Budget from the interval after a rendered tick, including commit waits.
// / Principle: Leave time for input between costly frames. / Trade-off: Panel
// gating is a UX choice to keep the room fully rendered while explored, not the
// mechanism; open panels permit slower rendering, capped at 1500 ms intervals.
export function shouldRender(
  now: number,
  lastRenderStart: number | null,
  estimatedFrameMs: number,
  isPanelOpen: boolean,
): boolean {
  if (!isPanelOpen || lastRenderStart === null || estimatedFrameMs < FLOOR_MS) return true;
  const elapsed = now - lastRenderStart;
  return elapsed >= MAX_RENDER_INTERVAL_MS || elapsed >= (1 + SKIP_FACTOR) * estimatedFrameMs;
}

export function estimateFrameMs(
  now: number,
  lastRenderStart: number | null,
  estimatedFrameMs: number,
  previousTickRendered: boolean,
): number {
  return previousTickRendered && lastRenderStart !== null
    ? now - lastRenderStart
    : estimatedFrameMs;
}
