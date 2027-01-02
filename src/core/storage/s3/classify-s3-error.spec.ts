import { classifyS3Error } from './classify-s3-error';

const serviceError = (name: string, status: number) =>
  Object.assign(new Error('bucket private-bucket key results/abc'), {
    name,
    $metadata: { httpStatusCode: status },
  });

describe('classifyS3Error', () => {
  it.each([
    ['NoSuchKey', 404],
    ['NotFound', 404],
  ])('%s %i is a missing object', (name, status) => {
    expect(classifyS3Error(serviceError(name, status))).toEqual({ kind: 'not_found' });
  });

  it('412 means the object already exists', () => {
    expect(classifyS3Error(serviceError('PreconditionFailed', 412))).toEqual({ kind: 'exists' });
  });

  it.each([
    ['AccessDenied', 403],
    ['NoSuchBucket', 404],
    ['SlowDown', 503],
  ])('%s %i is a failure named by the error, without its message', (name, status) => {
    expect(classifyS3Error(serviceError(name, status))).toEqual({ kind: 'failure', code: name });
  });

  it('takes the name of a timeout and the code of a refused connection', () => {
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    const refused = Object.assign(new Error('connect 10.0.0.1:9000'), { code: 'ECONNREFUSED' });

    expect(classifyS3Error(timeout)).toEqual({ kind: 'failure', code: 'TimeoutError' });
    expect(classifyS3Error(refused)).toEqual({ kind: 'failure', code: 'ECONNREFUSED' });
  });

  it('copes with a value that is not an error', () => {
    expect(classifyS3Error({ name: 'Weird' })).toEqual({ kind: 'failure', code: 'Weird' });
    expect(classifyS3Error(undefined)).toEqual({ kind: 'failure', code: 'unknown' });
  });
});
