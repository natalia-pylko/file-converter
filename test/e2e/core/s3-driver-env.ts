import { randomUUID } from 'node:crypto';

export const S3_APP_BUCKET = `fc-app-${process.env.JEST_WORKER_ID}-${randomUUID().slice(0, 8)}`;

// Import this file first: the env is frozen when AppModule is imported.
process.env.TRANSFORM_STORAGE_DRIVER = 's3';
process.env.USERS_PHOTO_STORAGE_DRIVER = 's3';
process.env.S3_BUCKET = S3_APP_BUCKET;
