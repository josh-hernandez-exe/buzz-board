const SECRET_KEY = /token|secret|password|authorization|cookie/i;
const MAX_DEPTH = 8;

/**
 * A copy of `value` with the contents of secret-looking fields (names that
 * contain "token", "secret", "password", "authorization" or "cookie")
 * replaced, safe to hand to a logger. Only plain objects and arrays are
 * walked; other values (dates, errors, ...) are returned as they are.
 */
export function redactSecrets(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return "[truncated]";
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item, depth + 1));
  }
  if (value && typeof value === "object") {
    const prototype = Object.getPrototypeOf(value) as unknown;
    if (prototype !== Object.prototype && prototype !== null) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        SECRET_KEY.test(key) && entry != null
          ? "[redacted]"
          : redactSecrets(entry, depth + 1),
      ]),
    );
  }
  return value;
}
