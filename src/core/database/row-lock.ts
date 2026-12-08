/** SELECT … FOR UPDATE until COMMIT: parallel writers take turns. Needs @Transactional. */
export const WITH_ROW_LOCK = { mode: 'pessimistic_write' } as const;
