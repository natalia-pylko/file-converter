import { isDbTime, isIsoTime } from './db-time';

describe('isDbTime', () => {
  it('accepts microseconds and Z', () => {
    expect(isDbTime('2026-12-25T10:20:30.123456Z')).toBe(true);
  });

  it.each([
    ['milliseconds only', '2026-12-25T10:20:30.123Z'],
    ['30 February', '2026-02-30T10:20:30.123456Z'],
    ['year 0000', '0000-01-01T00:00:00.000000Z'],
    ['an offset instead of Z', '2026-12-25T10:20:30.123456+01:00'],
    ['not a string', 1_766_000_000_000],
  ])('rejects %s', (_name, value) => {
    expect(isDbTime(value)).toBe(false);
  });
});

describe('isIsoTime', () => {
  it('accepts an ISO time with milliseconds', () => {
    expect(isIsoTime('2026-12-25T10:20:30.123Z')).toBe(true);
  });

  it.each([
    ['30 February', '2026-02-30T10:20:30.123Z'],
    ['no milliseconds', '2026-12-25T10:20:30Z'],
    ['not a string', null],
  ])('rejects %s', (_name, value) => {
    expect(isIsoTime(value)).toBe(false);
  });
});
