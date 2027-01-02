import { Injectable } from '@nestjs/common';

import type { UserDataEraser } from './erasure.types';

/** Filled by the modules in `onModuleInit`, read after startup. */
@Injectable()
export class UserDataErasers {
  private readonly erasers = new Map<string, UserDataEraser>();
  private readonly covered = new Set<string>();

  register(eraser: UserDataEraser): void {
    if (this.erasers.has(eraser.name)) {
      throw new Error(`User data eraser "${eraser.name}" is already registered`);
    }
    this.erasers.set(eraser.name, eraser);
  }

  /** Tables that the final anonymization cleans itself. */
  markCovered(tables: readonly string[]): void {
    for (const table of tables) {
      this.covered.add(table);
    }
  }

  all(): readonly UserDataEraser[] {
    return [...this.erasers.values()];
  }

  coveredTables(): ReadonlySet<string> {
    return new Set([...this.covered, ...this.all().flatMap((eraser) => eraser.tables)]);
  }
}
