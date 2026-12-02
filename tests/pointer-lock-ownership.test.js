import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { InteractionSystem } from '../docs/js/systems/interaction.js';
import { createWorldState } from '../docs/js/domain/world-state.js';
import { OwnedPointerLockControls, PointerLockRequestError } from '../docs/js/systems/pointer-lock.js';
import { LoadingSystem } from '../docs/js/systems/loading.js';

let controls;
beforeEach(() => {
  vi.useFakeTimers();
  delete document.pointerLockElement;
  delete document.body.requestPointerLock;
  document.body.innerHTML = '<div id="loading"></div><div id="start-screen"><button id="start-btn">Enter</button></div>';
});
afterEach(() => {
  controls?.dispose();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete window.showImmersiveFallback;
  delete window.retryImmersiveRoom;
  delete window.clearImmersiveFallback;
  delete document.pointerLockElement;
  delete document.body.requestPointerLock;
});

it('owns the native request rejection in the actual loading/control pipeline', () => {
  const observeRejection = vi.fn();
  Object.defineProperty(document.body, 'requestPointerLock', { configurable: true, value: () => ({
    then: (_resolve, reject) => { observeRejection(reject); return Promise.resolve(); },
  }) });
  controls = new OwnedPointerLockControls(new PerspectiveCamera(), document.body);
  new LoadingSystem({ controls }).start();
  document.getElementById('start-btn').click();
  expect(observeRejection).toHaveBeenCalledOnce();
  expect(observeRejection.mock.calls[0][0]).toBeTypeOf('function');
  expect(controls.isLocked).toBe(false);
});

function nativeRequest(implementation) {
  Object.defineProperty(document.body, 'requestPointerLock', { configurable: true, value: vi.fn(implementation) });
  controls = new OwnedPointerLockControls(new PerspectiveCamera(), document.body);
  return document.body.requestPointerLock;
}

function pendingRequest() {
  let resolve, reject;
  const native = nativeRequest(() => ({ then: (yes, no) => { resolve = yes; reject = no; } }));
  return { native, resolve: () => resolve(), reject: reason => reject(reason) };
}

function installFallback() {
  const html = readFileSync(resolve(__dirname, '../docs/index.html'), 'utf8');
  // Keep the protected announcement/options markup real; only the panel is minimal.
  const section = html.match(/<section id="error-display"[\s\S]*?<\/section>/)[0];
  document.body.insertAdjacentHTML('beforeend', section + `
    <div class="info-panel" id="panel-profile" role="dialog" aria-modal="true" aria-hidden="true" hidden>
      <button type="button" class="panel-close">Close</button><a href="#profile">Profile link</a>
    </div>`);
  const script = html.match(/<script>([\s\S]*?getElementById\('error-display'\)[\s\S]*?)<\/script>/)[1];
  const host = new EventTarget();
  host.location = { protocol: 'https:' };
  Object.defineProperty(host, 'retryImmersiveRoom', { get: () => window.retryImmersiveRoom });
  new Function('window', 'document', script)(host, document);
  window.showImmersiveFallback = host.showImmersiveFallback;
  window.clearImmersiveFallback = host.clearImmersiveFallback;
  return host;
}

it.each(['NotAllowedError', 'WrongDocumentError', 'SecurityError'])('retains owned %s and exposes a retryable fallback once', name => {
  installFallback();
  const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const request = pendingRequest();
  new LoadingSystem({ controls }).start();
  document.getElementById('start-btn').click();
  document.dispatchEvent(new Event('pointerlockerror'));
  const reason = new DOMException('Native reason retained', name);
  request.reject(reason);
  // The draft orders the notification before rejection. A later event has no ID.
  request.reject(reason);
  expect(errorLog).not.toHaveBeenCalled();
  expect(warning).toHaveBeenCalledOnce();
  expect(warning.mock.calls[0][1]).toContain(name);
  expect(controls.isLocked).toBe(false);
  expect(document.getElementById('error-display').dataset.fallbackActive).toBe('true');
  expect(document.getElementById('retry-room').hidden).toBe(false);
  expect(document.getElementById('fallback-message').textContent).not.toContain(reason.message);
  document.getElementById('retry-room').click();
  expect(request.native).toHaveBeenCalledTimes(2);
});

