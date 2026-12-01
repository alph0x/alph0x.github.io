import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { initGame } from '../docs/js/app.js';
import { Game } from '../docs/js/game.js';
import { buildLevel } from '../docs/js/level/index.js';
import { createRenderer } from '../docs/js/renderer/index.js';
import { InputSystem } from '../docs/js/systems/input.js';
import { AudioSystem } from '../docs/js/systems/audio.js';
import { ScreenReflections } from '../docs/js/systems/screen-reflections.js';
import { TouchControls } from '../docs/js/systems/touch-controls.js';
import { createWorldState } from '../docs/js/domain/world-state.js';

vi.mock('../docs/js/level/index.js', () => ({ buildLevel: vi.fn() }));
vi.mock('../docs/js/renderer/index.js', () => ({ createRenderer: vi.fn() }));
vi.mock('../docs/js/renderer/composer.js', () => ({ isLowEndDevice: () => true }));

function deferredBuild() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  const then = promise.then.bind(promise);
  // Observe even discarded continuations without changing their rejection state.
  vi.spyOn(promise, 'then').mockImplementation((...callbacks) => {
    const continuation = then(...callbacks);
    continuation.catch(() => {});
    return continuation;
  });
  return { promise, resolve, reject };
}

async function flushPromises() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

function pendingReadinessProbe() {
  let resolve;
  let reject;
  let ready;
  const handled = [];
  const branches = [];
  const contained = [];
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  const then = promise.then.bind(promise);
  // Plain wrappers avoid Vitest spies, which themselves observe returned promises.
  promise.then = (onFulfilled, onRejected) => {
    const continuation = then(onFulfilled, onRejected);
    // Loading progress has both callbacks; readiness is the build/setup continuation.
    if (onRejected === undefined) {
      ready = continuation;
      const readyThen = ready.then.bind(ready);
      ready.then = (yes, no) => {
        const branch = readyThen(yes, typeof no === 'function' ? (error) => {
          handled.push(error);
          return no(error);
        } : no);
        branches.push(branch);
        return branch;
      };
    }
    return continuation;
  };
  return {
    promise, resolve, reject, handled, branches, contained,
    containBaselineRejection() {
      // Only contain an unowned baseline failure, after startup has already failed.
      // Bypass the probe so this test observer cannot count as production ownership.
      if (branches.length === 0) {
        Promise.prototype.then.call(ready, undefined, (error) => { contained.push(error); });
      }
    },
  };
}

