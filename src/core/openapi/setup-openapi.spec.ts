import { INestApplication } from '@nestjs/common';
import { OpenAPIObject, SwaggerModule } from '@nestjs/swagger';

import { OPENAPI_JSON_PATH, OPENAPI_UI_PATH, setupOpenApi } from './setup-openapi';
import { swaggerRefreshBeforeRequest, swaggerTrackTokens } from './swagger-auto-refresh';

describe('setupOpenApi', () => {
  const app = {} as INestApplication;
  const document = { openapi: '3.0.0' } as OpenAPIObject;

  let createDocument: jest.SpyInstance;
  let setup: jest.SpyInstance;

  beforeEach(() => {
    createDocument = jest.spyOn(SwaggerModule, 'createDocument').mockReturnValue(document);
    setup = jest.spyOn(SwaggerModule, 'setup').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it.each(['development', 'test'])('serves /docs and /docs-json in %s', (nodeEnv) => {
    setupOpenApi(app, nodeEnv);

    expect(setup).toHaveBeenCalledWith(OPENAPI_UI_PATH, app, document, {
      jsonDocumentUrl: OPENAPI_JSON_PATH,
      swaggerOptions: {
        requestInterceptor: swaggerRefreshBeforeRequest,
        responseInterceptor: swaggerTrackTokens,
      },
    });
  });

  it('does not expose the API description in production', () => {
    setupOpenApi(app, 'production');

    expect(createDocument).not.toHaveBeenCalled();
    expect(setup).not.toHaveBeenCalled();
  });
});
