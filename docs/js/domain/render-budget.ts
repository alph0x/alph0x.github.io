export const FLOOR_MS = 50;
export const SKIP_FACTOR = 2;
export const MAX_RENDER_INTERVAL_MS = 1500;

// Decision: Budget from peak tick intervals over a complete render cycle.
// / Principle: Include deferred commit waits without letting an early fast tick
// erase them. / Trade-off: A slow cycle can gate the following cycle even after
// costs recover; exploration bypasses the budget and fast cycles restore cadence.
export function shouldRender(
  now: number,
  lastRenderStart: number | null,
  estimatedFrameMs: number,
  isEligible: boolean,
): boolean {
  if (!isEligible || lastRenderStart === null || estimatedFrameMs < FLOOR_MS) return true;
  const elapsed = now - lastRenderStart;
  return elapsed >= MAX_RENDER_INTERVAL_MS || elapsed >= (1 + SKIP_FACTOR) * estimatedFrameMs;
}

export function estimateFrameMs(
  now: number,
  previousTickTime: number | null,
  cycleFrameMs: number,
): number {
  return previousTickTime === null
    ? cycleFrameMs
    : Math.max(cycleFrameMs, now - previousTickTime);
}
