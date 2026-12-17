import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { createTestApp } from '../../support/create-test-app';

interface OpenApiDoc {
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown> }> };
}

const TOKEN_AND_REGISTRATION_ROUTES = [
  '/auth/register',
  '/auth/register/confirm',
  '/auth/register/resend',
  '/auth/login',
  '/auth/login/confirm',
  '/auth/login/resend',
  '/auth/refresh',
];

describe('OpenAPI (e2e)', () => {
  let app: NestFastifyApplication;
  let doc: OpenApiDoc;

  beforeAll(async () => {
    app = await createTestApp();
    const res = await app.inject({ method: 'GET', url: '/docs-json' });
    expect(res.statusCode).toBe(200);
    doc = res.json<OpenApiDoc>();
  });

  afterAll(async () => {
    await app?.close();
  });

  it('describes POST /auth/register with all its response codes', () => {
    const responses = doc.paths['/auth/register'].post.responses;

    expect(Object.keys(responses).sort()).toEqual([
      '201',
      '202',
      '400',
      '403',
      '409',
      '429',
      '503',
    ]);
  });

  it('describes POST /auth/register/confirm: both body shapes and its response codes', () => {
    const operation = doc.paths['/auth/register/confirm'].post as {
      responses: Record<string, unknown>;
      requestBody: { content: Record<string, { schema: { oneOf: { $ref: string }[] } }> };
    };

    expect(Object.keys(operation.responses).sort()).toEqual(['200', '400', '403', '429', '503']);
    const refs = operation.requestBody.content['application/json'].schema.oneOf.map((s) => s.$ref);
    expect(refs).toEqual([
      '#/components/schemas/ConfirmOtpDto',
      '#/components/schemas/ConfirmMagicLinkDto',
    ]);
  });

  it('describes POST /auth/register/resend with its response codes and Retry-After', () => {
    const responses = doc.paths['/auth/register/resend'].post.responses as Record<
      string,
      { headers?: Record<string, unknown> }
    >;

    expect(Object.keys(responses).sort()).toEqual(['202', '400', '403', '429', '503']);
    expect(Object.keys(responses['429'].headers ?? {}).sort()).toEqual([
      'Retry-After',
      'Retry-After-resend',
    ]);
    expect(Object.keys(doc.components.schemas.ResendDto.properties ?? {})).toEqual(['email']);
  });

  it('describes POST /auth/login/confirm: both body shapes and its response codes', () => {
    const operation = doc.paths['/auth/login/confirm'].post as {
      responses: Record<string, unknown>;
      requestBody: { content: Record<string, { schema: { oneOf: { $ref: string }[] } }> };
    };

    expect(Object.keys(operation.responses).sort()).toEqual([
      '204',
      '400',
      '401',
      '403',
      '429',
      '503',
    ]);
    const refs = operation.requestBody.content['application/json'].schema.oneOf.map((s) => s.$ref);
    expect(refs).toEqual([
      '#/components/schemas/LoginConfirmOtpDto',
      '#/components/schemas/LoginConfirmMagicLinkDto',
    ]);
  });

  it('describes POST /auth/login/resend with its response codes and body', () => {
    const responses = doc.paths['/auth/login/resend'].post.responses;

    expect(Object.keys(responses).sort()).toEqual(['202', '400', '401', '403', '429', '503']);
    expect(Object.keys(doc.components.schemas.LoginResendDto.properties ?? {})).toEqual([
      'attemptId',
    ]);
  });

  it.each(['/auth/login', '/auth/login/confirm', '/auth/refresh', '/auth/logout'])(
    '%s: the 204 response documents Set-Cookie',
    (path) => {
      const responses = doc.paths[path].post.responses as Record<
        string,
        { headers?: Record<string, unknown> }
      >;

      expect(Object.keys(responses['204'].headers ?? {})).toEqual(['Set-Cookie']);
    },
  );

  it('describes POST /auth/login, /auth/logout and /auth/refresh with their response codes', () => {
    const login = doc.paths['/auth/login'].post.responses as Record<
      string,
      { headers?: Record<string, unknown> }
    >;

    expect(Object.keys(login).sort()).toEqual(['202', '204', '400', '401', '403', '429', '503']);
    // 503 of an unsent letter carries the attempt, so the client can resend; the other 503s do not.
    const login503 = login['503'] as {
      content: Record<string, { schema: { oneOf: { $ref: string }[] } }>;
    };
    expect(login503.content['application/json'].schema.oneOf.map((s) => s.$ref)).toEqual([
      '#/components/schemas/ErrorResponseDto',
      '#/components/schemas/ConfirmationEmailNotSentResponseDto',
    ]);
    expect(
      Object.keys(doc.components.schemas.ConfirmationEmailNotSentResponseDto.properties ?? {}),
    ).toEqual(
      expect.arrayContaining(['confirmationRequired', 'method', 'attemptId', 'retryAfterSeconds']),
    );
    expect(Object.keys(login['429'].headers ?? {}).sort()).toEqual([
      'Retry-After',
      'Retry-After-login',
    ]);
    expect(Object.keys(doc.components.schemas.LoginDto.properties ?? {})).toEqual([
      'email',
      'password',
    ]);
    expect(Object.keys(doc.paths['/auth/logout'].post.responses).sort()).toEqual([
      '204',
      '403',
      '429',
      '503',
    ]);
    expect(Object.keys(doc.paths['/auth/refresh'].post.responses).sort()).toEqual([
      '204',
      '401',
      '403',
      '429',
      '503',
    ]);
  });

  it.each([
    ['/auth/register', 'Retry-After-register'],
    ['/auth/register/confirm', 'Retry-After-confirm'],
    ['/auth/login/confirm', 'Retry-After-confirm'],
    ['/auth/login/resend', 'Retry-After-resend'],
    ['/auth/refresh', 'Retry-After-refresh'],
    ['/auth/logout', undefined],
  ])('%s: 429 describes the global Retry-After and the throttler header %s', (path, header) => {
    const responses = doc.paths[path].post.responses as Record<
      string,
      { headers?: Record<string, unknown> }
    >;

    const expected = header ? ['Retry-After', header] : ['Retry-After'];
    expect(Object.keys(responses['429'].headers ?? {})).toEqual(expected);
  });

  it.each(TOKEN_AND_REGISTRATION_ROUTES)(
    '%s: every error response has its own example with the matching statusCode',
    (path) => {
      type Example = { statusCode: number; message: unknown; error?: string };
      type Content = { example?: Example; examples?: Record<string, { value: Example }> };
      const responses = doc.paths[path].post.responses as Record<
        string,
        { content: Record<string, Content> }
      >;

      const errors = Object.entries(responses).filter(([status]) => Number(status) >= 400);
      expect(errors.length).toBeGreaterThan(0);
      for (const [status, response] of errors) {
        const { example, examples } = response.content['application/json'];
        const values = example ? [example] : Object.values(examples ?? {}).map((e) => e.value);

        expect(values.length).toBeGreaterThan(0);
        for (const value of values) {
          expect(value.statusCode).toBe(Number(status));
          // A 429 thrown with a plain string has no `error` field; a coded one has both.
          if (status === '429') {
            expect('error' in value).toBe('code' in value);
          }
        }
      }
    },
  );

  it.each(TOKEN_AND_REGISTRATION_ROUTES)('%s: 503 covers the database outage', (path) => {
    type Content = { example?: unknown; examples?: Record<string, { value: unknown }> };
    const responses = doc.paths[path].post.responses as Record<
      string,
      { content: Record<string, Content> }
    >;

    const { example, examples } = responses['503'].content['application/json'];
    const values = example ? [example] : Object.values(examples ?? {}).map((e) => e.value);
    expect(values).toContainEqual({
      statusCode: 503,
      message: 'Service temporarily unavailable',
      error: 'Service Unavailable',
    });
  });

  it.each([...TOKEN_AND_REGISTRATION_ROUTES, '/auth/logout'])(
    '%s: 503 covers the rate-limit store outage',
    (path) => {
      type Content = { examples?: Record<string, { value: unknown }> };
      const responses = doc.paths[path].post.responses as Record<
        string,
        { content: Record<string, Content> }
      >;

      expect(responses['503'].content['application/json'].examples?.limits?.value).toEqual({
        statusCode: 503,
        message: 'Service temporarily unavailable',
        error: 'Service Unavailable',
      });
    },
  );

  it.each([...TOKEN_AND_REGISTRATION_ROUTES, '/auth/logout'])(
    '%s: 403 csrf_rejected and the X-CSRF-Protection header are documented',
    (path) => {
      const operation = doc.paths[path].post as unknown as {
        parameters?: { name: string; in: string }[];
        responses: Record<string, { content: Record<string, { example?: { code?: string } }> }>;
      };

      expect(operation.responses['403'].content['application/json'].example?.code).toBe(
        'csrf_rejected',
      );
      expect(operation.parameters).toContainEqual(
        expect.objectContaining({ name: 'X-CSRF-Protection', in: 'header' }),
      );
    },
  );

  it('documents the request and response bodies without the password hash', () => {
    expect(Object.keys(doc.components.schemas.RegisterDto.properties ?? {})).toEqual([
      'email',
      'password',
    ]);
    expect(Object.keys(doc.components.schemas.RegisterResponseDto.properties ?? {})).toEqual([
      'id',
      'email',
      'status',
    ]);
  });

  it('describes GET /health', () => {
    expect(doc.paths['/health'].get).toBeDefined();
  });

  it('serves Swagger UI at /docs', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
  });
});
