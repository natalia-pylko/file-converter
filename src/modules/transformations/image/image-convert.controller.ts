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
import { sendConvertedFile } from '../send-converted-file';
import { TransformationType } from '../transformation-type.enum';
import { TransformationRunner } from '../transformation.runner';
import { ImageDirectionDto } from './dto/image-direction.dto';
import { ApiImageConvertDocs, ApiImageFormatsDocs } from './image-convert.docs';
import { ImageTransformationsSettings } from './image-transformations.settings';
import { readImageUpload } from './upload/read-image-upload';

/** Course 4.2.2. The request body is read only here, so after the guard: no right, no parsing. */
@ApiTags('transformations')
@Controller('api/images/convert')
export class ImageConvertController {
  constructor(
    private readonly runner: TransformationRunner,
    private readonly registry: ConverterRegistry,
    private readonly settings: ImageTransformationsSettings,
  ) {}

  @RequirePermission('transformations', 'convert')
  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiImageConvertDocs()
  async convert(
    @CurrentUserId() userId: string,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<StreamableFile> {
    const result = await this.runner.run(userId, TransformationType.Image, (inputPath) =>
      readImageUpload(request, inputPath, this.settings),
    );
    return sendConvertedFile(reply, result);
  }

  @RequirePermission('transformations', 'convert')
  @Get('formats')
  @ApiImageFormatsDocs()
  formats(): ImageDirectionDto[] {
    return this.registry.directions(TransformationType.Image);
  }
}
