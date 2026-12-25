import { pathOf, redactedQuery } from './redact-url-query';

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
});
