/** Real editor mode switching on desktop and mobile. Wheel integration is covered by the camera DOM test. */
const { test, expect } = require('@playwright/test');
const { observeErrors } = require('./helpers/real-room.cjs');

test.setTimeout(process.env.CI ? 180000 : 60000);
test('loads and toggles 3D/top view', { tag: ['@desktop', '@mobile'] }, async ({ page }) => {
  const errors = observeErrors(page);
  await page.goto('/editor.html');
  const canvas = page.locator('#canvas-wrap > canvas');
  await canvas.waitFor({ state: 'visible', timeout: 8000 });
  const viewButton = page.locator('#btnViewMode');
  await expect(viewButton).toBeVisible();
  await expect(viewButton).toContainText('3D View');
  await viewButton.click();
  await page.waitForFunction(() => window.__editorState.viewMode === '3d');
  await expect(viewButton).toContainText('Top View');
  await expect(canvas).toBeVisible();
  await viewButton.click();
  await page.waitForFunction(() => window.__editorState.viewMode === 'top');
  await expect(viewButton).toContainText('3D View');
  await expect(canvas).toBeVisible();
  expect(errors).toEqual([]);
});
