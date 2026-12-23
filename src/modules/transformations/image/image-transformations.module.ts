import { Module } from '@nestjs/common';

import { TransformationsModule } from '../transformations.module';
import { ImageConvertController } from './image-convert.controller';
import { ImageConvertersRegistrar } from './image-converters.registrar';
import { ImageTransformationsSettings } from './image-transformations.settings';
import { ImageConversionProcesses } from './process/image-conversion.processes';

@Module({
  imports: [TransformationsModule],
  controllers: [ImageConvertController],
  providers: [ImageTransformationsSettings, ImageConversionProcesses, ImageConvertersRegistrar],
})
export class ImageTransformationsModule {}