it('retains the exact reason in a typed owned refusal', () => {
  window.showImmersiveFallback = vi.fn();
  const request = pendingRequest();
  controls.lock();
  const reason = new DOMException('Browser detail', 'WrongDocumentError');
  request.reject(reason);
  const [error, source] = window.showImmersiveFallback.mock.calls[0];
  expect(error).toBeInstanceOf(PointerLockRequestError);
  expect(error.reason).toBe(reason);
  expect(source).toBe('pointer-lock');
});

it.each([new Error('Unknown app failure'), new DOMException('Unknown engine failure', 'UnknownError'),
  { name: 'WrongDocumentError', message: 'Not a native refusal' }])('keeps unknown owned failures adverse: %s', reason => {
  installFallback();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const request = pendingRequest();
  controls.lock();
  document.dispatchEvent(new Event('pointerlockerror'));
  request.reject(reason);
  expect(log).toHaveBeenCalledExactlyOnceWith('Immersive fallback diagnostic:', reason);
  expect(warn).not.toHaveBeenCalled();
  expect(document.getElementById('error-display').dataset.fallbackKind).toBe('unknown');
});

it('keeps unowned global WrongDocumentError rejections and native events adverse', () => {
  const host = installFallback();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  nativeRequest(() => undefined);
  document.dispatchEvent(new Event('pointerlockerror'));
  const reason = new DOMException('Unowned native failure', 'WrongDocumentError');
  const event = new Event('unhandledrejection', { cancelable: true });
  event.reason = reason;
  host.dispatchEvent(event);
  expect(log).toHaveBeenCalledTimes(2);
  expect(log.mock.calls[1][1]).toBe(reason);
  expect(document.getElementById('error-display').dataset.fallbackActive).toBe('true');
});

it('owns a genuinely rejected native promise without a global rejection', async () => {
  window.showImmersiveFallback = vi.fn();
  const reason = new DOMException('Denied', 'NotAllowedError');
  nativeRequest(() => Promise.reject(reason));
  controls.lock();
  await Promise.resolve();
  expect(window.showImmersiveFallback).toHaveBeenCalledOnce();
  expect(window.showImmersiveFallback.mock.calls[0][0].reason).toBe(reason);
});

it('settles a legacy void request from its event and supports a fresh request', () => {
  window.showImmersiveFallback = vi.fn();
  const native = nativeRequest(() => undefined);
  controls.lock(true);
  document.dispatchEvent(new Event('pointerlockerror'));
  expect(window.showImmersiveFallback).toHaveBeenCalledOnce();
  expect(native).toHaveBeenCalledExactlyOnceWith({ unadjustedMovement: true });
  controls.lock();
  expect(native).toHaveBeenCalledTimes(2);
});

it('handles a synchronous legacy denial and an event fired inside the native call', () => {
  window.showImmersiveFallback = vi.fn();
  nativeRequest(() => { document.dispatchEvent(new Event('pointerlockerror')); });
  controls.lock();
  expect(window.showImmersiveFallback).toHaveBeenCalledOnce();
  controls.dispose();
  nativeRequest(() => { throw new DOMException('Denied synchronously', 'NotAllowedError'); });
  controls.lock();
  expect(window.showImmersiveFallback).toHaveBeenCalledTimes(2);
});

it('serializes pending requests and never claims lock on promise fulfillment', () => {
  const request = pendingRequest();
  controls.lock();
  controls.lock();
  request.resolve();
  expect(request.native).toHaveBeenCalledOnce();
  expect(controls.isLocked).toBe(false);
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: document.body });
  document.dispatchEvent(new Event('pointerlockchange'));
  expect(controls.isLocked).toBe(true);
});

