export interface AuthorizationDecision {
  allowed: boolean;
  policyVersion: number;
}

export type PolicyDependency = 'rbac_version' | 'rbac_snapshot';

/** The current policy can't be read: the guard answers 503 and never falls back to an old one. */
export class PolicyUnavailableError extends Error {
  constructor(
    readonly dependency: PolicyDependency,
    options?: ErrorOptions,
  ) {
    super(`Authorization policy unavailable: ${dependency}`, options);
  }
}

/** The guard depends only on this contract; RBAC (feature 05) provides the implementation. */
export abstract class AuthorizationPolicy {
  abstract authorize(
    userId: string,
    permission: string,
    action: string,
  ): Promise<AuthorizationDecision>;
}
