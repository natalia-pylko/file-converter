/** Every thread is taken and the queue is full: nothing was started. */
export class ConversionPoolBusyError extends Error {
  constructor() {
    super('The conversion queue is full');
    this.name = 'ConversionPoolBusyError';
  }
}
