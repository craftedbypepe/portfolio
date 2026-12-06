// Checked access helpers added in the monorepo port (SIE-119) for `noUncheckedIndexedAccess`, instead of `!`.
// Every call site reads an index or key that exists by construction; where Stage A would have gone on to throw
// a TypeError on `undefined`, these throw a RangeError first. No other behaviour changes.

/** `xs[i]` for an index the caller knows is in range. */
export function nth<T>(xs: readonly T[], i: number): T {
  const x = xs[i];
  if (x === undefined) throw new RangeError(`index ${i} is out of range (length ${xs.length})`);
  return x;
}

/** A value the caller knows is present (a map entry or a record key). */
export function must<T>(x: T | undefined, what: string): T {
  if (x === undefined) throw new RangeError(`missing ${what}`);
  return x;
}

/** The list stored under `k`, created empty on first use. */
export function listAt<K, V>(m: Map<K, V[]>, k: K): V[] {
  let list = m.get(k);
  if (!list) {
    list = [];
    m.set(k, list);
  }
  return list;
}

/** `delete record[key]`, written without a dynamic `delete` (lint rule no-dynamic-delete). */
export function removeKey(record: Record<string, unknown>, key: string): void {
  Reflect.deleteProperty(record, key);
}
