/** Implemented by the authorization policy (RBAC); core/health stays free of src/modules imports. */
export abstract class PolicyReadiness {
  /** Checks the current policy and retries a failed load: a probe alone must be able to recover. */
  abstract checkReady(): Promise<boolean>;
}
