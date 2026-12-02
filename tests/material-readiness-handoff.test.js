import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { loadPbrSet } from '../docs/js/assets/pbr.js';
import { ScreenReflections } from '../docs/js/systems/screen-reflections.js';
import { texWall, texTerminal } from '../docs/js/assets/textures.js';
import { FurnitureRegistry } from '../docs/js/furniture/registry.js';
import '../docs/js/furniture/builders/desk.js';

function controlledLoader(immediate) {
  const requests = [];
  vi.spyOn(THREE.TextureLoader.prototype, 'load').mockImplementation(function (
    url, onLoad, _onProgress, onError,
  ) {
    const texture = new THREE.Texture();
    const notifications = [];
    const request = {
      url, texture, notifications,
      complete() {
        texture.image = { width: 1024, height: 1024, complete: true };
        texture.needsUpdate = true;
        onLoad?.(texture);
        notifications.push('end');
      },
      fail(error) {
        onError?.(error);
        // ImageLoader must be able to continue to its manager notifications.
        notifications.push('error', 'end');
      },
    };
    requests.push(request);
    immediate?.(request);
    return texture;
  });
  return requests;
}

function mesh(material) {
  return new THREE.Mesh(new THREE.BoxGeometry(), material);
}

function reflectionScene(...objects) {
  const scene = new THREE.Scene();
  const screen = mesh(new THREE.MeshBasicMaterial({ map: texTerminal }));
  scene.add(screen, ...objects);
  const destination = new THREE.WebGLRenderTarget(32, 32);
  let target = destination;
  const renderer = {
    getRenderTarget: () => target,
    setRenderTarget: vi.fn((next) => { target = next; }),
    render: vi.fn(),
  };
  const reflections = new ScreenReflections(scene, renderer);
  return { scene, screen, renderer, reflections, destination };
}

function sixUpdates(reflections) {
  for (let frame = 0; frame < 6; frame++) reflections.update();
}

function thrownValue(action) {
  try {
    action();
    return { threw: false };
  } catch (value) {
    return { threw: true, value };
  }
}

beforeEach(() => {
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false });
  vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(0);
});

afterEach(() => { vi.restoreAllMocks(); });

