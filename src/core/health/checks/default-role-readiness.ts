/** Implemented by RBAC: without the default role a newly activated user gets no rights at all. */
export abstract class DefaultRoleReadiness {
  abstract checkReady(): Promise<boolean>;
}
