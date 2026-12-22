/**
 * @module
 * Whether two values read from a board's history hold the same data, compared field by field
 * and in no particular key order, so `replay.compare` names a block whose style, rotation, lock,
 * stacking key or any other field changed between two points (#836), not only the fields it
 * once listed by name.
 *
 * ```mermaid
 * flowchart LR
 *   BEFORE["A block's fields<br/>at one point"] --> SAME{"sameFields"}
 *   AFTER["Its fields<br/>at the other"] --> SAME
 *   SAME -->|"every field the same"| KEPT["Not changed"]
 *   SAME -->|"any field differs,<br/>or past the depth"| CHANGED["Changed"]
 * ```
 */

/**
 * How many levels down two values are compared. A block's fields go three levels at most (a
 * style's fields, an image's sides, a stroke's points), so anything deeper is not a block's and
 * counts as different, which keeps a value that nests without end, or refers to itself, to a
 * bounded walk.
 */
export const MAX_FIELD_DEPTH = 8;

/**
 * Whether two values are the same data: the same primitive (0 and -0 alike, NaN like NaN), or
 * arrays with the same items in order, or plain objects whose own keys hold the same data in
 * any order. A key that holds `undefined` reads as one left out, as a frame sent over a port
 * drops it. Anything else (a Map, a date, a class instance, a function) is the same only as
 * itself, and a value deeper than MAX_FIELD_DEPTH counts as different, so a doubt always names
 * the block as changed rather than hiding a change.
 */
export function sameFields(one: unknown, other: unknown, depth = 0): boolean {
  if (one === other || (Number.isNaN(one) && Number.isNaN(other))) return true;
  if (depth >= MAX_FIELD_DEPTH || !isPlainData(one) || !isPlainData(other)) return false;
  if (Array.isArray(one) || Array.isArray(other)) {
    if (!Array.isArray(one) || !Array.isArray(other) || one.length !== other.length) return false;
    return one.every((item, index) => sameFields(item, other[index], depth + 1));
  }
  const keys = definedKeys(one);
  if (keys.length !== definedKeys(other).length) return false;
  // Own keys only: a key named `__proto__` or `constructor` is compared as data, never inherited.
  return keys.every((key) =>
    Object.hasOwn(other, key) &&
    sameFields(Reflect.get(one, key), Reflect.get(other, key), depth + 1)
  );
}

/**
 * Whether a value is an array, or an object made as a literal or with no prototype.
 */
function isPlainData(value: unknown): value is object {
  if (typeof value !== "object" || value === null) return false;
  if (Array.isArray(value)) return true;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * An object's own enumerable keys that hold something other than `undefined`.
 */
function definedKeys(value: object): string[] {
  return Object.keys(value).filter((key) => Reflect.get(value, key) !== undefined);
}
