import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { createTestApp } from './create-test-app';

interface OpenApiDoc {
  paths: Record<string, Record<string, { responses: Record<string, unknown> }>>;
  components: { schemas: Record<string, { properties?: Record<string, unknown> }> };
}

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

    expect(Object.keys(responses).sort()).toEqual(['201', '202', '400', '409', '429', '503']);
  });

  it('describes POST /auth/register/confirm: both body shapes and its response codes', () => {
    const operation = doc.paths['/auth/register/confirm'].post as {
      responses: Record<string, unknown>;
      requestBody: { content: Record<string, { schema: { oneOf: { $ref: string }[] } }> };
    };

    expect(Object.keys(operation.responses).sort()).toEqual(['200', '400', '429']);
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

    expect(Object.keys(responses).sort()).toEqual(['202', '400', '429', '503']);
    expect(Object.keys(responses['429'].headers ?? {}).sort()).toEqual([
      'Retry-After',
      'Retry-After-resend',
    ]);
    expect(Object.keys(doc.components.schemas.ResendDto.properties ?? {})).toEqual(['email']);
  });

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
