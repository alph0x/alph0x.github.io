import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { initGame } from '../docs/js/app.js';
import { Game } from '../docs/js/game.js';
import { buildLevel } from '../docs/js/level/index.js';
import { createRenderer } from '../docs/js/renderer/index.js';
import { InputSystem } from '../docs/js/systems/input.js';
import { ScreenReflections } from '../docs/js/systems/screen-reflections.js';
import { AudioSystem } from '../docs/js/systems/audio.js';
import { LoadingSystem } from '../docs/js/systems/loading.js';

vi.mock('../docs/js/level/index.js', () => ({ buildLevel: vi.fn() }));
vi.mock('../docs/js/renderer/index.js', () => ({ createRenderer: vi.fn() }));
vi.mock('../docs/js/renderer/composer.js', () => ({ isLowEndDevice: () => true }));

describe('real document load barrier', () => {
  let state, resolveBuild, rejectBuild, start, games;
  beforeEach(() => {
    games = [];
    const init = Game.prototype.init;
    vi.spyOn(Game.prototype, 'init').mockImplementation(function (...args) { games.push(this); return init.apply(this, args); });
    state = 'loading';
    vi.spyOn(document, 'readyState', 'get').mockImplementation(() => state);
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false });
    vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(0);
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    document.body.innerHTML = '<div id="loading"><div id="loading-bar-fill"></div></div><div id="start-screen"><button id="start-btn"></button></div>';
    createRenderer.mockReturnValue({ scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), renderer: { render: vi.fn() } });
    buildLevel.mockReturnValue(new Promise((resolve, reject) => { resolveBuild = resolve; rejectBuild = reject; }));
    vi.spyOn(InputSystem.prototype, 'bind').mockImplementation(() => {});
    vi.spyOn(ScreenReflections.prototype, 'init').mockImplementation(() => {});
    vi.spyOn(AudioSystem.prototype, 'startAmbient').mockImplementation(() => {});
    start = vi.spyOn(Game.prototype, 'start');
    delete window.__game;
  });
  afterEach(() => { for (const game of games) game.dispose(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete window.__game; delete window.retryImmersiveRoom; });
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  it('does not start or publish a prepared scene until the real load event', async () => {
    const boot = initGame();
    resolveBuild();
    await flush();
    expect(start).not.toHaveBeenCalled();
    expect(window.__game).toBeUndefined();
    state = 'complete';
    window.dispatchEvent(new Event('load'));
    expect(await boot).toBe(window.__game);
    expect(start).toHaveBeenCalledTimes(1);
  });
  it('rejects ambient startup without leaving an owned frame or publishing', async () => {
    const pending = new Map(); let id = 0;
    vi.stubGlobal('requestAnimationFrame', vi.fn(cb => { pending.set(++id, cb); return id; }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn(key => pending.delete(key)));
    const error = new Error('ambient failed');
    AudioSystem.prototype.startAmbient.mockImplementationOnce(() => { throw error; });
    state = 'complete';
    const boot = initGame(); resolveBuild();
    await expect(boot).rejects.toBe(error);
    expect(window.__game).toBeUndefined();
    expect(pending.size).toBe(0);
  });
  it('waits for scene setup after load has arrived', async () => {
    const boot = initGame();
    state = 'complete';
    window.dispatchEvent(new Event('load'));
    await flush();
    expect(start).not.toHaveBeenCalled();
    resolveBuild();
    expect(await boot).toBe(window.__game);
    expect(start).toHaveBeenCalledTimes(1);
  });
  it('starts once setup finishes when the document was already loaded', async () => {
    state = 'complete';
    const boot = initGame();
    resolveBuild();
    expect(await boot).toBe(window.__game);
    expect(start).toHaveBeenCalledTimes(1);
  });
  it('rejects the original scene failure without waiting for load', async () => {
    const reason = new Error('scene failed');
    const boot = initGame();
    rejectBuild(reason);
    await expect(boot).rejects.toBe(reason);
    state = 'complete';
    window.dispatchEvent(new Event('load'));
    await flush();
    expect(start).not.toHaveBeenCalled();
    expect(window.__game).toBeUndefined();
  });
  it.each(['build', 'setup'])('removes its load listener and preserves the %s error before load', async (failure) => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const error = new Error('scene failure');
    window.showImmersiveFallback = vi.fn();
    if (failure === 'setup') ScreenReflections.prototype.init.mockImplementationOnce(() => { throw error; });
    const outcome = initGame().then(() => null, reason => reason);
    const loadListener = add.mock.calls.find(([type]) => type === 'load')[1];
    if (failure === 'build') rejectBuild(error); else resolveBuild();
    expect(await outcome).toBe(error);
    expect(window.showImmersiveFallback).toHaveBeenCalledExactlyOnceWith(error, 'boot');
    expect(remove).toHaveBeenCalledWith('load', loadListener);
    loadListener(new Event('load'));
    await flush();
    expect(start).not.toHaveBeenCalled();
    expect(window.__game).toBeUndefined();
    delete window.showImmersiveFallback;
  });
  it('does not treat the safety presentation as scene or document readiness', async () => {
    vi.useFakeTimers();
    const boot = initGame();
    await vi.advanceTimersByTimeAsync(7999);
    expect(document.getElementById('start-screen').style.display).not.toBe('flex');
    await vi.advanceTimersByTimeAsync(1);
    expect(document.getElementById('start-screen').style.display).toBe('flex');
    expect(start).not.toHaveBeenCalled();
    state = 'complete'; window.dispatchEvent(new Event('load'));
    await flush();
    expect(start).not.toHaveBeenCalled();
    resolveBuild();
    const game = await boot;
    expect(start).toHaveBeenCalledTimes(1);

  });
});

describe('Loading presentation ownership', () => {
  let loading, controls;
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="loading"><div id="loading-bar-fill"></div></div><div id="start-screen" style="display:none"><button id="start-btn"></button></div>';
    controls = { isLocked: false, lock: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() };
    loading = new LoadingSystem({ controls });
  });
  afterEach(() => { loading.cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); delete window.retryImmersiveRoom; });
  it('ignores an old generation, keeps one listener and removes only its own retry', async () => {
    let old, current;
    loading.start([new Promise(resolve => { old = resolve; })]);
    loading.start([new Promise(resolve => { current = resolve; })]);
    old(); await vi.advanceTimersByTimeAsync(300);
    expect(document.getElementById('loading-bar-fill').style.width).toBe('');
    expect(document.getElementById('start-screen').style.display).toBe('none');
    document.getElementById('start-btn').click();
    expect(controls.lock).toHaveBeenCalledTimes(1);
    current(); await vi.advanceTimersByTimeAsync(299);
    expect(document.getElementById('start-screen').style.display).toBe('none');
    await vi.advanceTimersByTimeAsync(1);
    expect(document.getElementById('start-screen').style.display).toBe('flex');
    const otherRetry = () => {}; window.retryImmersiveRoom = otherRetry;
    loading.cleanup();
    expect(window.retryImmersiveRoom).toBe(otherRetry);
    document.getElementById('start-btn').click();
    expect(controls.lock).toHaveBeenCalledTimes(1);
  });
  it('cancels presentation without removing retry or input ownership', async () => {
    loading.start([new Promise(() => {})]);
    loading.cancelPresentation();
    await vi.advanceTimersByTimeAsync(8000);
    expect(document.getElementById('start-screen').style.display).toBe('none');
    window.retryImmersiveRoom();
    expect(controls.lock).toHaveBeenCalledTimes(1);
  });
});
