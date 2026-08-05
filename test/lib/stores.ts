// The shape a real external store has, in miniature: a value nobody transports
// through the subscription, a `subscribe` matching `Source`, and a setter that
// notifies. `listenerCount` is what lets a test assert an unsubscribe actually
// ran, rather than inferring it from a render that didn't happen.

export type Store<T> = {
  subscribe(listener: () => void): () => void;
  get(): T;
  set(next: T): void;
  listenerCount(): number;
};

export const createStore = <T>(initial: T): Store<T> => {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: (): T => value,
    set(next: T): void {
      value = next;
      // Copied first, exactly as a real store must: a listener that
      // unsubscribes mid-notification would otherwise mutate the set being
      // iterated.
      for (const listener of [...listeners]) listener();
    },
    listenerCount: (): number => listeners.size,
  };
};
