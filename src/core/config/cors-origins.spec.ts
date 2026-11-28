import { ORIGIN_PATTERN, parseCorsOrigins } from './cors-origins';

describe('parseCorsOrigins', () => {
  it('splits by comma, trims and drops empty items', () => {
    expect(parseCorsOrigins(' http://localhost:4200 ,, https://app.example.com ')).toEqual([
      'http://localhost:4200',
      'https://app.example.com',
    ]);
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
