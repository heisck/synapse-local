import { useSyncExternalStore } from "react";

/** A value held outside React state, so writing it re-renders only the components that read it. */
export interface ValueStore<T> {
  get(): T;
  /** Replaces the value; listeners hear only when `same` says it changed. */
  set(next: T | ((current: T) => T)): void;
  subscribe(listener: () => void): () => void;
}

/** Same when every top-level field is the same value. */
export const sameFields = <T extends object>(a: T, b: T) =>
  (Object.keys(a) as (keyof T)[]).every((key) => Object.is(a[key], b[key]));

/**
 * For values that change many times a second (a streamed reply, the word being spoken): a parent that only writes
 * them stops re-rendering its whole tree for each one.
 */
export function createValueStore<T>(initial: T, same: (a: T, b: T) => boolean = Object.is): ValueStore<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next) {
      const resolved = typeof next === "function" ? (next as (current: T) => T)(value) : next;
      if (same(resolved, value)) return;
      value = resolved;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Reads one value from the store; the component re-renders only when that selected value changes. */
export function useStoreValue<T, S>(store: ValueStore<T>, select: (value: T) => S): S {
  const read = () => select(store.get());
  return useSyncExternalStore(store.subscribe, read, read);
}
