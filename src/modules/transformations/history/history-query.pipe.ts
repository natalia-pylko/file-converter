import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

import { StrictBodyPipe } from '@/core/validation/strict-body.pipe';
import { ConverterRegistry } from '../converter.registry';
import { TransformationType } from '../transformation-type.enum';
import { HistoryQueryDto } from './dto/history-query.dto';
import {
  DATE_MESSAGE,
  HISTORY_DEFAULT_LIMIT,
  HISTORY_PARAMS,
  PERIOD_MESSAGE,
  SOURCE_FORMAT_MESSAGE,
  TARGET_FORMAT_MESSAGE,
  UNKNOWN_PARAM_MESSAGE,
} from './history.constants';
import type { HistoryInput } from './history.types';

/** Query strings → the canonical query; the cursor stays raw and is checked by the service. */
@Injectable()
export class HistoryQueryPipe implements PipeTransform<unknown, Promise<HistoryInput>> {
  private readonly strict = new StrictBodyPipe(HistoryQueryDto, HISTORY_PARAMS, {
    unknownMessage: UNKNOWN_PARAM_MESSAGE,
  });

  constructor(private readonly registry: ConverterRegistry) {}

  async transform(value: unknown): Promise<HistoryInput> {
    const dto = await this.strict.transform(value);
    this.checkFormats(dto);
    const createdAtFrom = toCanonicalDate(dto.createdAtFrom);
    const createdAtTo = toCanonicalDate(dto.createdAtTo);
    // Canonical ISO strings of one width compare as dates.
    if (createdAtFrom !== null && createdAtTo !== null && createdAtFrom >= createdAtTo) {
      throw new BadRequestException([PERIOD_MESSAGE]);
    }
    return {
      query: {
        limit: dto.limit === undefined ? HISTORY_DEFAULT_LIMIT : Number(dto.limit),
        type: dto.type ?? null,
        sourceFormat: dto.sourceFormat ?? null,
        targetFormat: dto.targetFormat ?? null,
        status: dto.status ?? null,
        createdAtFrom,
        createdAtTo,
      },
      cursor: dto.cursor ?? null,
    };
  }

  // Read per request: the converter modules fill the registry after this pipe may be built.
  private checkFormats({ sourceFormat, targetFormat }: HistoryQueryDto): void {
    const directions = Object.values(TransformationType).flatMap((type) =>
      this.registry.directions(type),
    );
    if (sourceFormat !== undefined && !directions.some((d) => d.source === sourceFormat)) {
      throw new BadRequestException([SOURCE_FORMAT_MESSAGE]);
    }
    if (targetFormat !== undefined && !directions.some((d) => d.target.includes(targetFormat))) {
      throw new BadRequestException([TARGET_FORMAT_MESSAGE]);
    }
  }
}

function toCanonicalDate(value: string | undefined): string | null {
  if (value === undefined) return null;
  const time = Date.parse(value);
  const canonical = Number.isNaN(time) ? '' : new Date(time).toISOString();
  // The round trip rejects 30 February, which Date would quietly move to March.
  if (canonical.slice(0, 19) !== value.slice(0, 19)) {
    throw new BadRequestException([DATE_MESSAGE]);
  }
  return canonical;
}
