import { NestFastifyApplication } from '@nestjs/platform-fastify';

import { createTestApp } from '../../support/create-test-app';
import { AuthorizationTestModule } from '../authorization/authorization-test.module';

interface OpenApiDoc {
  paths: Record<
    string,
    Record<string, { responses: Record<string, unknown>; security?: Record<string, string[]>[] }>
  >;
  components: { schemas: Record<string, { properties?: Record<string, unknown> }> };
}

/** Routes of AuthorizationTestModule with a permission; everything else in the app is public. */
const PROTECTED_TEST_OPERATIONS = [
  ['get', '/test/protected'],
  ['post', '/test/protected'],
  ['get', '/test/receipt'],
  ['get', '/test/critical'],
  ['get', '/test/owned/{ownerId}'],
  ['get', '/test/conflict'],
  ['get', '/test/count'],
] as const;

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
    app = await createTestApp({ imports: [AuthorizationTestModule] });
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

  describe('protected routes', () => {
    type Example = { statusCode: number; code?: string };
    type Content = { example?: Example; examples?: Record<string, { value: Example }> };
    const responseOf = (method: string, path: string, status: string) =>
      (doc.paths[path][method].responses as Record<string, { content: Record<string, Content> }>)[
        status
      ].content['application/json'];

    it.each(PROTECTED_TEST_OPERATIONS)('%s %s: the access cookie is required', (method, path) => {
      expect(doc.paths[path][method].security).toEqual([{ access_token: [] }]);
    });

    it.each(PROTECTED_TEST_OPERATIONS)(
      '%s %s: 401, 403 and 503 of the guard chain with their examples',
      (method, path) => {
        expect(responseOf(method, path, '401').example).toMatchObject({
          statusCode: 401,
          code: 'invalid_session',
        });

        const forbidden = responseOf(method, path, '403').examples ?? {};
        expect(forbidden.permissionDenied.value).toMatchObject({ code: 'permission_denied' });
        expect(forbidden.csrfRejected.value).toMatchObject({ code: 'csrf_rejected' });

        const unavailable = responseOf(method, path, '503').examples ?? {};
        expect(unavailable.authorizationUnavailable.value).toMatchObject({
          code: 'authorization_unavailable',
        });
        expect(unavailable.database.value).toEqual({
          statusCode: 503,
          message: 'Service temporarily unavailable',
          error: 'Service Unavailable',
        });

        for (const status of ['401', '403', '503']) {
          const { example, examples } = responseOf(method, path, status);
          const values = example ? [example] : Object.values(examples ?? {}).map((e) => e.value);
          for (const value of values) {
            expect(value.statusCode).toBe(Number(status));
          }
        }
      },
    );

    it('a receipt route documents its optional header', () => {
      const operation = doc.paths['/test/receipt'].get as unknown as {
        parameters?: { name: string; in: string; required?: boolean }[];
      };

      expect(operation.parameters).toContainEqual(
        expect.objectContaining({ name: 'Test-Receipt', in: 'header', required: false }),
      );
    });

    it('a receipt-only route requires its header and documents 401 and 503 without security', () => {
      const operation = doc.paths['/test/receipt-only'].get as unknown as {
        parameters?: { name: string; in: string; required?: boolean }[];
        security?: unknown;
      };

      expect(operation.parameters).toContainEqual(
        expect.objectContaining({ name: 'Test-Receipt', in: 'header', required: true }),
      );
      expect(operation.security).toBeUndefined();
      expect(responseOf('get', '/test/receipt-only', '401').example).toMatchObject({
        statusCode: 401,
        code: 'receipt_required',
      });
      expect(responseOf('get', '/test/receipt-only', '403').example).toMatchObject({
        statusCode: 403,
        code: 'csrf_rejected',
      });
      expect(responseOf('get', '/test/receipt-only', '503').example).toMatchObject({
        statusCode: 503,
        code: 'authorization_unavailable',
      });
    });

    it('all 14 admin RBAC operations are documented with cookie security and 401/403', () => {
      const admin = Object.entries(doc.paths)
        .filter(([path]) => path.startsWith('/admin/rbac/'))
        .flatMap(([path, operations]) =>
          Object.entries(operations).map(([method, operation]) => ({
            route: `${method} ${path}`,
            operation: operation as { security?: unknown; responses: Record<string, unknown> },
          })),
        );

      expect(admin).toHaveLength(14);
      for (const { route, operation } of admin) {
        expect({ route, security: operation.security }).toEqual({
          route,
          security: [{ access_token: [] }],
        });
        expect(Object.keys(operation.responses)).toEqual(expect.arrayContaining(['401', '403']));
      }
    });

    it('the three user GET routes are documented with cookie security and every error status', () => {
      const routes = Object.entries(doc.paths).filter(
        ([path, operations]) => path.startsWith('/users/') && 'get' in operations,
      );

      expect(routes.map(([path]) => path).sort()).toEqual([
        '/users/{userId}',
        '/users/{userId}/deletion-status',
        '/users/{userId}/photo',
      ]);
      for (const [path, operations] of routes) {
        const operation = operations.get as {
          security?: unknown;
          responses: Record<string, { content?: Record<string, { examples?: object }> }>;
        };
        expect({ path, security: operation.security }).toEqual({
          path,
          security: [{ access_token: [] }],
        });
        for (const status of ['400', '401', '403', '404', '429', '503']) {
          expect({ path, status, documented: status in operation.responses }).toEqual({
            path,
            status,
            documented: true,
          });
        }
        // 503 merges the guard's example with the route's own: database, limits (+ photo storage).
        const examples503 = Object.keys(
          operation.responses['503'].content?.['application/json']?.examples ?? {},
        );
        expect(examples503).toEqual(
          expect.arrayContaining(['authorizationUnavailable', 'database', 'limits']),
        );
      }
    });

    it('POST /api/convert documents the form, the file, its headers and every error code', () => {
      const operation = doc.paths['/api/convert'].post as unknown as {
        security?: unknown;
        requestBody: { content: Record<string, { schema: { required: string[] } }> };
        responses: Record<
          string,
          {
            content?: Record<
              string,
              {
                example?: { code?: string };
                examples?: Record<string, { value: { code?: string } }>;
              }
            >;
            headers?: object;
          }
        >;
      };
      const codesOf = (status: string) => {
        const body = operation.responses[status].content?.['application/json'];
        const examples = Object.values(body?.examples ?? {}).map(({ value }) => value.code);
        return body?.example ? [body.example.code] : examples;
      };

      expect(operation.security).toEqual([{ access_token: [] }]);
      expect(operation.requestBody.content['multipart/form-data'].schema.required).toEqual([
        'file',
        'targetFormat',
      ]);
      expect(Object.keys(operation.responses['200'].content ?? {})).toEqual([
        'text/csv',
        'application/json',
        'application/xml',
        'application/yaml',
      ]);
      expect(Object.keys(operation.responses['200'].headers ?? {})).toEqual([
        'Content-Disposition',
        'X-Transformation-Id',
        'X-Save-Status',
      ]);
      expect(codesOf('400')).toEqual([
        'convert_invalid_request',
        'invalid_encoding',
        'invalid_syntax',
        'unsupported_structure',
      ]);
      expect(codesOf('413')).toEqual([
        'file_too_large',
        'result_too_large',
        'document_too_complex',
      ]);
      expect(codesOf('415')).toEqual(['format_unsupported', 'binary_content']);
      expect(codesOf('503')).toEqual(
        expect.arrayContaining([
          'conversion_busy',
          'temp_area_unavailable',
          'history_unavailable',
          'authorization_unavailable',
        ]),
      );
      expect(codesOf('429')).toContain('conversion_limit');
      expect(codesOf('504')).toEqual(['conversion_timeout']);
      expect(Object.keys(operation.responses)).toEqual(
        expect.arrayContaining(['401', '403', '429']),
      );
    });

    it('POST /api/images/convert documents the form, the options and every error code', () => {
      const operation = doc.paths['/api/images/convert'].post as unknown as {
        security?: unknown;
        requestBody: { content: Record<string, { schema: { properties: object } }> };
        responses: Record<
          string,
          {
            content?: Record<string, { examples?: Record<string, { value: { code?: string } }> }>;
          }
        >;
      };
      const codesOf = (status: string) =>
        Object.values(operation.responses[status].content?.['application/json'].examples ?? {}).map(
          ({ value }) => value.code,
        );

      expect(operation.security).toEqual([{ access_token: [] }]);
      expect(
        Object.keys(operation.requestBody.content['multipart/form-data'].schema.properties),
      ).toEqual(['file', 'targetFormat', 'options', 'save']);
      expect(Object.keys(operation.responses['200'].content ?? {})).toEqual([
        'image/png',
        'image/jpeg',
      ]);
      expect(codesOf('400')).toEqual([
        'convert_invalid_request',
        'invalid_options',
        'corrupted_image',
        'animated_image',
        'unsupported_dimensions',
        'unsafe_svg',
      ]);
      expect(codesOf('413')).toEqual(['file_too_large', 'result_too_large']);
      expect(codesOf('415')).toEqual(['format_unsupported', 'content_mismatch']);
      expect(codesOf('429')).toContain('conversion_limit');
      expect(codesOf('503')).toEqual(
        expect.arrayContaining(['conversion_busy', 'converter_unavailable', 'history_unavailable']),
      );
      expect(Object.keys(operation.responses)).toEqual(
        expect.arrayContaining(['401', '403', '429', '504']),
      );
    });

    it('GET /api/images/convert/formats documents the list and the access errors', () => {
      const { responses, security } = doc.paths['/api/images/convert/formats'].get;

      expect(security).toEqual([{ access_token: [] }]);
      expect(Object.keys(responses).sort()).toEqual(['200', '401', '403', '429', '503']);
    });

    it('GET /api/convert/formats documents the list and the access errors', () => {
      const { responses, security } = doc.paths['/api/convert/formats'].get;

      expect(security).toEqual([{ access_token: [] }]);
      expect(Object.keys(responses).sort()).toEqual(['200', '401', '403', '429', '503']);
      expect(Object.keys(doc.components.schemas.ConvertDirectionDto.properties ?? {})).toEqual([
        'source',
        'target',
      ]);
    });

    it('GET /admin/users documents the seven parameters, the page and every error status', () => {
      const operation = doc.paths['/admin/users'].get as unknown as {
        security?: unknown;
        parameters: { name: string; in: string; required: boolean; schema: object }[];
        responses: Record<
          string,
          { content?: Record<string, { schema?: { $ref?: string }; examples?: object }> }
        >;
      };
      const contentOf = (status: string) =>
        operation.responses[status].content?.['application/json'];

      expect(operation.security).toEqual([{ access_token: [] }]);
      expect(
        operation.parameters.map(({ name, in: place, required }) => [name, place, required]),
      ).toEqual(
        ['cursor', 'limit', 'searchBy', 'q', 'status', 'sort', 'order'].map((name) => [
          name,
          'query',
          false,
        ]),
      );
      expect(operation.parameters.find(({ name }) => name === 'limit')?.schema).toMatchObject({
        type: 'integer',
        minimum: 1,
        maximum: 100,
        default: 20,
      });
      expect(contentOf('200')?.schema?.$ref).toContain('UserListResponseDto');
      expect(Object.keys(operation.responses).sort()).toEqual([
        '200',
        '400',
        '401',
        '403',
        '429',
        '503',
      ]);
      expect(Object.keys(contentOf('400')?.examples ?? {})).toEqual(['query', 'cursor']);
      expect(Object.keys(contentOf('503')?.examples ?? {})).toEqual(
        expect.arrayContaining(['authorizationUnavailable', 'database', 'limits']),
      );
    });

    it.each([
      { path: '/api/transformations/history', pathParams: [], errors: [] },
      {
        path: '/admin/users/{userId}/transformations/history',
        pathParams: ['userId'],
        errors: ['404'],
      },
    ])(
      'GET $path documents the parameters, the page and every error status',
      ({ path, pathParams, errors }) => {
        const operation = doc.paths[path].get as unknown as {
          security?: unknown;
          parameters: { name: string; in: string; required: boolean }[];
          responses: Record<
            string,
            { content?: Record<string, { schema?: { $ref?: string }; examples?: object }> }
          >;
        };
        const contentOf = (status: string) =>
          operation.responses[status].content?.['application/json'];
        const query = [
          'cursor',
          'limit',
          'type',
          'sourceFormat',
          'targetFormat',
          'status',
          'createdAtFrom',
          'createdAtTo',
        ];

        expect(operation.security).toEqual([{ access_token: [] }]);
        expect(
          operation.parameters.map(({ name, in: place, required }) => [name, place, required]),
        ).toEqual(
          expect.arrayContaining([
            ...pathParams.map((name) => [name, 'path', true]),
            ...query.map((name) => [name, 'query', false]),
          ]),
        );
        expect(operation.parameters).toHaveLength(pathParams.length + query.length);
        expect(contentOf('200')?.schema?.$ref).toContain('HistoryResponseDto');
        expect(Object.keys(operation.responses).sort()).toEqual(
          ['200', '400', '401', '403', '429', '503', ...errors].sort(),
        );
        expect(Object.keys(contentOf('503')?.examples ?? {})).toEqual(
          expect.arrayContaining(['authorizationUnavailable', 'database', 'limits']),
        );
      },
    );

    it.each([
      { path: '/api/transformations/history/{itemId}/download', pathParams: ['itemId'] },
      {
        path: '/admin/users/{userId}/transformations/history/{itemId}/download',
        pathParams: ['userId', 'itemId'],
      },
    ])(
      'GET $path documents the file, its headers and every error status',
      ({ path, pathParams }) => {
        const operation = doc.paths[path].get as unknown as {
          security?: unknown;
          parameters: { name: string; in: string; required: boolean }[];
          responses: Record<
            string,
            { headers?: object; content?: Record<string, { examples?: object }> }
          >;
        };
        const examplesOf = (status: string) =>
          Object.keys(operation.responses[status].content?.['application/json'].examples ?? {});

        expect(operation.security).toEqual([{ access_token: [] }]);
        expect(
          operation.parameters.map(({ name, in: place, required }) => [name, place, required]),
        ).toEqual(pathParams.map((name) => [name, 'path', true]));
        expect(Object.keys(operation.responses).sort()).toEqual([
          '200',
          '401',
          '403',
          '404',
          '409',
          '429',
          '503',
        ]);
        expect(Object.keys(operation.responses['200'].content ?? {})).toEqual([
          'application/octet-stream',
        ]);
        expect(Object.keys(operation.responses['200'].headers ?? {})).toEqual(
          expect.arrayContaining(['Content-Disposition', 'X-Content-Type-Options']),
        );
        expect(examplesOf('409')).toEqual(['notReady']);
        expect(examplesOf('503')).toEqual(
          expect.arrayContaining(['database', 'limits', 'storedFile']),
        );
      },
    );

    it('POST /users/{userId}/email-change documents the body, 202 and every error with examples', () => {
      const operation = doc.paths['/users/{userId}/email-change'].post as unknown as {
        security?: unknown;
        parameters?: { name: string; in: string }[];
        requestBody?: { content: Record<string, { schema: { $ref?: string } }> };
        responses: Record<string, { content?: Record<string, { examples?: object }> }>;
      };
      const examplesOf = (status: string) =>
        Object.keys(operation.responses[status].content?.['application/json']?.examples ?? {});

      expect(operation.security).toEqual([{ access_token: [] }]);
      expect(operation.parameters).toContainEqual(
        expect.objectContaining({ name: 'X-CSRF-Protection', in: 'header' }),
      );
      expect(operation.requestBody?.content['application/json'].schema.$ref).toContain(
        'StartEmailChangeDto',
      );
      for (const status of ['202', '400', '401', '403', '409', '429', '503']) {
        expect({ status, documented: status in operation.responses }).toEqual({
          status,
          documented: true,
        });
      }
      // The route's own examples are merged with the guard's, not instead of them.
      expect(examplesOf('403')).toEqual(
        expect.arrayContaining(['permissionDenied', 'csrfRejected', 'ownershipDenied']),
      );
      expect(examplesOf('429')).toEqual(expect.arrayContaining(['cooldown', 'mailLimit']));
      expect(examplesOf('503')).toEqual(
        expect.arrayContaining(['authorizationUnavailable', 'notSent', 'limits']),
      );
    });

    it('POST /users/{userId}/email-change/resend documents 202, 400, 409 and merged 429/503', () => {
      const operation = doc.paths['/users/{userId}/email-change/resend'].post as unknown as {
        security?: unknown;
        requestBody?: { content: Record<string, { schema: { $ref?: string } }> };
        responses: Record<string, { content?: Record<string, { examples?: object }> }>;
      };
      const examplesOf = (status: string) =>
        Object.keys(operation.responses[status].content?.['application/json']?.examples ?? {});

      expect(operation.security).toEqual([{ access_token: [] }]);
      expect(operation.requestBody?.content['application/json'].schema.$ref).toContain(
        'ResendChallengeDto',
      );
      for (const status of ['202', '400', '401', '403', '409', '429', '503']) {
        expect({ status, documented: status in operation.responses }).toEqual({
          status,
          documented: true,
        });
      }
      expect(examplesOf('403')).toEqual(
        expect.arrayContaining(['permissionDenied', 'ownershipDenied']),
      );
      expect(examplesOf('429')).toEqual(
        expect.arrayContaining(['cooldown', 'mailLimit', 'attemptsExhausted']),
      );
      expect(examplesOf('503')).toEqual(
        expect.arrayContaining(['authorizationUnavailable', 'notSent', 'limits']),
      );
    });

    it('POST /users/{userId}/email-change/confirm documents both bodies, 200 and every error', () => {
      const operation = doc.paths['/users/{userId}/email-change/confirm'].post as unknown as {
        security?: unknown;
        requestBody?: { content: Record<string, { schema: { oneOf?: { $ref: string }[] } }> };
        responses: Record<string, { content?: Record<string, { examples?: object }> }>;
      };
      const examplesOf = (status: string) =>
        Object.keys(operation.responses[status].content?.['application/json']?.examples ?? {});

      expect(operation.security).toEqual([{ access_token: [] }]);
      expect(
        operation.requestBody?.content['application/json'].schema.oneOf?.map((s) => s.$ref),
      ).toEqual([
        expect.stringContaining('ConfirmChallengeOtpDto'),
        expect.stringContaining('ConfirmChallengeLinkDto'),
      ]);
      for (const status of ['200', '400', '401', '403', '409', '429', '503']) {
        expect({ status, documented: status in operation.responses }).toEqual({
          status,
          documented: true,
        });
      }
      expect(examplesOf('400')).toEqual(
        expect.arrayContaining(['invalidConfirmation', 'bothVariants']),
      );
      expect(examplesOf('403')).toEqual(
        expect.arrayContaining(['permissionDenied', 'ownershipDenied']),
      );
      expect(examplesOf('429')).toEqual(expect.arrayContaining(['attemptsExhausted']));
    });

    it('PATCH /users/{userId} documents the CSRF header, the body and every error with examples', () => {
      const operation = doc.paths['/users/{userId}'].patch as unknown as {
        security?: unknown;
        parameters?: { name: string; in: string }[];
        requestBody?: { content: Record<string, { schema: { $ref?: string } }> };
        responses: Record<string, { content?: Record<string, { examples?: object }> }>;
      };

      expect(operation.security).toEqual([{ access_token: [] }]);
      expect(operation.parameters).toContainEqual(
        expect.objectContaining({ name: 'X-CSRF-Protection', in: 'header' }),
      );
      expect(operation.requestBody?.content['application/json'].schema.$ref).toContain(
        'UpdateUserDto',
      );
      for (const status of ['200', '400', '401', '403', '404', '409', '429', '503']) {
        expect({ status, documented: status in operation.responses }).toEqual({
          status,
          documented: true,
        });
      }
      expect(Object.keys(responseOf('patch', '/users/{userId}', '409').examples ?? {})).toEqual([
        'emailTaken',
        'notEditable',
        'lastManager',
      ]);
      // The guard's 403 examples survive: CSRF is documented as a header, not a second 403.
      expect(Object.keys(responseOf('patch', '/users/{userId}', '403').examples ?? {})).toEqual(
        expect.arrayContaining(['permissionDenied', 'csrfRejected']),
      );
      expect(Object.keys(responseOf('patch', '/users/{userId}', '503').examples ?? {})).toEqual(
        expect.arrayContaining(['authorizationUnavailable', 'database', 'limits']),
      );
      expect(Object.keys(doc.components.schemas.UpdateUserDto.properties ?? {}).sort()).toEqual([
        'displayName',
        'email',
        'status',
      ]);
    });

    it('POST /users/{userId}/deletion-challenge has no body and documents every answer', () => {
      const operation = doc.paths['/users/{userId}/deletion-challenge'].post as unknown as {
        security?: unknown;
        requestBody?: unknown;
        responses: Record<string, unknown>;
      };
      const examplesOf = (status: string) =>
        Object.keys(
          responseOf('post', '/users/{userId}/deletion-challenge', status).examples ?? {},
        );

      expect(operation.security).toEqual([{ access_token: [] }]);
      expect(operation.requestBody).toBeUndefined();
      expect(Object.keys(operation.responses).sort()).toEqual(
        expect.arrayContaining(['202', '400', '401', '403', '409', '429', '503']),
      );
      expect(examplesOf('403')).toEqual(
        expect.arrayContaining(['permissionDenied', 'csrfRejected', 'ownershipDenied']),
      );
      expect(examplesOf('429')).toEqual(expect.arrayContaining(['cooldown', 'mailLimit']));
      expect(examplesOf('503')).toEqual(
        expect.arrayContaining(['authorizationUnavailable', 'notSent', 'notReady', 'limits']),
      );
    });

    it('POST /users/{userId}/deletion-challenge/resend documents the body and every answer', () => {
      const path = '/users/{userId}/deletion-challenge/resend';
      const operation = doc.paths[path].post as unknown as {
        requestBody?: { content: Record<string, { schema: { $ref?: string } }> };
        responses: Record<string, unknown>;
      };

      expect(operation.requestBody?.content['application/json'].schema.$ref).toContain(
        'ResendChallengeDto',
      );
      expect(Object.keys(operation.responses)).toEqual(
        expect.arrayContaining(['202', '400', '401', '403', '409', '429', '503']),
      );
      expect(Object.keys(responseOf('post', path, '429').examples ?? {})).toEqual(
        expect.arrayContaining(['cooldown', 'mailLimit', 'attemptsExhausted']),
      );
    });

    it('POST /users/{userId}/deletion-confirm documents the key, both bodies and every answer', () => {
      const path = '/users/{userId}/deletion-confirm';
      const operation = doc.paths[path].post as unknown as {
        parameters?: { name: string; in: string; required?: boolean }[];
        requestBody?: { content: Record<string, { schema: { oneOf?: { $ref: string }[] } }> };
        responses: Record<string, unknown>;
      };
      const examplesOf = (status: string) =>
        Object.keys(responseOf('post', path, status).examples ?? {});

      expect(operation.parameters).toContainEqual(
        expect.objectContaining({ name: 'Idempotency-Key', in: 'header', required: true }),
      );
      expect(
        operation.requestBody?.content['application/json'].schema.oneOf?.map((s) => s.$ref),
      ).toEqual([
        expect.stringContaining('ConfirmChallengeOtpDto'),
        expect.stringContaining('ConfirmChallengeLinkDto'),
      ]);
      expect(Object.keys(operation.responses)).toEqual(
        expect.arrayContaining(['202', '400', '401', '403', '409', '429', '503']),
      );
      expect(examplesOf('400')).toEqual(
        expect.arrayContaining(['invalidConfirmation', 'bothVariants', 'idempotencyKey']),
      );
      expect(examplesOf('409')).toEqual(['keyConflict', 'lastManager']);
      expect(examplesOf('429')).toEqual(expect.arrayContaining(['attemptsExhausted']));
    });

    it('routes without a permission (public, receipt-only) have no security', () => {
      const isProtected = (method: string, path: string) =>
        path.startsWith('/admin/rbac/') ||
        path === '/admin/users' ||
        path.startsWith('/users/') ||
        path.startsWith('/api/convert') ||
        path.startsWith('/api/images/convert') ||
        path.startsWith('/api/transformations/') ||
        /^\/admin\/users\/\{userId\}\/transformations\//.test(path) ||
        PROTECTED_TEST_OPERATIONS.some(([m, p]) => m === method && p === path);
      const open = Object.entries(doc.paths).flatMap(([path, operations]) =>
        Object.entries(operations)
          .filter(([method]) => !isProtected(method, path))
          .map(([method, operation]) => ({ route: `${method} ${path}`, operation })),
      );

      expect(open.map((o) => o.route)).toEqual(
        expect.arrayContaining([
          'post /auth/login',
          'get /health/live',
          'get /health/ready',
          'get /test/public',
        ]),
      );
      for (const { route, operation } of open) {
        expect({ route, security: operation.security }).toEqual({ route, security: undefined });
      }
    });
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

  it('describes GET /health/live and GET /health/ready', () => {
    expect(doc.paths['/health/live'].get).toBeDefined();
    expect(doc.paths['/health/ready'].get).toBeDefined();
  });

  it('serves Swagger UI at /docs', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs' });

    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
  });
});
