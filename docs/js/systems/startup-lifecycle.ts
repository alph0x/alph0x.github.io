function isDocumentLoaded(): boolean { return document.readyState === 'complete'; }

/** Waits for the real document load while allowing scene setup to run independently. */
export class StartupLifecycle {
  private removeLoadListener: () => void = () => {};
  private readonly loaded: Promise<void>;

  constructor() {
    this.loaded = new Promise((resolve) => {
      if (document.readyState === 'complete') { resolve(); return; }
      const onLoad = () => { this.removeLoadListener(); resolve(); };
      this.removeLoadListener = () => window.removeEventListener('load', onLoad);
      window.addEventListener('load', onLoad);
      if (isDocumentLoaded()) onLoad();
    });
  }

  async wait(scene: Promise<void>): Promise<void> {
    try { await Promise.all([scene, this.loaded]); }
    finally { this.cancel(); }
  }

  cancel(): void { this.removeLoadListener(); }
}
