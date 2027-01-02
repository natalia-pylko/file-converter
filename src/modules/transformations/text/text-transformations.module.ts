import { Module } from '@nestjs/common';

import { TransformationsModule } from '../transformations.module';
import { ConvertController } from './convert.controller';
import { TextConversionPool } from './pool/text-conversion.pool';
import { TextConvertersRegistrar } from './text-converters.registrar';
import { TextTransformationsSettings } from './text-transformations.settings';

@Module({
  imports: [TransformationsModule],
  controllers: [ConvertController],
  providers: [TextTransformationsSettings, TextConversionPool, TextConvertersRegistrar],
})
export class TextTransformationsModule {}
