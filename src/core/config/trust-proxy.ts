import Joi from 'joi';

/** Named address ranges that Fastify (proxy-addr) understands. */
const PRESETS = ['loopback', 'linklocal', 'uniquelocal'];

const HOPS_PATTERN = /^\d+$/;

const IP_OR_CIDR = Joi.string().ip({ version: ['ipv4', 'ipv6'], cidr: 'optional' });

/** `/0` is every address, the same as `true`. */
const WHOLE_INTERNET = /\/0$/;

/**
 * `TRUST_PROXY` → Fastify `trustProxy`: empty → `false` (no proxy), `1`… → number of proxies,
 * else a comma-separated list of trusted addresses.
 * Never `true`: any client could then fake X-Forwarded-For and bypass rate limits.
 */
export function parseTrustProxy(value?: string): false | number | string[] {
  const trimmed = value?.trim() ?? '';
  if (trimmed === '') {
    return false;
  }
  if (HOPS_PATTERN.test(trimmed)) {
    return Number(trimmed);
  }
  return trimmed
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/** An IP, a CIDR range or a preset name. */
const isTrustedAddress = (item: string): boolean =>
  PRESETS.includes(item) || (!WHOLE_INTERNET.test(item) && !IP_OR_CIDR.validate(item).error);

/** Empty, a number of proxies ≥ 1, or a list of trusted addresses. */
export function isValidTrustProxy(value: string): boolean {
  const parsed = parseTrustProxy(value);
  if (parsed === false) {
    return true;
  }
  if (typeof parsed === 'number') {
    return parsed >= 1;
  }
  return parsed.length > 0 && parsed.every(isTrustedAddress);
}