it('ignores disposed and superseded promise callbacks', () => {
  window.showImmersiveFallback = vi.fn();
  const requests = [];
  const native = nativeRequest(() => ({ then: (resolve, reject) => requests.push({ resolve, reject }) }));
  controls.lock();
  requests[0].reject(new DOMException('first', 'NotAllowedError'));
  controls.lock();
  requests[0].reject(new Error('Superseded failure'));
  expect(window.showImmersiveFallback).toHaveBeenCalledOnce();
  controls.dispose();
  requests[1].reject(new Error('Disposed failure'));
  document.dispatchEvent(new Event('pointerlockerror'));
  expect(window.showImmersiveFallback).toHaveBeenCalledOnce();
  controls.lock();
  expect(native).toHaveBeenCalledTimes(2);
});

it('retains installed Three movement, mouse look, change/unlock events and cleanup', () => {
  const request = pendingRequest();
  const locked = vi.fn(), unlocked = vi.fn(), changed = vi.fn();
  controls.addEventListener('lock', locked);
  controls.addEventListener('unlock', unlocked);
  controls.addEventListener('change', changed);
  controls.lock();
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: document.body, writable: true });
  document.dispatchEvent(new Event('pointerlockchange'));
  const before = controls.object.quaternion.clone();
  const mouse = new Event('mousemove');
  mouse.movementX = 20; mouse.movementY = 10;
  document.dispatchEvent(mouse);
  expect(controls.object.quaternion.equals(before)).toBe(false);
  expect(changed).toHaveBeenCalledOnce();
  controls.moveForward(2); controls.moveRight(1);
  expect(controls.object.position.distanceTo(new Vector3())).toBeCloseTo(Math.sqrt(5));
  const exit = vi.fn(() => { document.pointerLockElement = null; document.dispatchEvent(new Event('pointerlockchange')); });
  Object.defineProperty(document, 'exitPointerLock', { configurable: true, value: exit });
  controls.unlock();
  expect(exit).toHaveBeenCalledOnce();
  expect(locked).toHaveBeenCalledOnce(); expect(unlocked).toHaveBeenCalledOnce();
  expect(controls.isLocked).toBe(false);
  controls.dispose(); document.dispatchEvent(mouse);
  expect(changed).toHaveBeenCalledOnce();
  expect(request.native).toHaveBeenCalledOnce();
});

it('owns native panel relock failure and restores recruiter focus on Escape', () => {
  installFallback();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const request = pendingRequest();
  const system = new InteractionSystem({ camera: controls.object, worldState: createWorldState({ playerSpawn: [0, 0], playerHeight: 1.7 }), controls });
  system.closePanels();
  request.reject(new DOMException('Relock denied', 'WrongDocumentError'));
  const trigger = document.querySelector('[data-fallback-panel]');
  trigger.click();
  expect(document.activeElement).toBe(document.querySelector('.panel-close'));
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(document.activeElement).toBe(trigger);
  expect(log).not.toHaveBeenCalled();
});


it('keeps a late modern notification unattributed without a retirement timer', () => {
  window.showImmersiveFallback = vi.fn();
  const request = pendingRequest();
  controls.lock();
  const reason = new DOMException('Denied', 'NotAllowedError');
  request.reject(reason);
  document.dispatchEvent(new Event('pointerlockerror'));
  expect(window.showImmersiveFallback).toHaveBeenCalledTimes(1);
  expect(window.showImmersiveFallback.mock.calls[0][0]).toBeInstanceOf(PointerLockRequestError);
  expect(window.showImmersiveFallback.mock.calls[0][0].reason).toBe(reason);
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps an unowned global rejection adverse after an owned refusal', () => {
  const host = installFallback();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const request = pendingRequest();
  controls.lock();
  request.reject(new DOMException('Owned refusal', 'WrongDocumentError'));
  const reason = new DOMException('Unowned failure', 'WrongDocumentError');
  const event = new Event('unhandledrejection', { cancelable: true });
  event.reason = reason;
  host.dispatchEvent(event);
  expect(log).toHaveBeenCalledExactlyOnceWith('Immersive fallback diagnostic:', reason);
});


