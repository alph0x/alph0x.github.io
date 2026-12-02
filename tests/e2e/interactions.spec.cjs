/** One real terminal journey; DOM registration negatives run in the fast suite. */
const { test, expect } = require('@playwright/test');
const { observeErrors, realRoom, useFunctionalMouseCapture } = require('./helpers/real-room.cjs');
const mac = { pos: [1.5, 1.5, -0.55], look: [0.773, 0.931, -1.387] };
const botSelector = '#alphgpt-messages > .chat-msg-bot:not(.chat-typing)';

test('AlphGPT terminal answers a command', { tag: '@desktop' }, async ({ page }, testInfo) => {
  test.setTimeout(125000);
  const errors = observeErrors(page);
  const observations = { reply: null, progress: null, responseBaseline: null };
  try {
    const input = page.locator('#alphgpt-input');
    await test.step('Prepare room and aim at terminal', async () => {
      await realRoom(page, 'domcontentloaded');
      await useFunctionalMouseCapture(page);
      // Click the real Start button. Mouse capture and camera pose are setup here.
      await page.locator('#start-btn').click();
      await expect(page.locator('#start-screen')).toBeHidden();
      const aimed = await page.evaluate(({ pos, look }) => {
        const camera = window.__camera;
        // Keep the player pose aligned because the real movement loop owns camera position after entry.
        Object.assign(window.__game.worldState.player.position, { x: pos[0], y: pos[1], z: pos[2] });
        camera.position.set(...pos);
        camera.lookAt(...look);
        camera.updateMatrixWorld(true);
        window.__game.interaction.updatePrompt();
        const prompt = document.querySelector('#prompt');
        const target = document.activeElement;
        return {
          prompt: prompt?.classList.contains('active') ? prompt.textContent : null,
          canPressE: !['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName) && !target?.isContentEditable,
        };
      }, mac);
      expect(aimed.prompt).toBe('[E] MACBOOK');
      expect(aimed.canPressE).toBe(true);
    }, { timeout: 60000 });

    const before = await test.step('Open terminal through E and zoom', async () => {
      await page.keyboard.press('e');
      await page.waitForSelector('#panel-alphgpt.active.terminal-mode', { timeout: 30000 });
      await input.waitFor({ state: 'visible', timeout: 30000 });
      await expect(input).toBeEnabled({ timeout: 30000 });
      const snapshot = await page.evaluate(selector => ({
        camera: window.__camera.position.toArray(), before: document.querySelectorAll(selector).length,
      }), botSelector);
      expect(snapshot.camera, 'terminal zoom moved the camera').not.toEqual(mac.pos);
      await expect(page.locator('#start-screen')).toBeHidden();
      return snapshot.before;
    }, { timeout: 30000 });

    await test.step('Send help', async () => {
      await input.fill('help', { timeout: 15000 });
      await input.press('Enter', { timeout: 5000 });
    }, { timeout: 20000 });

    await test.step('Fresh command reply and natural rendering share ten seconds', async () => {
      // One poll and deadline, with independent last observations for content and progress.
      await expect.poll(async () => {
        const sample = await page.evaluate(({ selector, before }) => {
          const fresh = [...document.querySelectorAll(selector)].slice(before);
          const bodies = fresh.map(node => node.lastElementChild?.textContent ?? '');
          return { bodies, frame: window.__game.renderer.info.render.frame, prevTime: window.__game.prevTime };
        }, { selector: botSelector, before });
        observations.reply = {
          bodies: sample.bodies,
          correct: sample.bodies.some(body => /^\s*help\b/im.test(body)
            && /^\s*clear\b/im.test(body) && /^\s*exit\b/im.test(body)),
        };
        if (!observations.responseBaseline) observations.responseBaseline = { frame: sample.frame, prevTime: sample.prevTime };
        observations.progress = {
          frame: sample.frame, prevTime: sample.prevTime,
          advanced: sample.frame > observations.responseBaseline.frame && sample.prevTime > observations.responseBaseline.prevTime,
        };
        return observations.reply.correct && observations.progress.advanced;
      }, { timeout: 10000, message: 'fresh help/clear/exit body and advancing natural renderer/game clock' }).toBe(true);
    }, { timeout: 10000 });

    await test.step('Escape closes the terminal without restoring the start screen', async () => {
      await input.press('Escape');
      await expect(page.locator('.info-panel.active')).toHaveCount(0);
      expect(await page.evaluate(() => window.__game.worldState.ui.isPanelOpen)).toBe(false);
      await expect(page.locator('#start-screen')).toBeHidden();
    });
    expect(errors).toEqual([]);
  } finally {
    console.log('[terminal-observations]', JSON.stringify(observations));
    await testInfo.attach('terminal-observations', { body: JSON.stringify({ ...observations, errors }), contentType: 'application/json' });
  }
});
