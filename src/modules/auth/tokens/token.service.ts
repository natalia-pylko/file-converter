import { Injectable } from '@nestjs/common';
import { JsonWebTokenError, JwtService, NotBeforeError, TokenExpiredError } from '@nestjs/jwt';
import { isUUID } from 'class-validator';

import { ConfigService } from '@/core/config/config.service';
import { errorCodeOf } from '@/core/logging/error-code';
import { AuthAudit } from '@/modules/auth/audit/auth-audit';
import { TokenSigningFailedException } from '@/modules/auth/auth.exceptions';

import {
  TOKEN_TTL_SECONDS,
  TokenCheck,
  TokenPair,
  TokenRejectReason,
  TokenUse,
} from './token.types';

/** Server clocks may differ a little; more than 30 s is treated as a bad token. */
const CLOCK_TOLERANCE_SECONDS = 30;
/** One fixed algorithm: a token with `alg: none` or RS256 is rejected, never "adapted to". */
const ALGORITHM = 'HS256';

/** What we sign: identity and token type only — no roles, email or other personal data. */
interface Claims {
  sub?: unknown;
  iat?: unknown;
  exp?: unknown;
  token_use?: unknown;
}

@Injectable()
export class TokenService {
  /** Different keys: a refresh token fails the access signature check even before `token_use`. */
  private readonly secrets: Record<TokenUse, string>;
  private readonly issuer: string;
  private readonly audience: string;

  constructor(
    private readonly jwt: JwtService,
    private readonly audit: AuthAudit,
    config: ConfigService,
  ) {
    this.secrets = {
      access: config.get('JWT_ACCESS_SECRET'),
      refresh: config.get('JWT_REFRESH_SECRET'),
    };
    this.issuer = config.get('JWT_ISSUER');
    this.audience = config.get('JWT_AUDIENCE');
  }

  /** Both tokens or an error: the caller sets cookies only after this resolves. */
  async issuePair(userId: string): Promise<TokenPair> {
    try {
      const [accessToken, refreshToken] = await Promise.all([
        this.sign(userId, 'access'),
        this.sign(userId, 'refresh'),
      ]);
      return { accessToken, refreshToken };
    } catch (error) {
      this.audit.tokenSigningFailed(userId, errorCodeOf(error));
      throw new TokenSigningFailedException();
    }
  }

  /** Returns a reason instead of throwing: the caller logs it and answers with one generic 401. */
  async verify(token: string | undefined, use: TokenUse): Promise<TokenCheck> {
    if (!token) {
      return { ok: false, reason: 'missing' };
    }

    let claims: Claims;
    try {
      claims = await this.jwt.verifyAsync<Claims>(token, {
        secret: this.secrets[use],
        algorithms: [ALGORITHM],
        issuer: this.issuer,
        audience: this.audience,
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
      });
    } catch (error) {
      if (error instanceof JsonWebTokenError) {
        return { ok: false, reason: reasonOf(error) };
      }
      throw error; // not a token problem (e.g. a bug): let it be a 500
    }

    return checkClaims(claims, use);
  }

  private sign(userId: string, use: TokenUse): Promise<string> {
    return this.jwt.signAsync(
      { sub: userId, token_use: use },
      {
        secret: this.secrets[use],
        algorithm: ALGORITHM,
        expiresIn: TOKEN_TTL_SECONDS[use],
        issuer: this.issuer,
        audience: this.audience,
      },
    );
  }
}

/** The library checks signature, exp, iss and aud; it does not require exp or check iat and sub. */
function checkClaims(claims: Claims, use: TokenUse): TokenCheck {
  const now = Math.floor(Date.now() / 1000);
  const validClaims =
    typeof claims.sub === 'string' &&
    isUUID(claims.sub) && // a non-UUID would fail the Postgres uuid cast later with a 500
    typeof claims.iat === 'number' &&
    claims.iat <= now + CLOCK_TOLERANCE_SECONDS &&
    typeof claims.exp === 'number';

  if (!validClaims) {
    return { ok: false, reason: 'claims' };
  }
  if (claims.token_use !== use) {
    return { ok: false, reason: 'token_use' };
  }
  return { ok: true, userId: claims.sub as string };
}

/** jsonwebtoken reports the cause in the message only. */
function reasonOf(error: JsonWebTokenError): TokenRejectReason {
  if (error instanceof TokenExpiredError) {
    return 'expired';
  }
  if (error instanceof NotBeforeError) {
    return 'claims';
  }
  const { message } = error;
  if (
    message === 'invalid signature' ||
    message === 'jwt signature is required' ||
    message.startsWith('invalid algorithm')
  ) {
    return 'signature';
  }
  if (message.startsWith('jwt issuer invalid') || message.startsWith('jwt audience invalid')) {
    return 'claims';
  }
  return 'malformed';
}
