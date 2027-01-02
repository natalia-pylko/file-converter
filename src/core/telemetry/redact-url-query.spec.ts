import { pathOf, redactedQuery, redactedUrl } from './redact-url-query';

describe('redact-url-query', () => {
  it('drops the query from the path', () => {
    expect(pathOf('/users?searchBy=email&q=alice@example.com')).toBe('/users');
    expect(pathOf('/users')).toBe('/users');
  });

  it('replaces every value and keeps the names once', () => {
    expect(redactedQuery('/users?searchBy=email&q=alice@example.com&q=bob')).toBe(
      'searchBy=REDACTED&q=REDACTED',
    );
  });

  it('gives nothing without a query', () => {
    expect(redactedQuery('/users')).toBeUndefined();
    expect(redactedQuery('/users?')).toBeUndefined();
  });

  it('hides a value sent without a name', () => {
    expect(redactedQuery('/history?alice@example.com&page=2')).toBe('REDACTED&page=REDACTED');
  });

  it('redacts the query of a path or an absolute URL', () => {
    expect(redactedUrl('/users?searchBy=email&q=alice@example.com')).toBe(
      '/users?searchBy=REDACTED&q=REDACTED',
    );
    expect(redactedUrl('https://s3.local/bucket/key?X-Id=abc')).toBe(
      'https://s3.local/bucket/key?X-Id=REDACTED',
    );
    expect(redactedUrl('/users')).toBe('/users');
  });
});
