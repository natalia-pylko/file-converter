import type {
  PermissionRequirement,
  RouteAccess,
  RouteAccessMetadata,
  RouteAccessProblem,
} from './route-access.types';

// RBAC name format (course 2.1.3): any other name never matches the policy and would be a silent 403.
const PERMISSION_NAME = /^[a-z][a-z0-9._-]{0,63}$/;
// Lowercased HTTP token: any other name never matches an incoming header, so the path it opens would be dead.
const HEADER_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** One access kind (a receipt may also carry a permission), or `invalid`: never opens the route by mistake. */
export function resolveRouteAccess({
  isPublic,
  requirement,
  receipt,
}: RouteAccessMetadata): RouteAccess {
  if (isPublic) {
    return requirement || receipt ? invalid('public_with_other') : { kind: 'public' };
  }
  if (requirement && !isValidRequirement(requirement)) {
    return invalid('bad_permission_name');
  }
  // Next to a receipt the route would have two ways in without a session.
  if (
    requirement?.replayHeader !== undefined &&
    (receipt || !HEADER_NAME.test(requirement.replayHeader))
  ) {
    return invalid('bad_replay_header');
  }
  if (receipt) {
    if (!HEADER_NAME.test(receipt.header)) {
      return invalid('bad_receipt_header');
    }
    return { kind: 'receipt', header: receipt.header, requirement };
  }
  return requirement ? { kind: 'protected', requirement } : invalid('missing');
}

const isValidRequirement = ({ permission, action }: PermissionRequirement): boolean =>
  PERMISSION_NAME.test(permission) && PERMISSION_NAME.test(action);

const invalid = (problem: RouteAccessProblem): RouteAccess => ({ kind: 'invalid', problem });
