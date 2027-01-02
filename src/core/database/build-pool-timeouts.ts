import type { Config } from '@/core/config/config.types';

/** The server cancels first; this one is for a server that no longer answers. */
const QUERY_TIMEOUT_MARGIN_MS = 5000;

type PoolTimeoutConfig = Pick<
  Config,
  | 'POSTGRES_CONNECT_TIMEOUT_MS'
  | 'POSTGRES_STATEMENT_TIMEOUT_MS'
  | 'POSTGRES_LOCK_TIMEOUT_MS'
  | 'POSTGRES_IDLE_TX_TIMEOUT_MS'
>;

/** node-postgres options: without them a hung database holds every request forever. */
export function buildPoolTimeouts(config: PoolTimeoutConfig) {
  return {
    connectionTimeoutMillis: config.POSTGRES_CONNECT_TIMEOUT_MS,
    statement_timeout: config.POSTGRES_STATEMENT_TIMEOUT_MS,
    lock_timeout: config.POSTGRES_LOCK_TIMEOUT_MS,
    idle_in_transaction_session_timeout: config.POSTGRES_IDLE_TX_TIMEOUT_MS,
    query_timeout: config.POSTGRES_STATEMENT_TIMEOUT_MS + QUERY_TIMEOUT_MARGIN_MS,
  };
}
