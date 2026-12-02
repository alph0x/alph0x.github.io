import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Game } from '../docs/js/game.js';
import { ScreenReflections } from '../docs/js/systems/screen-reflections.js';
import { loadPbrSet } from '../docs/js/assets/pbr.js';
import { createWorldState } from '../docs/js/domain/world-state.js';
import { buildLevel } from '../docs/js/level/index.js';
import { registerParallaxTarget } from '../docs/js/systems/animation/parallax.js';

vi.mock('../docs/js/level/index.js', () => ({ buildLevel: vi.fn() }));
vi.mock('../docs/js/renderer/composer.js', () => ({
  isLowEndDevice: () => false,
  buildComposer: () => null,
}));

let now;
let scheduled;

beforeEach(() => {
  now = 0;
  scheduled = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false });
  vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(0);
  vi.stubGlobal('requestAnimationFrame', vi.fn((callback) => {
    scheduled.push(callback);
    return scheduled.length;
  }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function consumer(path) {
  const requests = [];
  vi.spyOn(THREE.TextureLoader.prototype, 'load').mockImplementation((url, onLoad, _progress, onError) => {
    const texture = new THREE.Texture();
    const notifications = [];
    requests.push({
      url, notifications,
      complete() {
        texture.image = { width: 1024, height: 1024, complete: true };
        texture.needsUpdate = true;
        onLoad(texture);
        notifications.push('end');
      },
      fail(error) {
        onError(error);
        notifications.push('error', 'end');
      },
    });
    return texture;
  });
  const maps = loadPbrSet('plaster');
  const scene = new THREE.Scene();
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({
    map: new THREE.CanvasTexture(document.createElement('canvas')),
  }));
  screen.position.set(2, 0, 3);
  screen.userData._parallax = true;
  screen.userData._parallaxFactor = 0.1;
  registerParallaxTarget(screen);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(maps));
  const destination = new THREE.WebGLRenderTarget(32, 32);
  let target = destination;
  const events = [];
  const renderer = {
    getRenderTarget: () => target,
    setRenderTarget: vi.fn((next) => { target = next; }),
    render: vi.fn((_scene, camera) => {
      events.push({ kind: camera === game.camera ? 'renderer' : 'capture',
        target, position: screen.position.clone(), cameraPosition: camera.position.clone() });
    }),
  };
  const progress = vi.fn();
  const game = new Game({
    renderer, scene, camera: new THREE.PerspectiveCamera(), controls: { isLocked: false },
    worldState: createWorldState({ playerSpawn: [0.5, 0.5], playerHeight: 1.7 }),
    touchControls: { isActive: false, update: progress },
  });
  expect(game.reflections).toBeInstanceOf(ScreenReflections);
  game.camera.position.set(4, 0, 8);
  vi.spyOn(game.input, 'bind').mockImplementation(() => {});
  vi.spyOn(game.loading, 'start').mockImplementation(() => {});
  vi.spyOn(game.audio, 'startAmbient').mockImplementation(() => {});
  vi.spyOn(game.audio, 'update').mockImplementation(() => {});
  vi.spyOn(game.interaction, 'updatePrompt').mockImplementation(() => {});
  if (path === 'composer') game.composer = {
    gradePass: { uniforms: { time: { value: 0 } } },
    render: vi.fn(() => { events.push({ kind: 'composer', target, position: screen.position.clone() }); }),
  };
  let finishBuild;
  const built = new Promise((resolve) => { finishBuild = resolve; });
  buildLevel.mockImplementationOnce(() => {
    scene.add(screen, wall);
    return built;
  });
  let settled = false;
  const ready = game.init().then(() => { settled = true; });
  expect(settled).toBe(false);
  finishBuild();
  await ready;
  expect(settled, 'build readiness must settle without image callbacks').toBe(true);
  expect(requests.every((request) => request.notifications.length === 0)).toBe(true);
  expect(events).toEqual([]);
  game.start();
  function tick(time) {
    now = time;
    expect(scheduled).toHaveLength(1);
    const callback = scheduled.shift();
    try { callback(); } finally { expect(scheduled).toHaveLength(1); }
  }
  return { game, screen, renderer, destination, events, requests, progress, tick };
}

