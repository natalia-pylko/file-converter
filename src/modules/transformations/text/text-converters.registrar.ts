import { Injectable, OnModuleInit } from '@nestjs/common';

import { ConverterRegistry } from '../converter.registry';
import { TransformationsSettings } from '../transformations.settings';
import { createTextConverter } from './create-text-converter';
import { TEXT_FORMATS } from './formats/text-format.constants';
import { TextConversionPool } from './pool/text-conversion.pool';

/** Every pair of different text formats is one registered converter. */
@Injectable()
export class TextConvertersRegistrar implements OnModuleInit {
  constructor(
    private readonly registry: ConverterRegistry,
    private readonly pool: TextConversionPool,
    private readonly settings: TransformationsSettings,
  ) {}

  onModuleInit(): void {
    for (const source of TEXT_FORMATS) {
      for (const target of TEXT_FORMATS.filter((format) => format !== source)) {
        this.registry.register(
          createTextConverter(source, target, this.pool, this.settings.maxOutputBytes),
        );
      }
    }
  }
}
