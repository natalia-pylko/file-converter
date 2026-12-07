import { DECORATORS } from '@nestjs/swagger';

import { ApiTooManyRequests } from './api-too-many-requests.decorator';
import { GLOBAL_THROTTLER, ThrottlerName } from './use-throttler.decorator';

interface TooManyRequestsMetadata {
  description: string;
  examples: Record<string, { summary: string; value: { statusCode: number } }>;
  headers: Record<string, { description: string }>;
}

class TestController {
  @ApiTooManyRequests(ThrottlerName.Login)
  plain(): void {}

  @ApiTooManyRequests(ThrottlerName.Resend, {
    description: 'Cooldown or rate limit',
    examples: { cooldown: { summary: 'Cooldown', value: { statusCode: 429 } } },
    headers: {
      'Retry-After': { description: 'Cooldown seconds' },
      'Retry-After-resend': { description: 'Custom text' },
    },
  })
  withOwn(): void {}

  @ApiTooManyRequests(GLOBAL_THROTTLER)
  globalOnly(): void {}
}

function metadataOf(method: keyof TestController): TooManyRequestsMetadata {
  const handler = Object.getOwnPropertyDescriptor(TestController.prototype, method)
    ?.value as object;
  const responses = Reflect.getMetadata(DECORATORS.API_RESPONSE, handler) as Record<
    string,
    TooManyRequestsMetadata
  >;
  return responses['429'];
}

describe('ApiTooManyRequests', () => {
  it('documents the global and the named Retry-After headers by default', () => {
    const response = metadataOf('plain');

    expect(response.description).toBe('Rate limit exceeded');
    expect(Object.keys(response.examples)).toEqual(['rateLimited']);
    expect(response.examples.rateLimited.value.statusCode).toBe(429);
    expect(Object.keys(response.headers)).toEqual(['Retry-After', 'Retry-After-login']);
  });

  it('documents only Retry-After for a route under the global limit only', () => {
    expect(Object.keys(metadataOf('globalOnly').headers)).toEqual(['Retry-After']);
  });

  it('keeps the route own examples and headers next to the shared ones', () => {
    const response = metadataOf('withOwn');

    expect(response.description).toBe('Cooldown or rate limit');
    expect(Object.keys(response.examples)).toEqual(['cooldown', 'rateLimited']);
    expect(Object.keys(response.headers).sort()).toEqual(['Retry-After', 'Retry-After-resend']);
    expect(response.headers['Retry-After-resend'].description).toBe('Custom text');
    expect(response.headers['Retry-After'].description).toBe('Cooldown seconds');
  });
});
