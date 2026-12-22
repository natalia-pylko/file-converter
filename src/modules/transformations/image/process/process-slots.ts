import { ConversionPoolBusyError } from '../../conversion-pool-busy.error';

/** At most `limit` holders at once and `queue` waiting; first come, first served. */
export class ProcessSlots {
  private taken = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(
    private readonly limit: number,
    private readonly queue: number,
  ) {}

  /** Resolves with the function that gives the place back; rejects when full or cancelled. */
  async acquire(signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted();
    if (this.taken < this.limit) {
      this.taken += 1;
    } else if (this.waiting.length < this.queue) {
      await this.wait(signal);
    } else {
      throw new ConversionPoolBusyError();
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.release();
    };
  }

  private wait(signal: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        this.waiting.splice(this.waiting.indexOf(enter), 1);
        reject(signal.reason as Error);
      };
      const enter = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      this.waiting.push(enter);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  private release(): void {
    const next = this.waiting.shift();
    // The place passes straight to the next one, so nobody can slip in between.
    if (next) next();
    else this.taken -= 1;
  }
}
