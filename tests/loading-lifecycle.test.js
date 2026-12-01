import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoadingSystem } from '../docs/js/systems/loading.js';

describe('Loading presentation timing and controls', () => {
  let loading;
  let controls;
  let handlers;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = `
      <div id="loading"><div id="loading-bar-fill"></div></div>
      <div id="start-screen" style="display:none">
        <button id="start-btn">Enter</button>
        <button data-recruiter-panel="profile">Profile</button>
      </div>
      <div class="info-panel" id="profile"><button class="panel-close">Close</button></div>`;
    handlers = {};
    controls = {
      isLocked: false, lock: vi.fn(), unlock: vi.fn(),
      addEventListener: vi.fn((event, handler) => { handlers[event] = handler; }),
    };
    loading = new LoadingSystem({ controls });
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete window.retryImmersiveRoom;
    delete window.showImmersiveFallback;
    delete window.clearImmersiveFallback;
  });

  const startDisplay = () => document.getElementById('start-screen').style.display;

  it.each(['resolve', 'reject'])('retains the exact 300 ms desktop delay after %s', async (settlement) => {
    let finish;
    const build = new Promise((resolve, reject) => { finish = settlement === 'resolve' ? resolve : reject; });
    loading.start([build]);
    finish();
    await vi.advanceTimersByTimeAsync(299);
    expect(document.getElementById('loading-bar-fill').style.width).toBe('100%');
    expect(startDisplay()).toBe('none');
    await vi.advanceTimersByTimeAsync(1);
    expect(startDisplay()).toBe('flex');
    expect(document.getElementById('loading').style.display).toBe('none');
  });

  it('retains the exact 8000 ms desktop safety presentation for a pending build', async () => {
    loading.start([new Promise(() => {})]);
    await vi.advanceTimersByTimeAsync(7999);
    expect(startDisplay()).toBe('none');
    await vi.advanceTimersByTimeAsync(1);
    expect(startDisplay()).toBe('flex');
  });

  it('preserves pointer lock, retry and recruiter controls', async () => {
    loading.start([Promise.resolve()]);
    await vi.advanceTimersByTimeAsync(300);
    const trigger = document.querySelector('[data-recruiter-panel]');
    trigger.click();
    expect(document.getElementById('profile').classList.contains('active')).toBe(true);
    expect(startDisplay()).toBe('none');
    document.querySelector('.panel-close').click();
    expect(startDisplay()).toBe('flex');
    expect(document.activeElement).toBe(trigger);
    document.getElementById('start-btn').click();
    expect(controls.lock).toHaveBeenCalledTimes(1);
    handlers.lock();
    expect(startDisplay()).toBe('none');
    handlers.unlock();
    expect(startDisplay()).toBe('flex');
    window.retryImmersiveRoom();
    expect(controls.lock).toHaveBeenCalledTimes(2);
    expect(startDisplay()).toBe('none');
  });
});
