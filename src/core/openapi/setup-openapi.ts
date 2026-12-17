import { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

import { swaggerRefreshBeforeRequest, swaggerTrackTokens } from './swagger-auto-refresh';

export const OPENAPI_UI_PATH = 'docs';
export const OPENAPI_JSON_PATH = 'docs-json';

/** Not in production: the API description is a map for attackers too. */
export function setupOpenApi(app: INestApplication, nodeEnv: string): void {
  if (nodeEnv === 'production') {
    return;
  }

  const config = new DocumentBuilder()
    .setTitle('File Converter API')
    .setDescription('Users, access control, file transformations and their history.')
    .setVersion('0.1.0')
    // Scheme name must match ApiCookieAuth('access_token').
    .addCookieAuth('access_token', { type: 'apiKey', in: 'cookie' }, 'access_token')
    .build();

  const document = SwaggerModule.createDocument(app, config);

  SwaggerModule.setup(OPENAPI_UI_PATH, app, document, {
    jsonDocumentUrl: OPENAPI_JSON_PATH,
    // Log in once in /docs; the UI refreshes the access cookie before it expires.
    swaggerOptions: {
      requestInterceptor: swaggerRefreshBeforeRequest,
      responseInterceptor: swaggerTrackTokens,
    },
  });
}
