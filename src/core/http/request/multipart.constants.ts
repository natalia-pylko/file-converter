/**
 * Defaults of every multipart upload: one file of at most 5 MiB and nothing else. A route that
 * needs more passes its own limits to `request.parts()`.
 */
export const MULTIPART_LIMITS = {
  fileSize: 5 * 1024 * 1024,
  files: 1,
  fields: 0,
  parts: 1,
  headerPairs: 100,
} as const;
