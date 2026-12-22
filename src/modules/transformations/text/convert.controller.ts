import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { CurrentUserId } from '@/modules/authorization/current-user-id.decorator';
import { RequirePermission } from '@/modules/authorization/require-permission.decorator';

import { ConverterRegistry } from '../converter.registry';
import { TransformationType } from '../transformation-type.enum';
import { TransformationRunner } from '../transformation.runner';
import { ApiConvertDocs, ApiConvertFormatsDocs } from './convert.docs';
import { ConvertDirectionDto } from './dto/convert-direction.dto';
import { TextTransformationsSettings } from './text-transformations.settings';
import { readTextUpload } from './upload/read-text-upload';

/** Course 4.2.1. The request body is read only here, so after the guard: no right, no parsing. */
@ApiTags('transformations')
@Controller('api/convert')
export class ConvertController {
  constructor(
    private readonly runner: TransformationRunner,
    private readonly registry: ConverterRegistry,
    private readonly settings: TextTransformationsSettings,
  ) {}

  @RequirePermission('transformations', 'convert')
  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiConvertDocs()
  async convert(
    @CurrentUserId() userId: string,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StreamableFile> {
    const result = await this.runner.run(userId, TransformationType.File, (inputPath) =>
      readTextUpload(request, inputPath, this.settings),
    );
    // Set only now: an error answer must not carry the headers of a file.
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Cache-Control', 'no-store');
    reply.header('X-Transformation-Id', result.id);
    // `save` is accepted and checked, but there is no storage before feature 12.
    reply.header('X-Save-Status', 'not_requested');
    return new StreamableFile(result.stream, {
      type: result.contentType,
      disposition: `attachment; filename="converted.${result.extension}"`,
      length: result.size,
    });
  }

  @RequirePermission('transformations', 'convert')
  @Get('formats')
  @ApiConvertFormatsDocs()
  formats(): ConvertDirectionDto[] {
    return this.registry.directions(TransformationType.File);
  }
}
