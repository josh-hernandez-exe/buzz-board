/**
 * Group the burst of identical reads following a live notification. Remove
 * the entry BEFORE the query starts: a new request after a commit can never
 * join a query that might already have taken its snapshot.
 */
export function groupReads<T>() {
  const pending = new Map<string, Promise<T>>();
  return (key: string, load: () => Promise<T>): Promise<T> => {
    const queued = pending.get(key);
    if (queued) return queued;
    const result = new Promise<void>((resolve) => setTimeout(resolve, 4)).then(
      () => {
        pending.delete(key);
        return load();
      },
    );
    pending.set(key, result);
    return result;
  };
}
