/** Implemented by the authorization policy (RBAC); core/health stays free of src/modules imports. */
export abstract class PolicyReadiness {
  /** True only while the current policy is loaded; a failed reload makes it false. */
  abstract ready(): boolean;
}
