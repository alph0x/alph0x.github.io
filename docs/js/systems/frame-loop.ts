/** Owns at most one native animation frame and invalidates callbacks after stop. */
export class FrameLoop {
  private pending: number | null = null;
  private generation = 0;
  private running = false;
  private disposed = false;

  constructor(
    private readonly frame: (isCurrent: () => boolean, time: number) => void,
    private readonly request: (callback: FrameRequestCallback) => number = (callback) => requestAnimationFrame(callback),
    private readonly cancel: (id: number) => void = (id) => cancelAnimationFrame(id),
    private readonly clock: () => number = () => performance.now(),
  ) {}

  start(): boolean {
    if (this.running || this.disposed) return false;
    this.running = true;
    const generation = ++this.generation;
    const current = () => this.running && this.generation === generation;
    const tick = () => {
      if (!current()) return;
      this.pending = this.request(tick);
      this.frame(current, this.clock());
    };
    this.pending = this.request(tick);
    return true;
  }

  stop(): void {
    this.running = false;
    this.generation++;
    if (this.pending !== null) this.cancel(this.pending);
    this.pending = null;
  }

  dispose(): void {
    this.stop();
    this.disposed = true;
  }
}
