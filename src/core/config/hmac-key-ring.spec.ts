import { hmacKeyRingProblem, parseHmacKeyRing } from './hmac-key-ring';

const OLD = 'o'.repeat(32);
const CURRENT = 'c'.repeat(32);

const problemOf = (value: string, activeKid = 'current') =>
  hmacKeyRingProblem(parseHmacKeyRing(value), activeKid);

describe('parseHmacKeyRing', () => {
  it('splits keys by comma and each key by the first colon', () => {
    expect(parseHmacKeyRing('old:abc, current:d:e=')).toEqual([
      { kid: 'old', secret: 'abc' },
      { kid: 'current', secret: 'd:e=' },
    ]);
  });
});

describe('hmacKeyRingProblem', () => {
  it('accepts a ring with an active key, in any order', () => {
    expect(problemOf(`old:${OLD},current:${CURRENT}`)).toBeUndefined();
    expect(problemOf(`current:${CURRENT},old:${OLD}`)).toBeUndefined();
  });

  it.each([
    ['an empty string', ''],
    ['a trailing comma', `current:${CURRENT},`],
    ['no colon', CURRENT],
    ['an empty kid', `:${CURRENT}`],
    ['a kid with a space', `cur rent:${CURRENT}`],
    ['a kid of 33 characters', `${'k'.repeat(33)}:${CURRENT}`],
  ])('rejects %s', (_, value) => {
    expect(problemOf(value)).toContain('must be kid:secret');
  });

  it('accepts a kid of 32 characters', () => {
    const kid = 'k'.repeat(32);
    expect(problemOf(`${kid}:${CURRENT}`, kid)).toBeUndefined();
  });

  it('wants at least 32 bytes in every secret, not only in the active one', () => {
    expect(problemOf('current:')).toContain('at least 32 bytes');
    expect(problemOf(`current:${'c'.repeat(31)}`)).toContain('at least 32 bytes');
    expect(problemOf(`current:${CURRENT},old:short`)).toBe('key 2 must be at least 32 bytes');
    expect(problemOf(`current:${'я'.repeat(16)}`)).toBeUndefined();
  });

  it.each([` ${CURRENT}`, `${CURRENT.slice(0, 16)} ${CURRENT}`, `${CURRENT}\t${CURRENT}`])(
    'rejects a space inside an entry: it would hide a repeated or shared secret (%j)',
    (secret) => {
      expect(problemOf(`old:${CURRENT},current:${secret}`)).toBe(
        'key 2 must have no spaces in the secret',
      );
    },
  );

  it('rejects a repeated kid and a repeated secret', () => {
    expect(problemOf(`current:${CURRENT},current:${OLD}`)).toBe('key 2 repeats a kid');
    expect(problemOf(`current:${CURRENT},old:${CURRENT}`)).toBe('key 2 repeats a secret');
  });

  it('rejects a ring without the active key', () => {
    expect(problemOf(`old:${OLD}`)).toBe('has no key with the active kid');
  });

  it('never quotes the value: an entry without a colon may be the secret itself', () => {
    const problems = [
      problemOf('super-private-value'),
      problemOf('current:super-private-value'),
      problemOf(`current:${CURRENT},old:${CURRENT}`),
    ];
    for (const problem of problems) {
      expect(problem).toBeDefined();
      expect(problem).not.toContain('super-private-value');
      expect(problem).not.toContain(CURRENT);
    }
  });
});
