import { resolve } from 'node:path';

import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

/** Limits shared by every kind of conversion; e2e replace the provider. */
@Injectable()
export class TransformationsSettings {
  readonly tempDir: string;
  /** Course 4.2.1: one conversion, waiting in the queue included. */
  readonly timeoutMs: number = 30_000;
  readonly maxOutputBytes: number = 50 * 1024 * 1024;
  /** Text and images together; the next one gets 429. */
  readonly maxConcurrentPerUser: number;

  constructor(config: ConfigService) {
    this.tempDir = resolve(config.get('TRANSFORM_TEMP_DIR'));
    this.maxConcurrentPerUser = config.get('TRANSFORM_USER_CONCURRENCY');
  }
}
