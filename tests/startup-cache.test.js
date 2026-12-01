import { expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { scheduleStartupCache } from '../docs/js/systems/startup-cache.js';

function runEntry(window, document, navigator) {
  const html = readFileSync(resolve(__dirname, '../docs/index.html'), 'utf8');
  const script = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)]
    .map(match => match[1]).find(body => body.includes('serviceWorker'));
  expect(script).toBeTruthy();
  // Execute the real entry with an explicit module import port.
  const body = script.replace(/import \{ scheduleStartupCache \} from '[^']+';/, '');
  new Function('window', 'document', 'navigator', 'scheduleStartupCache', body)(
    window, document, navigator, () => scheduleStartupCache(window, document, navigator));
}

it('registers only after window load, once, without changing the worker URL', () => {
  const window = new EventTarget();
  const register = vi.fn(() => Promise.resolve());
  runEntry(window, { readyState: 'loading' }, { serviceWorker: { register } });
  expect(register).not.toHaveBeenCalled();
  window.dispatchEvent(new Event('load'));
  window.dispatchEvent(new Event('load'));
  expect(register).toHaveBeenCalledExactlyOnceWith('/sw.js');
});

it('registers once when the entry is evaluated after load', () => {
  const window = new EventTarget();
  const register = vi.fn(() => Promise.resolve());
  runEntry(window, { readyState: 'complete' }, { serviceWorker: { register } });
  window.dispatchEvent(new Event('load'));
  expect(register).toHaveBeenCalledExactlyOnceWith('/sw.js');
});


it('deduplicates scheduling before and after load on the same window', () => {
  const host = new EventTarget();
  const register = vi.fn(() => Promise.resolve());
  const browser = { serviceWorker: { register } };
  scheduleStartupCache(host, { readyState: 'interactive' }, browser);
  scheduleStartupCache(host, { readyState: 'interactive' }, browser);
  expect(register).not.toHaveBeenCalled();
  host.dispatchEvent(new Event('load'));
  scheduleStartupCache(host, { readyState: 'complete' }, browser);
  expect(register).toHaveBeenCalledExactlyOnceWith('/sw.js');
});

it('does nothing when service workers are unsupported', () => {
  const host = new EventTarget();
  const listen = vi.spyOn(host, 'addEventListener');
  scheduleStartupCache(host, { readyState: 'loading' }, {});
  expect(listen).not.toHaveBeenCalled();
});

it('owns an optional registration rejection without retrying', async () => {
  const host = new EventTarget();
  const register = vi.fn(() => Promise.reject(new Error('Offline cache unavailable')));
  scheduleStartupCache(host, { readyState: 'complete' }, { serviceWorker: { register } });
  await Promise.resolve();
  host.dispatchEvent(new Event('load'));
  expect(register).toHaveBeenCalledOnce();
});
