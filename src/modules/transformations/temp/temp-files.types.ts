export interface TempPair {
  inputPath: string;
  outputPath: string;
  /** Removes both files; never throws, a repeat does nothing. */
  dispose(): Promise<void>;
}
