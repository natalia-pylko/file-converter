import { isValidCorsOrigins, ORIGIN_PATTERN, parseCorsOrigins } from './cors-origins';

describe('parseCorsOrigins', () => {
  it('splits by comma, trims and drops empty items', () => {
    expect(parseCorsOrigins(' http://localhost:4200 ,, https://app.example.com ')).toEqual([
      'http://localhost:4200',
      'https://app.example.com',
    ]);
  });

  it('lower-cases origins, as browsers send them', () => {
    expect(parseCorsOrigins('https://App.Example.com')).toEqual(['https://app.example.com']);
  });
});

describe('isValidCorsOrigins', () => {
  it('accepts a list of valid origins', () => {
    expect(isValidCorsOrigins('http://localhost:4200, https://app.example.com')).toBe(true);
  });

  it.each([',', ' , ', 'http://localhost:4200,*'])('rejects %j', (value) => {
    expect(isValidCorsOrigins(value)).toBe(false);
  });
});

describe('ORIGIN_PATTERN', () => {
  it.each(['http://localhost:4200', 'https://app.example.com'])('accepts %s', (origin) => {
    expect(ORIGIN_PATTERN.test(origin)).toBe(true);
  });

  it.each(['localhost:4200', 'https://app.example.com/', 'https://a.com/path', '*'])(
    'rejects %s',
    (origin) => {
      expect(ORIGIN_PATTERN.test(origin)).toBe(false);
    },
  );
});
