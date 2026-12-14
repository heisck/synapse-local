/**
 * Runs tasks with the same key one after another, in the order they were asked for; tasks with different keys run
 * side by side. Each caller gets its own task's result or error. A failed task does not stop the next one: it starts
 * once the earlier one has settled, whatever the outcome.
 */
export function createOneAtATimeQueue(): <T>(key: string, task: () => Promise<T>) => Promise<T> {
  const tails = new Map<string, Promise<void>>();
  return <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const result = (tails.get(key) ?? Promise.resolve()).then(task);
    // The tail only orders the next task. The caller above already holds this task's error, so the tail drops it.
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    tails.set(key, tail);
    void tail.then(() => {
      if (tails.get(key) === tail) tails.delete(key);
    });
    return result;
  };
}
