/** Why an object must go: replaced or cleared photo, or an upload no profile points to. */
export enum CleanupJobReason {
  PhotoReplaced = 'photo_replaced',
  PhotoCleared = 'photo_cleared',
  OrphanUpload = 'orphan_upload',
}
