import { BadRequestException } from '@nestjs/common';

import { ConverterRegistry } from '../converter.registry';
import type { Converter } from '../converter.types';
import { TransformationStatus } from '../transformation-status.enum';
import { TransformationType } from '../transformation-type.enum';
import {
  CURSOR_MESSAGE,
  DATE_MESSAGE,
  LIMIT_MESSAGE,
  PERIOD_MESSAGE,
  SOURCE_FORMAT_MESSAGE,
  STATUS_MESSAGE,
  TARGET_FORMAT_MESSAGE,
  TYPE_MESSAGE,
  UNKNOWN_PARAM_MESSAGE,
} from './history.constants';
import { HistoryQueryPipe } from './history-query.pipe';

const EMPTY_QUERY = {
  limit: 20,
  type: null,
  sourceFormat: null,
  targetFormat: null,
  status: null,
  createdAtFrom: null,
  createdAtTo: null,
};

describe('HistoryQueryPipe', () => {
  const registry = new ConverterRegistry();
  registry.register({ type: TransformationType.File, source: 'csv', target: 'json' } as Converter);
  registry.register({ type: TransformationType.Image, source: 'png', target: 'jpeg' } as Converter);
  const pipe = new HistoryQueryPipe(registry);

  const rejection = async (value: unknown): Promise<unknown> => {
    const error: unknown = await pipe.transform(value).then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse();
  };

  it('fills the defaults for an empty query', async () => {
    await expect(pipe.transform({})).resolves.toEqual({ query: EMPTY_QUERY, cursor: null });
  });

  it('builds the canonical query from every parameter', async () => {
    await expect(
      pipe.transform({
        cursor: 'abc',
        limit: '100',
        type: 'image',
        sourceFormat: 'png',
        targetFormat: 'jpeg',
        status: 'error',
        createdAtFrom: '2026-01-01T00:00:00Z',
        createdAtTo: '2026-02-01T10:20:30.400Z',
      }),
    ).resolves.toEqual({
      query: {
        limit: 100,
        type: TransformationType.Image,
        sourceFormat: 'png',
        targetFormat: 'jpeg',
        status: TransformationStatus.Error,
        createdAtFrom: '2026-01-01T00:00:00.000Z',
        createdAtTo: '2026-02-01T10:20:30.400Z',
      },
      cursor: 'abc',
    });
  });

  it.each(['0', '101', '1.5', 'abc', ''])('rejects limit "%s"', async (limit) => {
    await expect(rejection({ limit })).resolves.toMatchObject({ message: [LIMIT_MESSAGE] });
  });

  it('rejects an unknown parameter without repeating it or its value', async () => {
    const body = await rejection({ userId: 'someone@example.com' });

    expect(body).toMatchObject({ message: [UNKNOWN_PARAM_MESSAGE] });
    expect(JSON.stringify(body)).not.toContain('someone');
  });

  it.each([
    ['cursor', CURSOR_MESSAGE],
    ['limit', LIMIT_MESSAGE],
    ['type', TYPE_MESSAGE],
    ['sourceFormat', SOURCE_FORMAT_MESSAGE],
    ['targetFormat', TARGET_FORMAT_MESSAGE],
    ['status', STATUS_MESSAGE],
    ['createdAtFrom', DATE_MESSAGE],
    ['createdAtTo', DATE_MESSAGE],
  ])('rejects a repeated %s', async (name, message) => {
    const body = (await rejection({ [name]: ['a', 'b'] })) as { message: string[] };

    expect(body.message).toContain(message);
  });

  it.each([
    [{ type: 'video' }, TYPE_MESSAGE],
    [{ status: 'pending' }, STATUS_MESSAGE],
    [{ sourceFormat: 'gif' }, SOURCE_FORMAT_MESSAGE],
    [{ targetFormat: 'gif' }, TARGET_FORMAT_MESSAGE],
    [{ sourceFormat: 'json' }, SOURCE_FORMAT_MESSAGE],
    [{ targetFormat: 'csv' }, TARGET_FORMAT_MESSAGE],
  ])('rejects %j', async (query, message) => {
    await expect(rejection(query)).resolves.toMatchObject({ message: [message] });
  });

  it.each([
    '2026-01-01T00:00:00',
    '2026-01-01',
    '2026-13-01T00:00:00Z',
    '2026-02-30T00:00:00Z',
    '0000-01-01T00:00:00Z',
  ])('rejects the date %s', async (date) => {
    await expect(rejection({ createdAtFrom: date })).resolves.toMatchObject({
      message: [DATE_MESSAGE],
    });
    await expect(rejection({ createdAtTo: date })).resolves.toMatchObject({
      message: [DATE_MESSAGE],
    });
  });

  it.each(['2026-01-02T00:00:00Z', '2026-01-03T00:00:00Z'])(
    'rejects a period from %s to 2026-01-02',
    async (createdAtFrom) => {
      await expect(
        rejection({ createdAtFrom, createdAtTo: '2026-01-02T00:00:00.000Z' }),
      ).resolves.toMatchObject({ message: [PERIOD_MESSAGE] });
    },
  );
});
