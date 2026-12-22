import { Injectable, OnModuleInit } from '@nestjs/common';

import { ConverterRegistry } from '../converter.registry';
import { TransformationsSettings } from '../transformations.settings';
import { createImageConverter } from './create-image-converter';
import { IMAGE_SOURCES, IMAGE_TARGETS } from './image-format.constants';
import { ImageConversionProcesses } from './process/image-conversion.processes';

/** Every pair of different image formats is one registered converter. */
@Injectable()
export class ImageConvertersRegistrar implements OnModuleInit {
  constructor(
    private readonly registry: ConverterRegistry,
    private readonly processes: ImageConversionProcesses,
    private readonly settings: TransformationsSettings,
  ) {}

  onModuleInit(): void {
    for (const source of IMAGE_SOURCES) {
      for (const target of IMAGE_TARGETS.filter((format) => format !== source)) {
        this.registry.register(
          createImageConverter(source, target, this.processes, this.settings.maxOutputBytes),
        );
      }
    }
  }
}
