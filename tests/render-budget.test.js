import { describe, it, expect } from 'vitest';
import {
  shouldRender, estimateFrameMs, FLOOR_MS, SKIP_FACTOR, MAX_RENDER_INTERVAL_MS,
} from '../docs/js/domain/render-budget.js';

describe('render budget', () => {
  it('exports the fixed render budget constants', () => {
    expect(FLOOR_MS).toBe(50);
    expect(SKIP_FACTOR).toBe(2);
    expect(MAX_RENDER_INTERVAL_MS).toBe(1500);
  });

  it('always renders when the panel is closed', () => {
    expect(shouldRender(100, 100, 500, false)).toBe(true);
    expect(shouldRender(101, 100, 2000, false)).toBe(true);
  });

  it('renders the first tick even with a panel open', () => {
    expect(shouldRender(0, null, 500, true)).toBe(true);
  });

  it.each([0, 8.3, 16.7, 49.99])('never skips estimates below 50 ms (%s ms)', (estimate) => {
    expect(shouldRender(100, 100, estimate, true)).toBe(true);
    for (let tick = 1; tick <= 10; tick++) {
      expect(shouldRender(100 + tick * estimate, 100 + (tick - 1) * estimate, estimate, true)).toBe(true);
    }
  });

  it.each([50, 400, 500])('skips until three estimated intervals have elapsed (%s ms)', (estimate) => {
    expect(shouldRender(1000, 1000, estimate, true)).toBe(false);
    expect(shouldRender(1000 + 3 * estimate - 0.01, 1000, estimate, true)).toBe(false);
    expect(shouldRender(1000 + 3 * estimate, 1000, estimate, true)).toBe(true);
  });

  it('caps the render interval at 1500 ms for estimates above 500 ms', () => {
    expect(shouldRender(2499.99, 1000, 2000, true)).toBe(false);
    expect(shouldRender(2500, 1000, 2000, true)).toBe(true);
    expect(shouldRender(2501, 1000, 2000, true)).toBe(true);
  });

  it('refreshes the estimate only on the tick immediately after a rendered tick', () => {
    expect(estimateFrameMs(500, 0, 16.7, true)).toBe(500);
    expect(estimateFrameMs(508.3, 0, 500, false)).toBe(500);
    expect(estimateFrameMs(516.6, 0, 500, false)).toBe(500);
    expect(estimateFrameMs(1516.7, 1500, 500, true)).toBeCloseTo(16.7);
    expect(estimateFrameMs(0, null, 0, false)).toBe(0);
    expect(estimateFrameMs(0, null, 0, true)).toBe(0);
  });
});
