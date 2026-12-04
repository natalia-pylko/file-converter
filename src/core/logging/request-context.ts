import { AsyncLocalStorage } from 'node:async_hooks';

interface RequestContext {
  requestId: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** Per-request values without passing them through every call; like React Context for async code. */
export const requestContext = {
  /** `fn` and everything it awaits see this context. */
  run<T>(context: RequestContext, fn: () => T): T {
    return storage.run(context, fn);
  },

  /** Undefined outside a request: startup, timers, tests. */
  requestId(): string | undefined {
    return storage.getStore()?.requestId;
  },
};
