import { ApiProperty } from '@nestjs/swagger';

import { TEXT_FORMATS } from '../formats/text-format.constants';

export class ConvertDirectionDto {
  @ApiProperty({ enum: TEXT_FORMATS, example: 'csv' })
  source: string;

  @ApiProperty({ enum: TEXT_FORMATS, isArray: true, example: ['json', 'xml', 'yaml'] })
  target: string[];
}
