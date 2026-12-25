import { context, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from '@opentelemetry/sdk-trace';

/** A real tracer for unit tests: finished spans land in `exporter`. Call `stop()` in afterAll. */
export function startInMemoryTracing() {
  const exporter = new InMemorySpanExporter();
  const provider = new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter })] });
  const contextManager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(contextManager);
  trace.setGlobalTracerProvider(provider);

  return {
    exporter,
    tracer: trace.getTracer('test'),
    async stop(): Promise<void> {
      await provider.shutdown();
      trace.disable();
      context.disable();
    },
  };
}
