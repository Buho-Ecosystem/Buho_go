/**
 * One operation per key at a time, in call order: a cancel queued behind a
 * poll sees the poll's result, never the other way round. A failed operation
 * does not stop the ones behind it.
 */
export function createExclusive() {
  const inFlight = new Map();
  return function exclusive(key, task) {
    const previous = inFlight.get(key) || Promise.resolve();
    const run = previous.catch(() => {}).then(task).finally(() => { if (inFlight.get(key) === run) inFlight.delete(key); });
    inFlight.set(key, run);
    return run;
  };
}
