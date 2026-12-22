import type { TextFormat } from '../formats/text-format.types';

export interface TextUpload {
  source: TextFormat;
  target: TextFormat;
  save: boolean;
  inputSize: number;
}