describe('Scene material readiness at reflection capture', () => {
  it('waits for every consumed map and captures on the ordinary cadence after final completion', () => {
    const requests = controlledLoader();
    const maps = loadPbrSet('plaster', 4, 1.5);
    const { scene, renderer, reflections, destination } = reflectionScene(
      mesh(new THREE.MeshStandardMaterial(maps)),
    );
    expect(reflections.init()).toBeUndefined();
    for (let frame = 0; frame < 5; frame++) reflections.update();
    expect(renderer.render).not.toHaveBeenCalled();
    reflections.update();
    expect(renderer.render, 'a consumed pending map must prevent capture').not.toHaveBeenCalled();
    expect(renderer.setRenderTarget).not.toHaveBeenCalled();

    requests[0].complete();
    sixUpdates(reflections);
    expect(renderer.render).not.toHaveBeenCalled();
    requests[1].complete();
    sixUpdates(reflections);
    expect(renderer.render).not.toHaveBeenCalled();
    requests[2].complete();
    expect(renderer.render).not.toHaveBeenCalled();
    for (let frame = 0; frame < 5; frame++) reflections.update();
    expect(renderer.render).not.toHaveBeenCalled();
    expect(reflections.update()).toBeUndefined();
    expect(renderer.render).toHaveBeenCalledExactlyOnceWith(scene, expect.any(THREE.PerspectiveCamera));
    expect(renderer.getRenderTarget()).toBe(destination);
    sixUpdates(reflections);
    expect(renderer.render).toHaveBeenCalledTimes(2);
    expect(requests).toHaveLength(3);
  });

  it.each(['map', 'normalMap', 'roughnessMap'])('waits for a consumed %s in a material array', (slot) => {
    const requests = controlledLoader();
    const maps = loadPbrSet('wood-floor');
    const index = ['map', 'normalMap', 'roughnessMap'].indexOf(slot);
    const { renderer, reflections } = reflectionScene(mesh([
      new THREE.MeshStandardMaterial({ map: texWall }),
      new THREE.MeshStandardMaterial({ [slot]: maps[slot] }),
    ]));
    requests.forEach((request, i) => { if (i !== index) request.complete(); });
    reflections.init();
    sixUpdates(reflections);
    expect(renderer.render).not.toHaveBeenCalled();
    requests[index].complete();
    sixUpdates(reflections);
    expect(renderer.render).toHaveBeenCalledTimes(1);
  });

  it('tracks the real Desk shared maps while excluding its unused roughness map', () => {
    const requests = controlledLoader();
    const desk = FurnitureRegistry.get('desk').builder({ type: 'desk', position: [0, 0, 0] });
    const { renderer, reflections } = reflectionScene(desk.mesh);
    reflections.init();
    sixUpdates(reflections);
    expect(renderer.render).not.toHaveBeenCalled();
    requests[0].complete();
    sixUpdates(reflections);
    expect(renderer.render).not.toHaveBeenCalled();
    const unusedFailure = new Error('Unused Desk roughness');
    expect(() => requests[2].fail(unusedFailure)).not.toThrow();
    requests[1].complete();
    sixUpdates(reflections);
    expect(renderer.render).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(3);
  });

  it.each(['before collection', 'after collection'])(
    'reports the original failure %s even with an earlier pending dependency',
    (timing) => {
      const requests = controlledLoader();
      const maps = loadPbrSet('plaster');
      const failure = new Error('Normal texture failed');
      const { renderer, reflections, destination } = reflectionScene(
        mesh(new THREE.MeshStandardMaterial(maps)),
      );
      if (timing === 'before collection') {
        expect(() => requests[1].fail(failure)).not.toThrow();
      }
      expect(reflections.init()).toBeUndefined();
      if (timing === 'after collection') {
        sixUpdates(reflections);
        expect(renderer.render).not.toHaveBeenCalled();
        expect(() => requests[1].fail(failure)).not.toThrow();
      }
      const result = thrownValue(() => sixUpdates(reflections));
      expect(result.threw).toBe(true);
      expect(result.value).toBe(failure);
      expect(requests[1].notifications).toEqual(['error', 'end']);
      expect(renderer.render).not.toHaveBeenCalled();
      expect(renderer.setRenderTarget).not.toHaveBeenCalled();
      expect(renderer.getRenderTarget()).toBe(destination);
    },
  );

  it.each([undefined, null, 0, 'failed'])( 'preserves a non-Error failure value: %s', (failure) => {
    const requests = controlledLoader();
    const maps = loadPbrSet('metal');
    const { reflections } = reflectionScene(mesh(new THREE.MeshStandardMaterial({ map: maps.map })));
    reflections.init();
    expect(() => requests[0].fail(failure)).not.toThrow();
    const result = thrownValue(() => sixUpdates(reflections));
    expect(result.threw).toBe(true);
    expect(result.value).toBe(failure);
  });

  it('retains success delivered inside load before dependency collection, including a shared-source clone', () => {
    const requests = controlledLoader((request) => request.complete());
    const maps = loadPbrSet('fabric');
    const clone = maps.map.clone();
    expect(clone.source).toBe(maps.map.source);
    const { renderer, reflections } = reflectionScene(mesh(new THREE.MeshStandardMaterial({ map: clone })));
    reflections.init();
    sixUpdates(reflections);
    expect(renderer.render).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(3);
  });

  it('retains failure delivered inside load before the returned texture is associated', () => {
    const failure = { reason: 'Immediate failure' };
    const requests = controlledLoader((request) => request.fail(failure));
    const maps = loadPbrSet('metal');
    const { reflections } = reflectionScene(mesh(new THREE.MeshStandardMaterial({ map: maps.map })));
    reflections.init();
    const result = thrownValue(() => sixUpdates(reflections));
    expect(result.threw).toBe(true);
    expect(result.value).toBe(failure);
    expect(requests[0].notifications).toEqual(['error', 'end']);
  });

  it('waits for the same load when a cloned texture is consumed', () => {
    const requests = controlledLoader();
    const maps = loadPbrSet('plaster');
    const { renderer, reflections } = reflectionScene(mesh(new THREE.MeshStandardMaterial({ map: maps.map.clone() })));
    reflections.init();
    sixUpdates(reflections);
    expect(renderer.render).not.toHaveBeenCalled();
    requests[0].complete();
    sixUpdates(reflections);
    expect(renderer.render).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(3);
  });

  it('isolates unrelated scene loads and unused maps from ready consumed maps', () => {
    const requests = controlledLoader();
    const unrelated = loadPbrSet('metal');
    const otherScene = new THREE.Scene();
    otherScene.add(mesh(new THREE.MeshStandardMaterial(unrelated)));
    requests[1].fail(new Error('Unrelated scene failure'));
    const consumed = loadPbrSet('plaster');
    const { renderer, reflections } = reflectionScene(mesh(new THREE.MeshStandardMaterial({ map: consumed.map })));
    requests[3].complete();
    requests[5].fail(new Error('Unused map failure'));
    reflections.init();
    sixUpdates(reflections);
    expect(renderer.render).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(6);
  });

  it('preserves synchronous texture identity, URLs, wrapping, repeats and color spaces', () => {
    const requests = controlledLoader();
    const maps = loadPbrSet('wood-floor', 3, 2);
    expect(requests.map((request) => request.url)).toEqual([
      '/assets/tex/wood-floor/wood_floor_deck_diff_1k.jpg',
      '/assets/tex/wood-floor/wood_floor_deck_nor_gl_1k.jpg',
      '/assets/tex/wood-floor/wood_floor_deck_rough_1k.jpg',
    ]);
    for (const [index, texture] of Object.values(maps).entries()) {
      expect(texture).toBe(requests[index].texture);
      expect(texture.wrapS).toBe(THREE.RepeatWrapping);
      expect(texture.wrapT).toBe(THREE.RepeatWrapping);
      expect(texture.repeat.toArray()).toEqual([3, 2]);
      expect(texture.colorSpace).toBe(index === 0 ? THREE.SRGBColorSpace : THREE.NoColorSpace);
      requests[index].complete();
      expect(texture).toBe(requests[index].texture);
    }
  });

  it('keeps procedural CanvasTextures synchronous and the initial capture at six updates', () => {
    const requests = controlledLoader();
    const { screen, renderer, reflections } = reflectionScene(
      mesh(new THREE.MeshStandardMaterial({ map: texWall })),
    );
    expect(texWall).toBeInstanceOf(THREE.CanvasTexture);
    expect(screen.material.map).toBe(texTerminal);
    expect(reflections.init()).toBeUndefined();
    expect(screen.material.map).not.toBe(texTerminal);
    for (let frame = 0; frame < 5; frame++) reflections.update();
    expect(renderer.render).not.toHaveBeenCalled();
    reflections.update();
    expect(renderer.render).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(0);
  });

  it('retains the low-end guard even with failed scene maps', () => {
    const requests = controlledLoader();
    const maps = loadPbrSet('plaster');
    requests[0].fail(new Error('Low-end unused reflection dependency'));
    const { renderer, reflections } = reflectionScene(mesh(new THREE.MeshStandardMaterial(maps)));
    window.matchMedia.mockReturnValue({ matches: true });
    reflections.init();
    expect(reflections.lowEnd).toBe(true);
    expect(() => sixUpdates(reflections)).not.toThrow();
    expect(renderer.render).not.toHaveBeenCalled();
  });
});
