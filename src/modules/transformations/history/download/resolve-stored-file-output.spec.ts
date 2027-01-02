import { TransformationType } from '../../transformation-type.enum';

import { resolveStoredFileOutput } from './resolve-stored-file-output';

describe('resolveStoredFileOutput', () => {
  it.each([
    [TransformationType.File, 'csv', 'text/csv; charset=utf-8', 'csv'],
    [TransformationType.File, 'json', 'application/json; charset=utf-8', 'json'],
    [TransformationType.File, 'xml', 'application/xml; charset=utf-8', 'xml'],
    [TransformationType.File, 'yaml', 'application/yaml; charset=utf-8', 'yaml'],
    [TransformationType.Image, 'png', 'image/png', 'png'],
    [TransformationType.Image, 'jpeg', 'image/jpeg', 'jpeg'],
  ])('%s to %s', (type, target, contentType, extension) => {
    expect(resolveStoredFileOutput(type, target)).toEqual({ contentType, extension });
  });

  it.each([
    [TransformationType.File, 'png'],
    [TransformationType.Image, 'csv'],
    [TransformationType.File, 'toString'],
  ])('%s to %s is unknown', (type, target) => {
    expect(resolveStoredFileOutput(type, target)).toBeNull();
  });
});
