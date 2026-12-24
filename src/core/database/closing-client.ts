import { Client } from 'pg';

/** The part of the node-postgres client used here: the project has no `@types/pg`. */
interface PgClient {
  query(...args: unknown[]): unknown;
  end(): Promise<void>;
}

const BaseClient = Client as new (config?: unknown) => PgClient;

/** After a client-side timeout the server may still hold the transaction open: such a connection must not be reused. */
export class ClosingClient extends BaseClient {
  query(...args: unknown[]): unknown {
    const result = super.query(...args);
    if (!(result instanceof Promise)) {
      return result;
    }
    return result.catch((error: unknown) => {
      if (error instanceof Error && error.message === 'Query read timeout') {
        // Marks the client as ending at once, so the pool drops it on release.
        void this.end();
      }
      throw error;
    });
  }
}
