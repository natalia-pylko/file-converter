import type { Readable } from 'node:stream';

export type StoredFileRead =
  | { status: 'found'; stream: Readable; size: number }
  | { status: 'not_found' };

export type StoredFileDelete = 'deleted' | 'not_found';
