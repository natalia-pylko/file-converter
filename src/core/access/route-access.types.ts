export interface PermissionRequirement {
  permission: string;
  action: string;
  /** A granted request is logged at `log` level, not `debug`. */
  critical?: boolean;
}

export interface ReceiptDeclaration {
  /** Lowercased by ReceiptAccess: Node stores request header names in lowercase and the guard reads them by this key. */
  header: string;
}

export interface RouteAccessMetadata {
  isPublic?: boolean;
  requirement?: PermissionRequirement;
  receipt?: ReceiptDeclaration;
}

export type RouteAccessProblem =
  | 'missing'
  | 'public_with_other'
  | 'bad_permission_name'
  | 'bad_receipt_header';

export interface RouteAccessIssue {
  operation: string;
  problem: RouteAccessProblem;
}

export type RouteAccess =
  | { kind: 'public' }
  | { kind: 'protected'; requirement: PermissionRequirement }
  | { kind: 'receipt'; header: string; requirement?: PermissionRequirement }
  | { kind: 'invalid'; problem: RouteAccessProblem };

export type RouteHandler = (...args: never[]) => unknown;
