import { Module } from '@nestjs/common';

import { TransformationsModule } from '../transformations.module';
import { TextConversionPool } from './pool/text-conversion.pool';
import { TextConvertersRegistrar } from './text-converters.registrar';
import { TextTransformationsSettings } from './text-transformations.settings';

@Module({
  imports: [TransformationsModule],
  providers: [TextTransformationsSettings, TextConversionPool, TextConvertersRegistrar],
})
export class TextTransformationsModule {}
