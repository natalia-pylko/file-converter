import { ApiProperty } from '@nestjs/swagger';

import { IMAGE_SOURCES, IMAGE_TARGETS } from '../image-format.constants';

export class ImageDirectionDto {
  @ApiProperty({ enum: IMAGE_SOURCES, example: 'png' })
  source: string;

  @ApiProperty({ enum: IMAGE_TARGETS, isArray: true, example: ['jpeg'] })
  target: string[];
}
