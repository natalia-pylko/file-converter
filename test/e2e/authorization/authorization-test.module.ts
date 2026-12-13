import {
  Controller,
  Get,
  HttpCode,
  Module,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';

import { Public } from '@/core/access/public.decorator';
import {
  AuthorizationDecision,
  AuthorizationPolicy,
  PolicyDependency,
  PolicyUnavailableError,
} from '@/modules/authorization/authorization-policy';
import { AuthorizationModule } from '@/modules/authorization/authorization.module';
import { CurrentUserId } from '@/modules/authorization/current-user-id.decorator';
import { OwnershipCheck } from '@/modules/authorization/ownership.check';
import {
  ReceiptAccess,
  RequirePermission,
} from '@/modules/authorization/require-permission.decorator';

export const PROTECTED_URL = '/test/protected';
export const RECEIPT_HEADER = 'test-receipt';
/** Owner id the test controller treats as a missing resource (404). */
export const MISSING_OWNER = 'missing';
// Declared mixed-case on purpose: the e2e sends RECEIPT_HEADER and proves the decorator lowercases it.
const DECLARED_RECEIPT_HEADER = 'Test-Receipt';

/** Handlers that ran, to prove a rejected request never reached one. */
export const handled: string[] = [];

/** RBAC stand-in: rights change between requests without a new JWT, like the real snapshot will. */
export class FakeAuthorizationPolicy extends AuthorizationPolicy {
  calls = 0;
  version = 1;
  private readonly grants = new Set<string>();
  private failure?: PolicyDependency;

  grant(userId: string, permission: string, action: string): void {
    this.grants.add(`${userId}:${permission}@${action}`);
    this.version += 1;
  }

  revoke(userId: string, permission: string, action: string): void {
    this.grants.delete(`${userId}:${permission}@${action}`);
    this.version += 1;
  }

  failWith(dependency: PolicyDependency | undefined): void {
    this.failure = dependency;
  }

  authorize(userId: string, permission: string, action: string): Promise<AuthorizationDecision> {
    this.calls += 1;
    if (this.failure) {
      return Promise.reject(new PolicyUnavailableError(this.failure));
    }
    return Promise.resolve({
      allowed: this.grants.has(`${userId}:${permission}@${action}`),
      policyVersion: this.version,
    });
  }
}

@Controller('test')
class AuthorizationTestController {
  constructor(private readonly ownership: OwnershipCheck) {}

  @RequirePermission('test', 'read')
  @Get('protected')
  whoAmI(@CurrentUserId() userId: string): { userId: string } {
    handled.push('whoAmI');
    return { userId };
  }

  @RequirePermission('test', 'write')
  @Post('protected')
  @HttpCode(200)
  write(@CurrentUserId() userId: string): { userId: string } {
    handled.push('write');
    return { userId };
  }

  @Public()
  @Get('public')
  open(): { ok: true } {
    handled.push('open');
    return { ok: true };
  }

  @ReceiptAccess(DECLARED_RECEIPT_HEADER, 'test', 'read')
  @Get('receipt')
  byReceipt(@Req() request: FastifyRequest): { via: 'receipt' | 'session' } {
    handled.push('byReceipt');
    return { via: request.userId ? 'session' : 'receipt' };
  }

  @ReceiptAccess(DECLARED_RECEIPT_HEADER)
  @Get('receipt-only')
  byReceiptOnly(): { ok: true } {
    handled.push('byReceiptOnly');
    return { ok: true };
  }

  @RequirePermission('test', 'read', { critical: true })
  @Get('critical')
  critical(): { ok: true } {
    handled.push('critical');
    return { ok: true };
  }

  // The path param stands in for a loaded resource's owner: 404 first, then ownership.
  @RequirePermission('test', 'read')
  @Get('owned/:ownerId')
  owned(@Param('ownerId') ownerId: string, @CurrentUserId() userId: string): { ok: true } {
    handled.push('owned');
    if (ownerId === MISSING_OWNER) {
      throw new NotFoundException();
    }
    this.ownership.assert(ownerId, userId, 'AuthorizationTestController.owned');
    return { ok: true };
  }
}

@Module({ imports: [AuthorizationModule], controllers: [AuthorizationTestController] })
export class AuthorizationTestModule {}

@Controller('test-misconfigured')
class MisconfiguredTestController {
  @Get('forgotten')
  forgotten(): void {
    handled.push('forgotten');
  }
}

@Module({ controllers: [MisconfiguredTestController] })
export class MisconfiguredTestModule {}