describe('Application startup readiness with the real Game', () => {
  let build;
  let game;
  let events;
  let mobile;
  let start;
  let setup;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('complete');
    events = [];
    mobile = false;
    document.body.innerHTML = `
      <div id="loading"><div id="loading-bar-fill"></div></div>
      <div id="start-screen" style="display:none"><button id="start-btn"></button></div>
      <div id="error-display" style="display:none"></div>`;
    for (const key of ['__game', '__scene', '__camera', 'closePanels']) delete window[key];
    vi.spyOn(window, 'matchMedia').mockImplementation(() => ({ matches: mobile }));
    vi.spyOn(navigator, 'maxTouchPoints', 'get').mockReturnValue(0);
    vi.stubGlobal('requestAnimationFrame', vi.fn());
    createRenderer.mockReturnValue({
      scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), renderer: { render: vi.fn() },
    });
    build = deferredBuild();
    buildLevel.mockReturnValue(build.promise);
    vi.spyOn(InputSystem.prototype, 'bind').mockImplementation(function () {
      game = this.game;
      events.push('input');
    });
    vi.spyOn(TouchControls.prototype, 'init').mockImplementation(() => { events.push('touch'); });
    vi.spyOn(AudioSystem.prototype, 'startAmbient').mockImplementation(() => { events.push('start'); });
    setup = vi.spyOn(ScreenReflections.prototype, 'init').mockImplementation(() => { events.push('setup'); });
    start = vi.spyOn(Game.prototype, 'start');
    window.showImmersiveFallback = vi.fn(() => {
      document.getElementById('loading').style.display = 'none';
      document.getElementById('start-screen').style.display = 'none';
      document.getElementById('error-display').style.display = 'block';
    });
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    for (const key of ['__game', '__scene', '__camera', 'closePanels', 'showImmersiveFallback', 'retryImmersiveRoom']) delete window[key];
  });

  function expectUnpublished() {
    for (const key of ['__game', '__scene', '__camera', 'closePanels']) expect(window[key]).toBeUndefined();
  }

  function expectHidden() {
    expect(document.getElementById('loading').style.display).toBe('none');
    expect(document.getElementById('start-screen').style.display).toBe('none');
  }

  it.each([false, true])('waits for build and setup before startup and publication (mobile: %s)', async (isMobile) => {
    mobile = isMobile;
    let fulfilled = false;
    const boot = initGame().then((value) => { fulfilled = true; return value; });
    expect(game).toBeInstanceOf(Game);
    expect(events).toEqual(mobile ? ['input', 'touch'] : ['input']);
    await flushPromises();
    expect(fulfilled).toBe(false);
    expect(start).not.toHaveBeenCalled();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expectUnpublished();
    const mesh = new THREE.Mesh();
    game.worldState.room.interactables.push({ mesh, label: 'Ready object' });
    setup.mockImplementationOnce(() => {
      expect(mesh.userData.label).toBe('Ready object');
      expectUnpublished();
      expect(start).not.toHaveBeenCalled();
      events.push('setup');
    });
    build.resolve();
    expect(await boot).toBe(game);
    expect(events).toEqual(mobile ? ['input', 'touch', 'setup', 'start'] : ['input', 'setup', 'start']);
    expect(window.__game).toBe(game);
    expect(window.__scene).toBe(game.scene);
    expect(window.__camera).toBe(game.camera);
    expect(requestAnimationFrame).toHaveBeenCalledTimes(1);
    expect(window.showImmersiveFallback).not.toHaveBeenCalled();
  });

  it.each(['build', 'setup'])('routes the original %s error through boot fallback and rejection', async (failure) => {
    const error = new Error(`${failure} failed`);
    if (failure === 'setup') setup.mockImplementationOnce(() => { throw error; });
    const outcome = initGame().then(
      (value) => ({ value }),
      (reason) => ({ reason }),
    );
    if (failure === 'build') build.reject(error);
    else build.resolve();
    expect(await outcome).toEqual({ reason: error });
    expect((await outcome).reason).toBe(error);
    expect(window.showImmersiveFallback).toHaveBeenCalledExactlyOnceWith(error, 'boot');
    expect(window.showImmersiveFallback.mock.calls[0][0]).toBe(error);
    expect(start).not.toHaveBeenCalled();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expectUnpublished();
    await vi.advanceTimersByTimeAsync(8000);
    expectHidden();
    expect(document.getElementById('error-display').style.display).toBe('block');
  });

  it.each(['settlement', 'safety'])('keeps mobile handoff hidden after the late %s callback', async (callback) => {
    mobile = true;
    const boot = initGame();
    expect(events).toContain('touch');
    expectHidden();
    if (callback === 'settlement') build.resolve();
    await vi.advanceTimersByTimeAsync(8000);
    expectHidden();
    if (callback === 'safety') build.resolve();
    await boot;
    await vi.advanceTimersByTimeAsync(300);
    expectHidden();
  });

  it.each(['settlement', 'safety'])('keeps boot fallback hidden after a mobile setup failure and late %s', async (callback) => {
    mobile = true;
    const error = new Error('Touch setup failed');
    TouchControls.prototype.init.mockImplementationOnce(() => { throw error; });
    await expect(initGame()).rejects.toBe(error);
    expect(window.showImmersiveFallback).toHaveBeenCalledExactlyOnceWith(error, 'boot');
    expectHidden();
    if (callback === 'settlement') build.resolve();
    await vi.advanceTimersByTimeAsync(8000);
    expectHidden();
    if (callback === 'safety') build.resolve();
    await flushPromises();
    await vi.advanceTimersByTimeAsync(300);
    expectHidden();
    expect(start).not.toHaveBeenCalled();
    expectUnpublished();
  });

  it.each([
    ['mobile', 'build'], ['mobile', 'setup'],
    ['input', 'build'], ['input', 'setup'],
  ])('owns late %s startup failure followed by %s rejection', async (earlyFailure, lateFailure) => {
    mobile = true;
    build = pendingReadinessProbe();
    buildLevel.mockReturnValue(build.promise);
    const originalError = new Error(`${earlyFailure} failed first`);
    const lateError = new Error(`${lateFailure} failed later`);
    if (earlyFailure === 'mobile') {
      TouchControls.prototype.init.mockImplementationOnce(() => { throw originalError; });
    } else {
      InputSystem.prototype.bind.mockImplementationOnce(function () {
        game = this.game;
        events.push('input');
        throw originalError;
      });
    }
    if (lateFailure === 'setup') setup.mockImplementationOnce(() => { throw lateError; });
    let rejectedWith;
    const outcome = initGame().catch((error) => { rejectedWith = error; });
    await flushPromises();
    // Readiness is still pending: fallback and the original rejection must be immediate.
    expect(rejectedWith).toBe(originalError);
    expect(window.showImmersiveFallback).toHaveBeenCalledExactlyOnceWith(originalError, 'boot');
    expect(window.showImmersiveFallback.mock.calls[0][0]).toBe(originalError);
    expect(events).toEqual(['input']);
    expect(setup).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expectUnpublished();
    expectHidden();

    build.containBaselineRejection();
    if (lateFailure === 'build') build.reject(lateError);
    else build.resolve();
    await flushPromises();
    // Observe returned branches only to expose a handler that detaches/rethrows again.
    const branches = await Promise.allSettled(build.branches);
    await outcome;
    await vi.advanceTimersByTimeAsync(8000);
    expect(rejectedWith).toBe(originalError);
    expect(window.showImmersiveFallback).toHaveBeenCalledExactlyOnceWith(originalError, 'boot');
    expect(start).not.toHaveBeenCalled();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expectUnpublished();
    expectHidden();
    expect(document.getElementById('error-display').style.display).toBe('block');
    if (lateFailure === 'setup') expect(setup).toHaveBeenCalledTimes(1);
    else expect(setup).not.toHaveBeenCalled();
    expect(build.handled).toHaveLength(1);
    expect(build.handled[0]).toBe(lateError);
    expect(build.contained).toEqual([]);
    expect(branches).toEqual([{ status: 'fulfilled', value: undefined }]);
  });

  it.each(['build', 'setup'])('Game.init throws the input error synchronously and owns late %s rejection', async (lateFailure) => {
    build = pendingReadinessProbe();
    buildLevel.mockReturnValue(build.promise);
    game = new Game({
      ...createRenderer(), controls: { isLocked: false },
      worldState: createWorldState({ playerSpawn: [0, 0], playerHeight: 1.7 }),
      touchControls: null,
    });
    const inputError = new Error('Input binding failed');
    const lateError = new Error(`${lateFailure} failed after input binding`);
    InputSystem.prototype.bind.mockImplementationOnce(() => { throw inputError; });
    if (lateFailure === 'setup') setup.mockImplementationOnce(() => { throw lateError; });
    let thrown;
    try { game.init(); } catch (error) { thrown = error; }
    expect(thrown).toBe(inputError);
    expect(setup).not.toHaveBeenCalled();
    expect(start).not.toHaveBeenCalled();
    expectUnpublished();
    build.containBaselineRejection();
    if (lateFailure === 'build') build.reject(lateError);
    else build.resolve();
    await flushPromises();
    const branches = await Promise.allSettled(build.branches);
    expect(thrown).toBe(inputError);
    expect(start).not.toHaveBeenCalled();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
    expectUnpublished();
    expect(window.showImmersiveFallback).not.toHaveBeenCalled();
    if (lateFailure === 'setup') expect(setup).toHaveBeenCalledTimes(1);
    else expect(setup).not.toHaveBeenCalled();
    expect(build.handled).toHaveLength(1);
    expect(build.handled[0]).toBe(lateError);
    expect(build.contained).toEqual([]);
    expect(branches).toEqual([{ status: 'fulfilled', value: undefined }]);
  });
});
