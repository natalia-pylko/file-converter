export type TargetKind = 'own' | 'foreign';

export function resolveTargetKind(actorUserId: string, targetUserId: string): TargetKind {
  return actorUserId === targetUserId ? 'own' : 'foreign';
}