it('retires settled ownership while later modern notifications remain unattributed', () => {
  installFallback();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const request = pendingRequest();
  controls.lock();
  document.dispatchEvent(new Event('pointerlockerror'));
  request.reject(new DOMException('Owned refusal', 'NotAllowedError'));
  expect(warn).toHaveBeenCalledOnce();
  expect(log).not.toHaveBeenCalled();
  // Settlement ends ownership; notification timing cannot identify a failure.
  document.dispatchEvent(new Event('pointerlockerror'));
  expect(log).not.toHaveBeenCalled();
  expect(warn).toHaveBeenCalledOnce();
});


it('uses the exact native promise across an error-event task and preserves its unknown reason', async () => {
  window.showImmersiveFallback = vi.fn();
  let reject;
  const native = nativeRequest(() => new Promise((_yes, no) => { reject = no; }));
  const reason = new Error('Actual promised failure');
  controls.lock();
  setTimeout(() => {
    document.dispatchEvent(new Event('pointerlockerror'));
    expect(window.showImmersiveFallback).not.toHaveBeenCalled();
    controls.lock();
    expect(native).toHaveBeenCalledOnce();
    reject(reason);
  }, 0);
  await vi.advanceTimersByTimeAsync(0);
  expect(window.showImmersiveFallback).toHaveBeenCalledExactlyOnceWith(reason, 'unknown');
  document.dispatchEvent(new Event('pointerlockerror'));
  expect(window.showImmersiveFallback).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});

it('releases fulfilled admission after native state is already unlocked before notification', async () => {
  let resolve;
  const native = nativeRequest(() => new Promise(yes => { resolve = yes; }));
  controls.lock();
  controls.lock();
  expect(native).toHaveBeenCalledOnce();
  resolve();
  await Promise.resolve();
  expect(controls.isLocked).toBe(false);
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: null });
  document.dispatchEvent(new Event('pointerlockchange'));
  controls.lock();
  expect(native).toHaveBeenCalledTimes(2);
});

it('keeps a genuinely pending promise serialized through native lock and unlock notifications', () => {
  const request = pendingRequest();
  controls.lock();
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, writable: true, value: document.body });
  document.dispatchEvent(new Event('pointerlockchange'));
  document.pointerLockElement = null;
  document.dispatchEvent(new Event('pointerlockchange'));
  controls.lock();
  expect(request.native).toHaveBeenCalledOnce();
  request.resolve();
  controls.lock();
  expect(request.native).toHaveBeenCalledTimes(2);
});

it('releases legacy admission on an unlocked change without an observed lock', () => {
  const native = nativeRequest(() => undefined);
  controls.lock();
  Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: null });
  document.dispatchEvent(new Event('pointerlockchange'));
  expect(controls.isLocked).toBe(false);
  controls.lock();
  expect(native).toHaveBeenCalledTimes(2);
});

it('does not let an old notification or callback settle the newer promised request', async () => {
  window.showImmersiveFallback = vi.fn();
  const requests = [];
  const native = nativeRequest(() => new Promise((resolve, reject) => requests.push({ resolve, reject })));
  controls.lock();
  requests[0].reject(new DOMException('First refusal', 'NotAllowedError'));
  await Promise.resolve();
  controls.lock();
  document.dispatchEvent(new Event('pointerlockerror'));
  requests[0].reject(new Error('Old callback'));
  controls.lock();
  expect(native).toHaveBeenCalledTimes(2);
  expect(window.showImmersiveFallback).toHaveBeenCalledOnce();
  const unknown = new Error('New request actual reason');
  requests[1].reject(unknown);
  await Promise.resolve();
  expect(window.showImmersiveFallback).toHaveBeenLastCalledWith(unknown, 'unknown');
  expect(window.showImmersiveFallback).toHaveBeenCalledTimes(2);
});

