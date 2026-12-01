/**
 * @fileoverview Loading screen + start screen wiring.
 */

import type { ControlsLike } from '../core.js';
import { requestRoomPointerLock } from './pointer-lock.js';

export type PointerLockLike = ControlsLike;

export class LoadingSystem {
  controls: PointerLockLike;
  private _timers = new Set<ReturnType<typeof setTimeout>>();
  private _listeners: Array<() => void> = [];
  private _generation = 0;
  private _retry: (() => void) | null = null;
  private _resolved = false;
  private _presentationCancelled = false;
  private _recruiterPanel: HTMLElement | null = null;
  private _recruiterTrigger: HTMLElement | null = null;

  constructor({ controls }: { controls: PointerLockLike }) {
    this.controls = controls;
  }

  /** Start the loading screen and track real asset load progress. */
  start(promises: Promise<unknown>[] = []): void {
    this.cleanup();
    this._presentationCancelled = false;
    this._resolved = false;
    const generation = this._generation;
    const loadBar = document.getElementById('loading-bar-fill') as HTMLElement | null;
    const total = Math.max(1, promises.length);
    let settled = 0;

    const updateBar = () => {
      if (this._presentationCancelled || generation !== this._generation) return;
      settled++;
      const pct = Math.min(100, Math.round((settled / total) * 100));
      if (loadBar) loadBar.style.width = pct + '%';
      if (pct >= 100 && !this._resolved) {
        this._resolved = true;
        this._timer(() => this._showStart(), 300);
      }
    };

    for (const p of promises) {
      p.then(updateBar, updateBar);
    }

    // Safety timeout: if something silently fails, don't hang forever
    this._timer(() => {
      if (!this._resolved) {
        this._resolved = true;
        this._showStart();
      }
    }, 8000);

    this._bindStartScreen();
    this._retry = () => this._attemptPointerLock();
    window.retryImmersiveRoom = this._retry;
  }

  cancelPresentation(): void {
    this._presentationCancelled = true;
  }

  cleanup(): void {
    this._generation++;
    for (const timer of this._timers) clearTimeout(timer);
    this._timers.clear();
    for (const remove of this._listeners) remove();
    this._listeners = [];
    if (window.retryImmersiveRoom === this._retry) delete window.retryImmersiveRoom;
    this._retry = null;
  }

  private _timer(callback: () => void, delay: number): void {
    const timer = setTimeout(() => { this._timers.delete(timer); callback(); }, delay);
    this._timers.add(timer);
  }

  private _listen(target: EventTarget, type: string, listener: EventListener, capture = false): void {
    target.addEventListener(type, listener, capture);
    this._listeners.push(() => target.removeEventListener(type, listener, capture));
  }

  private _showStart(): void {
    if (this._presentationCancelled) return;
    (document.getElementById('loading') as HTMLElement).style.display = 'none';
    (document.getElementById('start-screen') as HTMLElement).style.display = 'flex';
  }

  private _bindStartScreen(): void {
    const startScreen = document.getElementById('start-screen') as HTMLElement | null;
    const startButton = document.getElementById('start-btn') as HTMLElement | null;

    if (startButton) this._listen(startButton, 'click', () => this._attemptPointerLock());

    document.querySelectorAll<HTMLElement>('[data-recruiter-panel]').forEach((trigger) => {
      this._listen(trigger, 'click', () => {
        const panelId = trigger.dataset.recruiterPanel;
        const panel = panelId ? document.getElementById(panelId) : null;
        if (!panel || !startScreen) return;

        document.querySelectorAll('.info-panel').forEach((item) => item.classList.remove('active'));
        this._recruiterPanel = panel;
        this._recruiterTrigger = trigger;
        panel.classList.add('active');
        startScreen.style.display = 'none';
        (panel.querySelector('.panel-close') as HTMLElement | null)?.focus();
      });
    });

    document.querySelectorAll<HTMLElement>('.panel-close').forEach((closeButton) => {
      this._listen(closeButton, 'click', (event) => {
        if (closeButton.closest('.info-panel') !== this._recruiterPanel) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        this._closeRecruiterPanel();
      }, true);
    });

    this._listen(document, 'keydown', (event) => {
      if ((event as KeyboardEvent).key !== 'Escape' || !this._recruiterPanel) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      this._closeRecruiterPanel();
    }, true);

    if (typeof this.controls.addEventListener === 'function') {
      const onUnlock = () => {
        const panelOpen = document.querySelectorAll('.info-panel.active').length > 0;
        if (!panelOpen) (document.getElementById('start-screen') as HTMLElement).style.display = 'flex';
      };
      const onLock = () => {
        (document.getElementById('start-screen') as HTMLElement).style.display = 'none';
      };
      this.controls.addEventListener('unlock', onUnlock);
      this.controls.addEventListener('lock', onLock);
      this._listeners.push(() => {
        this.controls.removeEventListener?.('unlock', onUnlock);
        this.controls.removeEventListener?.('lock', onLock);
      });
    }
  }

  private _closeRecruiterPanel(): void {
    this._recruiterPanel?.classList.remove('active');
    this._recruiterPanel?.classList.remove('terminal-mode');
    this._recruiterPanel = null;
    (document.getElementById('start-screen') as HTMLElement | null)?.style.setProperty('display', 'flex');
    this._recruiterTrigger?.focus();
    this._recruiterTrigger = null;
  }

  private _attemptPointerLock(): void {
    const startScreen = document.getElementById('start-screen') as HTMLElement | null;
    if (startScreen) startScreen.style.display = 'none';
    window.clearImmersiveFallback?.();
    if (typeof this.controls.lock !== 'function') return;
    requestRoomPointerLock(this.controls);
  }
}
