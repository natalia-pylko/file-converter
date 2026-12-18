import { errorCodes, type FastifyInstance } from 'fastify';

import { findDuplicateJsonKey } from './find-duplicate-json-key';

/** The two adapter methods used here; `app.getHttpAdapter()` of a Fastify app has both. */
interface ParserHost {
  registerParserMiddleware(): void;
  getInstance(): FastifyInstance;
}

/** Replaces the JSON parser: duplicate keys → 400; the rest (incl. `__proto__` checks) stays Fastify's. */
export function registerStrictJsonParser(adapter: ParserHost): void {
  // Nest adds its parsers once, on init; doing it now makes init skip them and lets us swap JSON.
  // So `rawBody` and a global prefix are not supported here: the app uses neither.
  adapter.registerParserMiddleware();
  const fastify = adapter.getInstance();
  const { bodyLimit } = fastify.initialConfig;
  const parseDefault = fastify.getDefaultJsonParser('error', 'error');
  fastify.removeContentTypeParser('application/json');
  fastify.addContentTypeParser(
    'application/json',
    { parseAs: 'string', bodyLimit },
    (request, body: string, done) => {
      // The key name is not echoed back: it is client input.
      if (findDuplicateJsonKey(body) !== null) {
        // Fastify's own error: Nest maps it to the same 400 (and log line) as malformed JSON.
        done(new errorCodes.FST_ERR_CTP_INVALID_JSON_BODY(), undefined);
        return;
      }
      // Fastify's own parser is synchronous and answers through `done`.
      void parseDefault(request, body, done);
    },
  );
}