it('ignores duplicate callbacks after fulfillment and stale callbacks after retry or disposal', () => {
  window.showImmersiveFallback = vi.fn();
  const requests = [];
  const native = nativeRequest(() => ({ then: (resolve, reject) => requests.push({ resolve, reject }) }));
  controls.lock();
  requests[0].resolve();
  requests[0].resolve();
  requests[0].reject(new Error('Already fulfilled'));
  expect(window.showImmersiveFallback).not.toHaveBeenCalled();
  controls.lock();
  expect(native).toHaveBeenCalledTimes(2);
  requests[0].reject(new Error('Stale after retry'));
  requests[1].reject(new DOMException('Refused', 'SecurityError'));
  requests[1].resolve();
  requests[1].reject(new Error('Duplicate rejection'));
  expect(window.showImmersiveFallback).toHaveBeenCalledOnce();
  controls.lock();
  controls.dispose();
  requests[2].resolve();
  requests[2].reject(new Error('Disposed'));
  document.dispatchEvent(new Event('pointerlockerror'));
  expect(window.showImmersiveFallback).toHaveBeenCalledOnce();
});

function expectVisibleFocus(element) {
  expect(element).toBeTruthy();
  expect(document.activeElement).toBe(element);
  for (let node = element; node; node = node.parentElement) {
    expect(node.hidden).toBe(false);
    expect(getComputedStyle(node).display).not.toBe('none');
    expect(getComputedStyle(node).visibility).not.toBe('hidden');
  }
}

it('cleans each panel session after repeated Escape before the current button close', () => {
  const host = installFallback();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  host.showImmersiveFallback(new Error('Boot failed'), 'boot');
  const trigger = document.querySelector('[data-fallback-panel]');
  const close = document.querySelector('.panel-close');
  const restore = vi.spyOn(trigger, 'focus');
  const removeButton = vi.spyOn(close, 'removeEventListener');
  const removeDocument = vi.spyOn(document, 'removeEventListener');
  for (let i = 0; i < 3; i++) {
    trigger.click();
    expectVisibleFocus(close);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expectVisibleFocus(trigger);
  }
  restore.mockClear();
  trigger.click();
  close.click();
  expect(restore).toHaveBeenCalledOnce();
  expectVisibleFocus(trigger);
  expect(removeButton.mock.calls.filter(([type]) => type === 'click')).toHaveLength(4);
  expect(removeDocument.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(8);
  restore.mockClear();
  close.click();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(restore).not.toHaveBeenCalled();
});

it('focuses visible retry after keyboard entry/refusal/retry and restores real fallback panel focus', async () => {
  installFallback();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const requests = [];
  const native = nativeRequest(() => new Promise((resolve, reject) => requests.push({ resolve, reject })));
  new LoadingSystem({ controls }).start();
  const start = document.getElementById('start-btn');
  const retry = document.getElementById('retry-room');
  const fallback = document.getElementById('error-display');
  start.focus();
  expectVisibleFocus(start);
  // Native button keyboard activation arrives as click; happy-dom does not synthesize it.
  start.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
  expect(native).toHaveBeenCalledOnce();
  setTimeout(() => {
    document.dispatchEvent(new Event('pointerlockerror'));
    requests[0].reject(new DOMException('Entry refused', 'NotAllowedError'));
  }, 0);
  await vi.advanceTimersByTimeAsync(0);
  expectVisibleFocus(retry);
  expect(fallback.getAttribute('role')).toBe('alert');
  expect(fallback.getAttribute('aria-live')).toBe('assertive');
  expect(fallback.getAttribute('aria-labelledby')).toBe('fallback-title');
  retry.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
  expect(native).toHaveBeenCalledTimes(2);
  expect(fallback.style.display).toBe('none');
  requests[1].reject(new DOMException('Retry refused', 'WrongDocumentError'));
  await Promise.resolve();
  expectVisibleFocus(retry);
  const trigger = fallback.querySelector('[data-fallback-panel]');
  trigger.click();
  const close = document.querySelector('.panel-close');
  expectVisibleFocus(close);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true }));
  expect(document.activeElement).toBe(document.querySelector('#panel-profile a'));
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
  expectVisibleFocus(trigger);
});

it('focuses an available portfolio option when the real fallback has no retry option', () => {
  const host = installFallback();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  document.getElementById('start-btn').focus();
  host.showImmersiveFallback(new Error('No WebGL context'), 'boot');
  expect(document.getElementById('retry-room').hidden).toBe(true);
  expectVisibleFocus(document.querySelector('[data-fallback-panel]'));
});
