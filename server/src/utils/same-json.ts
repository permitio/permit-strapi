function withSortedKeys(_key: string, value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return value;
  return Object.fromEntries(Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : 1)));
}

/** Whether two values are the same as JSON. The order of object keys does not count. */
export function isSameJson(first: unknown, second: unknown): boolean {
  return JSON.stringify(first, withSortedKeys) === JSON.stringify(second, withSortedKeys);
}
