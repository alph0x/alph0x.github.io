import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PerspectiveCamera } from 'three';
import { OwnedPointerLockControls, PointerLockRequestError } from '../docs/js/systems/pointer-lock.js';

let controls, native, requests, diagnostic, errorLog;
beforeEach(() => {
  delete document.pointerLockElement;
  requests = [];
  native = vi.fn(() => new Promise((resolve, reject) => requests.push({ resolve, reject })));
  Object.defineProperty(document.body, 'requestPointerLock', { configurable: true, value: native });
  window.showImmersiveFallback = vi.fn();
  diagnostic = vi.spyOn(console, 'debug').mockImplementation(() => {});
  errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
  controls = new OwnedPointerLockControls(new PerspectiveCamera(), document.body);
});
afterEach(() => {
  controls.dispose();
  vi.restoreAllMocks();
  delete window.showImmersiveFallback;
  delete document.pointerLockElement;
  delete document.body.requestPointerLock;
});

function notify() {
  document.dispatchEvent(new Event('pointerlockerror'));
}

it.each(['NotAllowedError', 'WrongDocumentError', 'SecurityError'])(
  'records a notification after actual %s rejection without a second failure', async name => {
    const reason = new DOMException('Actual native refusal', name);
    controls.lock();
    requests[0].reject(reason);
    await Promise.resolve();
    expect(window.showImmersiveFallback).toHaveBeenCalledOnce();
    const [failure, source] = window.showImmersiveFallback.mock.calls[0];
    expect(failure).toBeInstanceOf(PointerLockRequestError);
    expect(failure.reason).toBe(reason);
    expect(source).toBe('pointer-lock');
    notify();
    expect(window.showImmersiveFallback).toHaveBeenCalledOnce();
    expect(diagnostic).toHaveBeenCalled();
    expect(errorLog).not.toHaveBeenCalled();
    controls.lock();
    expect(native).toHaveBeenCalledTimes(2);
  },
);

it('records notifications after fulfillment without inventing failure or native lock state', async () => {
  controls.lock();
  requests[0].resolve();
  await Promise.resolve();
  notify();
  notify();
  expect(window.showImmersiveFallback).not.toHaveBeenCalled();
  expect(errorLog).not.toHaveBeenCalled();
  expect(diagnostic).toHaveBeenCalledTimes(2);
  expect(controls.isLocked).toBe(false);
  expect(document.pointerLockElement).toBeUndefined();
  controls.lock();
  expect(native).toHaveBeenCalledTimes(2);
});

it.each(['before rejection', 'between requests', 'during retry'])(
  'keeps a notification %s unattributed and serializes only the actual pending promise', async timing => {
    controls.lock();
    if (timing === 'before rejection') notify();
    const reason = new DOMException('First refusal', 'NotAllowedError');
    requests[0].reject(reason);
    await Promise.resolve();
    if (timing === 'between requests') notify();
    controls.lock();
    if (timing === 'during retry') notify();
    controls.lock();
    expect(native).toHaveBeenCalledTimes(2);
    expect(window.showImmersiveFallback).toHaveBeenCalledOnce();
    expect(window.showImmersiveFallback.mock.calls[0][0].reason).toBe(reason);
    expect(diagnostic).toHaveBeenCalled();
    expect(errorLog).not.toHaveBeenCalled();
    requests[1].resolve();
    await Promise.resolve();
    expect(controls.isLocked).toBe(false);
    controls.lock();
    expect(native).toHaveBeenCalledTimes(3);
  },
);

it.each([new Error('Unknown rejection'), new DOMException('Unknown native rejection', 'UnknownError'),
  { name: 'WrongDocumentError', message: 'Not a DOMException' }])(
  'retains the exact actual unknown reason after a modern notification: %s', async reason => {
    controls.lock();
    notify();
    expect(window.showImmersiveFallback).not.toHaveBeenCalled();
    requests[0].reject(reason);
    await Promise.resolve();
    expect(window.showImmersiveFallback).toHaveBeenCalledExactlyOnceWith(reason, 'unknown');
    expect(window.showImmersiveFallback.mock.calls[0][0]).toBe(reason);
    notify();
    expect(window.showImmersiveFallback).toHaveBeenCalledOnce();
    expect(diagnostic).toHaveBeenCalled();
  },
);

it('defers a notification inside the first native call to the returned thenable outcome', () => {
  let reject;
  native.mockImplementation(() => {
    notify();
    return { then: (_resolve, no) => { reject = no; } };
  });
  controls.lock();
  controls.lock();
  expect(native).toHaveBeenCalledOnce();
  expect(window.showImmersiveFallback).not.toHaveBeenCalled();
  expect(diagnostic).toHaveBeenCalled();
  const reason = new Error('Actual thenable rejection');
  reject(reason);
  expect(window.showImmersiveFallback).toHaveBeenCalledExactlyOnceWith(reason, 'unknown');
  expect(window.showImmersiveFallback.mock.calls[0][0]).toBe(reason);
});

it('keeps an actual synchronous unknown throw adverse after modern fulfillment', async () => {
  controls.lock();
  requests[0].resolve();
  await Promise.resolve();
  const reason = new Error('Actual synchronous failure');
  native.mockImplementation(() => { throw reason; });
  controls.lock();
  expect(window.showImmersiveFallback).toHaveBeenCalledExactlyOnceWith(reason, 'unknown');
  expect(window.showImmersiveFallback.mock.calls[0][0]).toBe(reason);
});

it('preserves an explicit legacy void outcome even after observing the modern API', async () => {
  controls.lock();
  requests[0].resolve();
  await Promise.resolve();
  native.mockImplementation(() => undefined);
  controls.lock();
  notify();
  expect(window.showImmersiveFallback).toHaveBeenCalledOnce();
  expect(window.showImmersiveFallback.mock.calls[0][0]).toBeInstanceOf(PointerLockRequestError);
  controls.lock();
  expect(native).toHaveBeenCalledTimes(3);
});