function expectCaptureBeforePresentation(c, path, start) {
  const draws = c.events.slice(start);
  expect(draws.map((draw) => draw.kind),
    'the next allowed presentation must capture the completed material first').toEqual(['capture', path]);
  expect(draws[0].target.texture).toBe(c.screen.material.map);
  expect(draws[0].position.equals(c.screen.position)).toBe(true);
  expect(draws[1].position.equals(draws[0].position)).toBe(true);
  expect(draws[0].cameraPosition.x).toBeCloseTo(c.screen.position.x);
  expect(draws[0].cameraPosition.z).toBeCloseTo(c.screen.position.z + 0.1);
  expect(draws[1].target).toBe(c.destination);
  expect(c.renderer.getRenderTarget()).toBe(c.destination);
}

describe('Game initial reflection capture across material completion', () => {
  it.each(['renderer', 'composer'])('captures updated scene before the next %s presentation, then every sixth update', async (path) => {
    const c = await consumer(path);
    c.tick(0);
    c.requests[0].complete();
    c.requests[1].complete();
    c.tick(16);
    expect(c.events.map((draw) => draw.kind)).toEqual([path, path]);
    expect(c.progress).toHaveBeenCalledTimes(2);
    const frames = requestAnimationFrame.mock.calls.length;
    const beforeCompletion = c.events.slice();
    c.requests[2].complete();
    expect(c.events).toEqual(beforeCompletion);
    expect(requestAnimationFrame).toHaveBeenCalledTimes(frames);
    expect(scheduled).toHaveLength(1);
    c.game.camera.position.x = 8;
    c.tick(32);
    expect(c.screen.position.x).toBeCloseTo(1.2);
    expectCaptureBeforePresentation(c, path, beforeCompletion.length);
    const afterCapture = c.events.length;
    for (let i = 1; i <= 5; i++) c.tick(32 + i * 16);
    expect(c.events.slice(afterCapture).map((draw) => draw.kind)).toEqual(Array(5).fill(path));
    const next = c.events.length;
    c.tick(128);
    expectCaptureBeforePresentation(c, path, next);
  });

  it.each(['renderer', 'composer'])('defers capture on a budget-skipped tick and captures at the next approved %s presentation', async (path) => {
    const c = await consumer(path);
    c.tick(0);
    c.tick(500);
    c.requests.forEach((request) => request.complete());
    c.game.camera.position.x = 8;
    c.tick(516);
    expect(c.screen.position.x).toBeCloseTo(1.2);
    expect(c.events.map((draw) => draw.kind)).toEqual([path]);
    expect(c.progress).toHaveBeenCalledTimes(3);
    c.game.camera.position.x = 12;
    c.tick(1500);
    expect(c.screen.position.x).toBeCloseTo(0.8);
    expectCaptureBeforePresentation(c, path, 1);
  });

  it.each([undefined, null, 0, { reason: 'normal load failed' }])('reports the original dependency failure while an earlier map is pending: %s', async (failure) => {
    const c = await consumer('renderer');
    c.tick(0);
    expect(() => c.requests[1].fail(failure)).not.toThrow();
    expect(c.requests[1].notifications).toEqual(['error', 'end']);
    for (const time of [16, 32]) {
      const result = { threw: false };
      try { c.tick(time); } catch (value) { result.threw = true; result.value = value; }
      expect(result.threw, 'pending maps must not hide a failed consumed dependency').toBe(true);
      expect(result.value).toBe(failure);
    }
    expect(c.progress).toHaveBeenCalledTimes(3);
    expect(c.events.map((draw) => draw.kind)).toEqual(['renderer']);
    expect(c.renderer.getRenderTarget()).toBe(c.destination);
  });

  it.each(['capture', 'restoration'])('retains the obligation after failed %s and retries on the next presentation', async (stage) => {
    const c = await consumer('renderer');
    c.tick(0);
    c.requests.forEach((request) => request.complete());
    const failure = { stage };
    if (stage === 'capture') c.renderer.render.mockImplementationOnce(() => { throw failure; });
    else {
      const bind = c.renderer.setRenderTarget.getMockImplementation();
      c.renderer.setRenderTarget.mockImplementationOnce(bind).mockImplementationOnce((target) => {
        bind(target);
        throw failure;
      });
    }
    let escaped;
    try { c.tick(16); } catch (value) { escaped = value; }
    expect(escaped).toBe(failure);
    expect(c.renderer.getRenderTarget()).toBe(c.destination);
    const next = c.events.length;
    c.game.camera.position.x = 8;
    c.tick(32);
    expectCaptureBeforePresentation(c, 'renderer', next);
  });
});
