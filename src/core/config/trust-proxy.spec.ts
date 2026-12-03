import { isValidTrustProxy, parseTrustProxy } from './trust-proxy';

describe('parseTrustProxy', () => {
  it.each([undefined, '', '  '])('turns %j into false (no proxy)', (value) => {
    expect(parseTrustProxy(value)).toBe(false);
  });

  it('turns a number into the count of proxies', () => {
    expect(parseTrustProxy('1')).toBe(1);
  });

  it('splits addresses by comma, trims and drops empty items', () => {
    expect(parseTrustProxy(' 10.0.0.5 ,, 10.0.0.0/8 ,loopback ')).toEqual([
      '10.0.0.5',
      '10.0.0.0/8',
      'loopback',
    ]);
  });
});

describe('isValidTrustProxy', () => {
  it.each([
    '',
    '1',
    '2',
    '10.0.0.5',
    '::1',
    '10.0.0.0/8',
    '10.0.0.0/32',
    'fd00::/8',
    'loopback',
    'linklocal',
    'uniquelocal',
    '10.0.0.5, 192.168.0.0/16, loopback',
  ])('accepts %j', (value) => {
    expect(isValidTrustProxy(value)).toBe(true);
  });

  it.each([
    // `true` would trust X-Forwarded-For from any client.
    'true',
    'false',
    // Zero proxies is "no proxy": leave the variable empty.
    '0',
    ',',
    'nginx',
    '10.0.0',
    '10.0.0.0/33',
    'fd00::/129',
    '10.0.0.0/',
    '10.0.0.0/8/8',
    // `/0` trusts every client, like `true`.
    '0.0.0.0/0',
    '::/0',
    // IPvFuture: Joi accepts it by default, Fastify does not.
    'v1.fe',
    '10.0.0.5, *',
  ])('rejects %j', (value) => {
    expect(isValidTrustProxy(value)).toBe(false);
  });
});
