/**
 * Deep equality for audit `before`/`after` values read back from `jsonb`.
 * Postgres stores a jsonb object's keys in its own order (shorter keys first),
 * so `JSON.stringify(row.after) === JSON.stringify({...})` fails on the same
 * content. This compares with object keys sorted at every level; array order,
 * every key and every value still have to match exactly — nothing extra,
 * nothing missing.
 */
export function sameJson(actual: unknown, expected: unknown): boolean {
  return canonical(actual) === canonical(expected);
}

function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}
