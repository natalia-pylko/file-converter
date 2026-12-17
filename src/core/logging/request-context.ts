import { AsyncLocalStorage } from 'node:async_hooks';

interface RequestContext {
  requestId: string;
  /** Set by a request that changed the access policy, for its audit log. */
  policyVersion?: number;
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

  /** No-op outside a request. */
  setPolicyVersion(version: number): void {
    const store = storage.getStore();
    if (store) {
      store.policyVersion = version;
    }
  },

  policyVersion(): number | undefined {
    return storage.getStore()?.policyVersion;
  },
};
