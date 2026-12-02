const { test, expect } = require('@playwright/test');

// Listen before navigation; every page/console error remains adverse.
function observeErrors(page) {
  const errors = [];
  const capture = error => { errors.push(error); console.log('[browser-error]', JSON.stringify(error)); };
  page.on('pageerror', error => capture({ source: 'pageerror', message: error.message }));
  page.on('console', message => {
    if (message.type() === 'error') capture({ source: 'console', message: message.text() });
  });
  return errors;
}

async function realRoom(page, waitUntil) {
  return test.step(waitUntil === 'load' ? 'Full-load real room startup' : 'DOMContentLoaded and functional real room readiness', async () => {
    const glbStatuses = [];
    const observeModel = response => {
      if (new URL(response.url()).pathname.endsWith('/assets/models/macbook.glb')) glbStatuses.push(response.status());
    };
    page.on('response', observeModel);
    try {
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'webdriver', { get: () => false });
      });
      await page.goto('/', { waitUntil, timeout: 60000 });
      await page.waitForFunction(() => window.__game !== undefined && window.__camera !== undefined
        && window.__game.worldState?.room?.interactables?.length > 0, undefined, { timeout: 60000 });
      const fixture = await page.evaluate(() => {
        const game = window.__game;
        const macBook = game.worldState.room.interactables.find(item => item.type === 'macBook');
        const scene = macBook?.mesh.children[0];
        let meshes = 0;
        scene?.traverse(node => { if (node.isMesh) meshes++; });
        const context = game.renderer.getContext();
        let renderer = { identity: 'unknown', reason: 'WEBGL_debug_renderer_info unavailable' };
        try {
          const extension = context.getExtension('WEBGL_debug_renderer_info');
          if (extension) renderer = {
            identity: context.getParameter(extension.UNMASKED_RENDERER_WEBGL),
            vendor: context.getParameter(extension.UNMASKED_VENDOR_WEBGL),
          };
        } catch (error) { renderer = { identity: 'unknown', reason: String(error) }; }
        return {
          webdriver: navigator.webdriver, panelId: macBook?.panelId,
          rootChildren: macBook?.mesh.children.length, sceneType: scene?.type, meshes,
          composer: !!game.composer, renderer, dpr: window.devicePixelRatio,
          pixelRatio: game.renderer.getPixelRatio(), shadows: game.renderer.shadowMap.enabled,
          heartbeat: { frame: game.renderer.info.render.frame, prevTime: game.prevTime },
        };
      });
      console.log('[real-room]', JSON.stringify({ ...fixture, glbStatuses }));
      expect(glbStatuses, 'real MacBook GLB response').toContain(200);
      expect(fixture.webdriver).toBe(false);
      expect(fixture.panelId).toBe('panel-alphgpt');
      expect(fixture.rootChildren).toBe(1);
      expect(fixture.sceneType).toBe('Group');
      expect(fixture.meshes, 'loaded GLTF scene has rendered meshes').toBeGreaterThan(0);
      expect(fixture.composer, 'desktop effects remain active').toBe(true);
      expect(fixture.shadows).toBe(true);
      expect(fixture.pixelRatio).toBe(Math.min(fixture.dpr, 2));
      await page.waitForFunction(({ frame, prevTime }) => window.__game.renderer.info.render.frame >= frame + 2
        && window.__game.prevTime > prevTime, fixture.heartbeat, { timeout: 60000 });
      return fixture;
    } finally { page.off('response', observeModel); }
  }, { timeout: 60000 });
}
// Functional desktop tests use the real game after entry. Physical mouse capture
// and camera movement are exercised separately in a graphical browser.
async function useFunctionalMouseCapture(page) {
  await page.evaluate(() => {
    const controls = window.__game.controls;
    controls.lock = () => { controls.isLocked = true; };
    controls.unlock = () => { controls.isLocked = false; };
  });
}

module.exports = { observeErrors, realRoom, useFunctionalMouseCapture };
