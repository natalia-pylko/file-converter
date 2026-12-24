import { buildPoolTimeouts } from './build-pool-timeouts';

describe('buildPoolTimeouts', () => {
  it('maps every limit; the client waits longer than the server for a query', () => {
    expect(
      buildPoolTimeouts({
        POSTGRES_CONNECT_TIMEOUT_MS: 1000,
        POSTGRES_STATEMENT_TIMEOUT_MS: 3000,
        POSTGRES_LOCK_TIMEOUT_MS: 2000,
        POSTGRES_IDLE_TX_TIMEOUT_MS: 4000,
      }),
    ).toEqual({
      connectionTimeoutMillis: 1000,
      statement_timeout: 3000,
      lock_timeout: 2000,
      idle_in_transaction_session_timeout: 4000,
      query_timeout: 8000,
    });
  });
});
