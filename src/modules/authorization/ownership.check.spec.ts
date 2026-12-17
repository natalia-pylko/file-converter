import { Logger } from '@nestjs/common';

import { AuthorizationAudit } from './authorization-audit';
import { OwnershipDeniedException } from './authorization.exceptions';
import { OwnershipCheck } from './ownership.check';

const ACTOR = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const OTHER = '1b4e28ba-2fa1-41d2-883f-0016d3cca427';
const OPERATION = 'FilesController.findOne';

describe('OwnershipCheck', () => {
  const check = new OwnershipCheck(new AuthorizationAudit());
  let warn: jest.SpyInstance;

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('passes silently for the owner', () => {
    expect(() => check.assert(ACTOR, ACTOR, OPERATION)).not.toThrow();
    expect(warn).not.toHaveBeenCalled();
  });

  it('another owner → OwnershipDeniedException and an ownership_denied log', () => {
    expect(() => check.assert(OTHER, ACTOR, OPERATION)).toThrow(OwnershipDeniedException);
    expect(warn).toHaveBeenCalledWith({
      message: `Access denied: ownership_denied on ${OPERATION}`,
      event: 'authorization_denied',
      result: 'denied',
      category: 'ownership_denied',
      actorUserId: ACTOR,
      operation: OPERATION,
    });
  });

  it('the body carries only the code', () => {
    expect(new OwnershipDeniedException().getResponse()).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      message: 'Not allowed for this resource',
      code: 'ownership_denied',
    });
  });
});
