/** What one route accepts; the reader itself knows no formats. */
export interface UploadRules<S extends string, T extends string> {
  /** The extension declares the source format; the converter then proves it. */
  formatByExtension: ReadonlyMap<string, S>;
  mimeTypes: Readonly<Record<S, readonly string[]>>;
  targets: readonly T[];
  maxInputBytes: Readonly<Record<S, number>>;
  /** Optional text fields besides `targetFormat` and `save`; returned as they came. */
  extraFields?: readonly string[];
  /** Bytes in one text field. */
  fieldSize?: number;
}

export interface Upload<S extends string, T extends string> {
  source: S;
  target: T;
  save: boolean;
  inputSize: number;
  extra: ReadonlyMap<string, string>;
}
