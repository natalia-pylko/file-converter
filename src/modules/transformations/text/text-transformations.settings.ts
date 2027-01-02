import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

import type { TextFormat } from './formats/text-format.types';

@Injectable()
export class TextTransformationsSettings {
  readonly maxInputBytes: Readonly<Record<TextFormat, number>>;
  /** Conversions running at once. */
  readonly poolThreads: number;
  /** Conversions waiting for a thread; the next one is refused. */
  readonly poolQueue: number;
  readonly workerMemoryMb: number;

  constructor(config: ConfigService) {
    this.maxInputBytes = {
      csv: config.get('TRANSFORM_CSV_MAX_BYTES'),
      json: config.get('TRANSFORM_JSON_MAX_BYTES'),
      xml: config.get('TRANSFORM_XML_MAX_BYTES'),
      yaml: config.get('TRANSFORM_YAML_MAX_BYTES'),
    };
    this.poolThreads = config.get('TRANSFORM_POOL_THREADS');
    this.poolQueue = config.get('TRANSFORM_POOL_QUEUE');
    this.workerMemoryMb = config.get('TRANSFORM_WORKER_MEMORY_MB');
  }
}
