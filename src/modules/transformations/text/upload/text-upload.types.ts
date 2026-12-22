import type { Upload } from '../../upload/upload.types';
import type { TextFormat } from '../formats/text-format.types';

/** Without `extra`: a text conversion has no options. */
export type TextUpload = Omit<Upload<TextFormat, TextFormat>, 'extra'>;
