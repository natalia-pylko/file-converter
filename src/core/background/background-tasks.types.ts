export interface BackgroundTask {
  name: string;
  intervalMs: number;
  firstRunDelayMs?: number;
  hungAfterMs: number;
  run(signal: AbortSignal): Promise<unknown>;
  onError(error: unknown): void;
}
