import { requestContext } from './request-context';

describe('requestContext', () => {
  it('keeps the policy version set inside a request for the rest of it', async () => {
    await requestContext.run({ requestId: 'req-1' }, async () => {
      await Promise.resolve();
      requestContext.setPolicyVersion(7);
      await Promise.resolve();

      expect(requestContext.policyVersion()).toBe(7);
      expect(requestContext.requestId()).toBe('req-1');
    });
  });

  it('outside a request: setting is a no-op, reading gives undefined', () => {
    requestContext.setPolicyVersion(3);

    expect(requestContext.policyVersion()).toBeUndefined();
  });
});
