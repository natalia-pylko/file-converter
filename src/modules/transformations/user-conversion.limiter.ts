import { Injectable } from '@nestjs/common';

import { TransformationsSettings } from './transformations.settings';

/** Conversions of one user running right now, in this process only. */
@Injectable()
export class UserConversionLimiter {
  private readonly running = new Map<string, number>();

  constructor(private readonly settings: TransformationsSettings) {}

  /** A release function, or `undefined` when the user already runs the maximum. */
  tryAcquire(userId: string): (() => void) | undefined {
    const count = this.running.get(userId) ?? 0;
    if (count >= this.settings.maxConcurrentPerUser) {
      return undefined;
    }
    this.running.set(userId, count + 1);
    let released = false;
    return () => {
      // A second call must not free a slot of another conversion.
      if (released) return;
      released = true;
      this.release(userId);
    };
  }

  private release(userId: string): void {
    const count = (this.running.get(userId) ?? 1) - 1;
    if (count > 0) {
      this.running.set(userId, count);
    } else {
      this.running.delete(userId);
    }
  }
}
