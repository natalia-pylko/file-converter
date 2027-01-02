import { extname, join } from 'node:path';

import { Injectable } from '@nestjs/common';

import { ConfigService } from '@/core/config/config.service';

import type { ImageSource } from './image-format.types';

@Injectable()
export class ImageTransformationsSettings {
  readonly maxInputBytes: Readonly<Record<ImageSource, number>>;
  /** Conversions running at once, each in its own process. */
  readonly processes: number;
  /** Conversions waiting for a process; the next one is refused. */
  readonly queue: number;
  /** .ts under Jest, .js in the build: the same kind of file as this one. */
  readonly workerFile: string = join(
    __dirname,
    'process',
    `image-conversion.worker${extname(__filename)}`,
  );

  constructor(config: ConfigService) {
    this.maxInputBytes = {
      png: config.get('TRANSFORM_PNG_MAX_BYTES'),
      jpeg: config.get('TRANSFORM_JPEG_MAX_BYTES'),
      svg: config.get('TRANSFORM_SVG_MAX_BYTES'),
    };
    this.processes = config.get('TRANSFORM_IMAGE_PROCESSES');
    this.queue = config.get('TRANSFORM_IMAGE_QUEUE');
  }
}
