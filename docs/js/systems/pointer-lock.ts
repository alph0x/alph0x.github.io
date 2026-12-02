/** Own native pointer-lock requests while retaining Three.js camera and movement behavior. */
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import type { Camera } from 'three';
import type { ControlsLike } from '../core.js';

/** Only a refusal of a request made here can carry this recoverable outcome. */
export class PointerLockRequestError extends Error {
  readonly recoverable = true;
  readonly reason: DOMException;

  constructor(reason: DOMException) {
    super(`Pointer lock request refused (${reason.name}): ${reason.message.slice(0, 240)}`);
    this.name = 'PointerLockRequestError';
    this.reason = reason;
  }
}

function ownedFailure(reason: unknown): unknown {
  return reason instanceof DOMException &&
    ['NotAllowedError', 'WrongDocumentError', 'SecurityError'].includes(reason.name)
    ? new PointerLockRequestError(reason) : reason;
}

function reportFailure(error: unknown): void {
  if (window.showImmersiveFallback) {
    window.showImmersiveFallback(error, error instanceof PointerLockRequestError ? 'pointer-lock' : 'unknown');
  } else if (error instanceof PointerLockRequestError) {
    console.warn(error.message);
  } else {
    console.error('Pointer lock request failed:', error);
  }
}

/** Keep synchronous legacy controls and panel relock on the same failure path. */
export function requestRoomPointerLock(controls: Pick<ControlsLike, 'lock'>): void {
  try {
    controls.lock();
  } catch (error) {
    reportFailure(ownedFailure(error));
  }
}

type Request = {
  settled: boolean;
  promise: boolean | null;
  errorEvent: boolean;
  changed: boolean;
};

export class OwnedPointerLockControls extends PointerLockControls {
  private _request: Request | null = null;
  private _modernObserved = false;
  private _disposed = false;
  private readonly _changed = () => {
    const request = this._request;
    if (!request) return;
    request.changed = true;
    // Only the legacy void API uses document events as its outcome contract.
    // A promised request stays serialized until its own promise settles.
    if (request.promise === false) this._settle(request);
  };

  constructor(camera: Camera, element: HTMLElement) {
    // Three binds this listener in its constructor and uses it in connect/dispose.
    // Its installed API exposes no error event; replace only that bound callback.
    super(camera, null);
    const listeners = this as unknown as { _onPointerlockError: () => void };
    if (typeof listeners._onPointerlockError !== 'function') {
      throw new Error('PointerLockControls error listener integration is unavailable');
    }
    listeners._onPointerlockError = () => this._onRequestError();
    this.addEventListener('lock', this._changed);
    this.addEventListener('unlock', this._changed);
    this.connect(element);
  }

  override lock(unadjustedMovement = false): void {
    if (this._disposed || this.isLocked || (this._request && !this._request.settled)) return;
    const request: Request = { settled: false, promise: null, errorEvent: false, changed: false };
    this._request = request;
    try {
      // Call the actual native API in the initiating user gesture. Three.lock()
      // discards its promise, so it cannot be used for request ownership.
      const result = this.domElement!.requestPointerLock({ unadjustedMovement });
      request.promise = !!result && typeof result.then === 'function';
      if (request.promise) {
        if (request.errorEvent && !this._modernObserved) {
          console.debug('Unattributed pointerlockerror notification');
        }
        this._modernObserved = true;
        result.then(() => this._settle(request), reason => this._fail(request, ownedFailure(reason)));
      } else if (request.errorEvent) {
        this._fail(request, new PointerLockRequestError(new DOMException('The browser denied the request', 'NotAllowedError')));
      } else if (request.changed) {
        this._settle(request);
      }
    } catch (error) {
      this._fail(request, ownedFailure(error));
    }
  }

  private _settle(request: Request): boolean {
    if (this._disposed || this._request !== request || request.settled) return false;
    request.settled = true;
    this._request = null;
    return true;
  }

  private _fail(request: Request, error: unknown): void {
    if (this._settle(request)) reportFailure(error);
  }

  private _onRequestError(): void {
    const request = this._request;
    // Modern document notifications carry no request or rejection identity,
    // even after settlement or during a fresh request. Keep legacy outcomes.
    if (this._modernObserved && request?.promise !== false) {
      console.debug('Unattributed pointerlockerror notification');
      if (request) request.errorEvent = true;
      return;
    }
    if (!request) {
      reportFailure(new Error('Pointer Lock error without an owned request'));
      return;
    }
    request.errorEvent = true;
    // Events have no request identity. While a promise is pending, only that
    // exact promise can settle it or supply its reason (including unknown errors).
    // Legacy void requests have only document events and cannot disambiguate a
    // delayed old notification from their own notification during a retry.
    if (request.promise === false) {
      this._fail(request, new PointerLockRequestError(new DOMException('The browser denied the request', 'NotAllowedError')));
    }
  }

  override dispose(): void {
    this._disposed = true;
    this._request = null;
    this.removeEventListener('lock', this._changed);
    this.removeEventListener('unlock', this._changed);
    super.dispose();
  }
}
