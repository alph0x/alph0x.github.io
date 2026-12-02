/** Real portfolio startup and mobile controls. */
const { test, expect } = require('@playwright/test');
const { observeErrors, realRoom, useFunctionalMouseCapture } = require('./helpers/real-room.cjs');

test.setTimeout(180000);

test('start screen loads and portfolio renders', { tag: '@desktop' }, async ({ page }) => {
  const errors = observeErrors(page);
  // The full load event, real GLB and two natural frames share the original 60s gate.
  await realRoom(page, 'load');
  await useFunctionalMouseCapture(page);
  const startScreen = page.locator('#start-screen');
  await expect(startScreen).toBeVisible();
  await page.locator('#start-btn').click();
  await expect(startScreen).toBeHidden();
  await expect(page.locator('canvas')).toBeVisible();
  await page.waitForFunction(() => window.__scene, { timeout: process.env.CI ? 60000 : 10000 });
  expect(errors).toEqual([]);
});

test('touch controls are visible on mobile landscape', { tag: '@mobile-only' }, async ({ page }) => {
  const errors = observeErrors(page);
  await page.setViewportSize({ width: 851, height: 393 });
  await page.goto('/');
  await page.waitForFunction(() => window.__game !== undefined
    && window.__game.worldState?.room?.interactables?.length > 0);
  await expect(page.locator('canvas')).toBeVisible();
  await expect(page.locator('#touch-controls')).toBeVisible();
  await expect(page.locator('#touch-interact')).toBeVisible();
  expect(errors).toEqual([]);
});
