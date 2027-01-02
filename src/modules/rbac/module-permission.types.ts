export interface ModulePermission {
  readonly name: string;
  readonly actions: readonly string[];
  /** The part of `actions` granted to the default `user` role. */
  readonly userActions: readonly string[];
}
