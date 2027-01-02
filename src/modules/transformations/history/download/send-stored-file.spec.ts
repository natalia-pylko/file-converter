import { Readable } from 'node:stream';

import type { FastifyReply } from 'fastify';

import { sendStoredFile } from './send-stored-file';

describe('sendStoredFile', () => {
  it('is a download with a neutral name that a browser neither sniffs nor caches', () => {
    const header = jest.fn();
    const stream = Readable.from(['a,b']);

    const file = sendStoredFile({ header } as unknown as FastifyReply, {
      stream,
      size: 3,
      contentType: 'text/csv; charset=utf-8',
      extension: 'csv',
    });

    expect(file.getStream()).toBe(stream);
    expect(file.getHeaders()).toMatchObject({
      type: 'text/csv; charset=utf-8',
      disposition: 'attachment; filename="converted.csv"',
      length: 3,
    });
    expect(header.mock.calls).toEqual([
      ['X-Content-Type-Options', 'nosniff'],
      ['Cache-Control', 'no-store'],
    ]);
  });
});
