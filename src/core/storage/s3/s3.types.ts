export type S3ErrorClass =
  | { kind: 'not_found' }
  | { kind: 'exists' }
  | { kind: 'failure'; code: string };
