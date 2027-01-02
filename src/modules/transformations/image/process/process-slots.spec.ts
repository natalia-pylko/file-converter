import { ConversionPoolBusyError } from '../../conversion-pool-busy.error';
import { ProcessSlots } from './process-slots';

const NEVER = new AbortController().signal;

describe('ProcessSlots', () => {
  /** Records the order in which the waiting ones get a place. */
  const waitFor = (slots: ProcessSlots, name: string, order: string[], signal = NEVER) =>
    slots.acquire(signal).then((release) => {
      order.push(name);
      return release;
    });
  const settled = () => new Promise((resolve) => setImmediate(resolve));

  it('gives a free place at once and the next one after a release, in order', async () => {
    const slots = new ProcessSlots(1, 2);
    const order: string[] = [];
    const release = await slots.acquire(NEVER);
    const first = waitFor(slots, 'first', order);
    const second = waitFor(slots, 'second', order);
    await settled();
    expect(order).toEqual([]);

    release();
    const releaseFirst = await first;
    await settled();
    expect(order).toEqual(['first']);

    releaseFirst();
    await second;
    expect(order).toEqual(['first', 'second']);
  });

  it('a full queue refuses; with queue 0 nobody waits', async () => {
    const slots = new ProcessSlots(1, 0);
    const release = await slots.acquire(NEVER);

    await expect(slots.acquire(NEVER)).rejects.toBeInstanceOf(ConversionPoolBusyError);

    release();
    await expect(slots.acquire(NEVER)).resolves.toEqual(expect.any(Function));
  });

  it('a second release of the same place frees nothing', async () => {
    const slots = new ProcessSlots(1, 0);
    const release = await slots.acquire(NEVER);
    release();
    await slots.acquire(NEVER);

    release();

    await expect(slots.acquire(NEVER)).rejects.toBeInstanceOf(ConversionPoolBusyError);
  });

  it('a cancelled one leaves the queue and its place in it', async () => {
    const slots = new ProcessSlots(1, 1);
    const order: string[] = [];
    const release = await slots.acquire(NEVER);
    const abort = new AbortController();
    const cancelled = waitFor(slots, 'cancelled', order, abort.signal);

    abort.abort(new Error('stop'));
    await expect(cancelled).rejects.toThrow('stop');
    const next = waitFor(slots, 'next', order);
    release();

    await next;
    expect(order).toEqual(['next']);
  });

  it('a signal that has fired before gets no place', async () => {
    const slots = new ProcessSlots(1, 0);

    await expect(slots.acquire(AbortSignal.abort(new Error('late')))).rejects.toThrow('late');
    await expect(slots.acquire(NEVER)).resolves.toEqual(expect.any(Function));
  });
});
