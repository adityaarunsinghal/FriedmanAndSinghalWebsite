// Reply bodies stay in memory for this page only. The server's ETag remains the
// authority for saves, including while a recent reply is displayed immediately.
export function replyCache<T>(read: () => Promise<T>, maxAge = 30000) {
  let current: T | undefined;
  let confirmedAt = 0;
  let generation = 0;
  let pending: Promise<T | undefined> | undefined;

  function invalidateRead() {
    generation++;
    pending = undefined;
    confirmedAt = 0;
  }

  return {
    get current() {
      return current;
    },
    get fresh() {
      return current !== undefined && Date.now() - confirmedAt < maxAge;
    },
    invalidateRead,
    confirm(value: T) {
      invalidateRead();
      current = value;
      confirmedAt = Date.now();
    },
    refresh() {
      if (pending) return pending;
      const started = generation;
      const request = read().then((value) => {
        // A read started before a save cannot replace that save's result.
        if (started !== generation) return undefined;
        current = value;
        confirmedAt = Date.now();
        return value;
      });
      pending = request;
      void request
        .finally(() => {
          if (pending === request) pending = undefined;
        })
        .catch(() => {});
      return request;
    },
  };
}
