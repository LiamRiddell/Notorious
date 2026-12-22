/**
 * @module
 * The helper API a schema step is written with (#1149, ADR-0303): a small view over the Loro
 * containers of a board, so a step says what it changes (`rename`, `setDefault`, `moveTo`,
 * `drop`, `convert`) and never touches a container directly.
 *
 * Every helper is idempotent by construction: it writes only when the document differs from
 * what it would write, so a step built from them applied to its own output writes nothing, and
 * two replicas that migrate one board write the same values under the same keys. Iteration is
 * sorted by id, so a step reads the document the same way on every replica. A document that is
 * not as the step expects (an id that is no id, an item that is not a map, a value of another
 * type) is left alone, never thrown at: only a step's own mistake fails it.
 *
 * ```mermaid
 * flowchart LR
 *   STEP["migrate(view)"] --> ITEMS["view.items('blocks')<br/>sorted, valid ids, before shape"]
 *   ITEMS --> HELP["rename / setDefault / moveTo / drop / convert<br/>write only what differs"]
 *   HELP --> VERIFY["view.verify()<br/>after shape of every item visited"]
 * ```
 */
import { FormatError } from "@notorious/validation/errors";
import { LoroList, LoroMap, LoroText } from "loro-crdt";
import { check, type Schema } from "@notorious/validation";
import { ITEM_ID } from "../limits.ts";

/**
 * Why a step could not be applied. The runner turns it into a `SchemaError` of problem
 * `migration_failed` and leaves the board as it was.
 */
export class StepError extends FormatError {
  constructor(message: string) {
    super({ code: "migration.step-failed", message });
    this.name = "StepError";
  }
}

/**
 * What a step may touch: the board's root maps, by name.
 */
export interface MigrationRoot {
  map(name: string): LoroMap;
  /**
   * The root maps as they stood just before the first migration that took the document past
   * schema `schema`, or null when none did or its history is no longer held.
   */
  before?(schema: number): MigrationRoot | null;
}

/**
 * A value a step may write: JSON, as a map entry holds it.
 */
export type PlainValue =
  | string
  | number
  | boolean
  | null
  | readonly PlainValue[]
  | { readonly [key: string]: PlainValue };

/**
 * The shape of an item before a step and after it. An item that does not match `before` is
 * left as it is and counted in `DocumentView.skipped`; one that does not match `after` once the step
 * has run fails the step.
 */
export interface ShapeRule {
  readonly before?: Schema<unknown>;
  readonly after?: Schema<unknown>;
}

/**
 * The longest key a step may name, and the deepest value it may write.
 */
const MAX_KEY = 256;
const MAX_DEPTH = 32;

/**
 * Names a step may not write a key under: they name what every object inherits.
 */
const INHERITED = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Refuses a key a step names that is not a plain key.
 */
function checkKey(key: unknown): asserts key is string {
  if (typeof key !== "string" || key.length === 0 || key.length > MAX_KEY || INHERITED.has(key)) {
    throw new StepError(`a step named a key that is not allowed: ${JSON.stringify(key)}`);
  }
}

/**
 * True for an object made by `{}` or `JSON.parse`, not an instance of a class (a `Date`, a `Map`).
 */
function isPlainObject(value: object | null): value is object {
  if (value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Refuses a value a step writes that JSON cannot hold, or that is nested too deep.
 */
function checkPlain(value: unknown, depth = 0): asserts value is PlainValue {
  if (depth > MAX_DEPTH) throw new StepError("a step wrote a value nested too deep");
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new StepError("a step wrote a number that is not finite");
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) checkPlain(item, depth + 1);
    return;
  }
  if (typeof value === "object" && isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      checkKey(key);
      checkPlain(Reflect.get(value, key), depth + 1);
    }
    return;
  }
  throw new StepError(`a step wrote a ${typeof value}, which a board cannot hold`);
}

/**
 * True when two plain values hold the same data.
 */
export function sameValue(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, at) => sameValue(item, right[at]));
  }
  if (
    typeof left === "object" && typeof right === "object" && left !== null && right !== null &&
    !Array.isArray(left) && !Array.isArray(right)
  ) {
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length &&
      keys.every((key) =>
        Object.hasOwn(right, key) && sameValue(Reflect.get(left, key), Reflect.get(right, key))
      );
  }
  return false;
}

/**
 * True when a map entry is a container (text, a list or a map) rather than a plain value.
 */
function isContainer(value: unknown): boolean {
  return value instanceof LoroText || value instanceof LoroList || value instanceof LoroMap;
}

/**
 * One item of a root map (a block, a connector) or the map of a root (`meta`): the keys of one
 * Loro map, read and changed through helpers that write only what differs.
 */
export class ItemView {
  readonly id: string;
  readonly #map: LoroMap;

  constructor(id: string, map: LoroMap) {
    this.id = id;
    this.#map = map;
  }

  /**
   * The value under `key` as plain data (text as its string), or undefined when there is none.
   */
  get(key: string): unknown {
    const value: unknown = this.#map.get(key);
    if (value instanceof LoroText) return value.toString();
    if (value instanceof LoroMap || value instanceof LoroList) return value.toJSON();
    return value;
  }

  /**
   * True when the item holds `key`.
   */
  has(key: string): boolean {
    return this.#map.get(key) !== undefined;
  }

  /**
   * The item's keys, sorted.
   */
  keys(): string[] {
    return this.#map.keys().sort();
  }

  /**
   * The item as plain data, for a shape to read.
   */
  json(): Record<string, unknown> {
    // The map reads itself in one call; a result that is not a plain object (a key named
    // `__proto__` can make it one) is read key by key instead, into an object that stays plain.
    const whole: unknown = this.#map.toJSON();
    if (typeof whole === "object" && whole !== null && isPlainObject(whole)) {
      return Object.fromEntries(Object.entries(whole));
    }
    const out: Record<string, unknown> = {};
    for (const key of this.keys()) {
      Object.defineProperty(out, key, {
        value: this.get(key),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }

  /**
   * Adds `key` with `value` when the item has none. Returns whether it wrote.
   */
  setDefault(key: string, value: PlainValue): boolean {
    checkKey(key);
    checkPlain(value);
    if (this.#map.get(key) !== undefined) return false;
    this.#map.set(key, value);
    return true;
  }

  /**
   * Renames `from` to `to`. When `to` already holds a value it wins and `from` is dropped, so a
   * second run, or a replica that renamed first, changes nothing. Text, lists and maps are not
   * renamed (a copy would lose their marks and history): change them in place with a
   * dedicated step. Returns whether anything changed.
   */
  rename(from: string, to: string): boolean {
    checkKey(from);
    checkKey(to);
    if (from === to) return false;
    const value: unknown = this.#map.get(from);
    if (value === undefined) return false;
    if (isContainer(value)) {
      throw new StepError(`${this.id}: ${from} holds a container, so it cannot be renamed`);
    }
    if (this.#map.get(to) === undefined) this.#map.set(to, value);
    this.#map.delete(from);
    return true;
  }

  /**
   * Moves `key` to `target` (another item, or a root map's own view) under `targetKey`, with
   * the same rules as `rename`: a value already at the target wins, and a container is refused.
   */
  moveTo(key: string, target: ItemView, targetKey: string = key): boolean {
    checkKey(key);
    checkKey(targetKey);
    const value: unknown = this.#map.get(key);
    if (value === undefined) return false;
    if (isContainer(value)) {
      throw new StepError(`${this.id}: ${key} holds a container, so it cannot be moved`);
    }
    if (target.#map.get(targetKey) === undefined) target.#map.set(targetKey, value);
    this.#map.delete(key);
    return true;
  }

  /**
   * Removes `key`. Returns whether it was there.
   */
  drop(key: string): boolean {
    checkKey(key);
    if (this.#map.get(key) === undefined) return false;
    this.#map.delete(key);
    return true;
  }

  /**
   * Replaces the plain value under `key` with `change(value)`. `change` answers undefined to
   * leave the value as it is, as it should for a value already in the new form; nothing is
   * written when the answer is the value it was given. Returns whether it wrote.
   */
  convert(key: string, change: (value: unknown) => unknown): boolean {
    checkKey(key);
    const current: unknown = this.#map.get(key);
    if (current === undefined) return false;
    if (isContainer(current)) {
      throw new StepError(`${this.id}: ${key} holds a container, so it cannot be converted`);
    }
    const next = change(current);
    if (next === undefined || sameValue(next, current)) return false;
    checkPlain(next);
    this.#map.set(key, next);
    return true;
  }
}

/**
 * The document a step sees: the items of its root maps, sorted by id, and the `meta` map.
 */
export class DocumentView {
  /**
   * How many items a step left alone because they did not match its `before` shape.
   */
  skipped = 0;
  readonly #root: MigrationRoot;
  readonly #shapes: Readonly<Record<string, ShapeRule>>;
  readonly #visited: Array<{ readonly root: string; readonly item: ItemView }> = [];

  constructor(root: MigrationRoot, shapes: Readonly<Record<string, ShapeRule>> = {}) {
    this.#root = root;
    this.#shapes = shapes;
  }

  /**
   * The board's `meta` map.
   */
  get meta(): ItemView {
    return new ItemView("meta", this.#root.map("meta"));
  }

  /**
   * The document as it stood just before the first migration that took it past `schema`, to read
   * what that migration took off an item (ADR-0454, parity_23). Null when no migration did, or
   * the history before it is no longer held. What it gives is a copy: nothing written to it is
   * kept.
   */
  before(schema: number): DocumentView | null {
    const earlier = this.#root.before?.(schema) ?? null;
    return earlier === null ? null : new DocumentView(earlier);
  }

  /**
   * A root map as one item, for a root whose entries are plain values (`tags`, `layers`).
   */
  rootMap(name: string): ItemView {
    checkKey(name);
    return new ItemView(name, this.#root.map(name));
  }

  /**
   * The items of the root map `name`, sorted by id. An id that is no id, an entry that is not a
   * map and an item that does not match the step's `before` shape are left out.
   */
  items(name: string): ItemView[] {
    checkKey(name);
    const map = this.#root.map(name);
    const rule = Object.hasOwn(this.#shapes, name) ? this.#shapes[name] : undefined;
    const out: ItemView[] = [];
    for (const id of map.keys().sort()) {
      const value: unknown = map.get(id);
      if (!ITEM_ID.test(id) || !(value instanceof LoroMap)) continue;
      const item = new ItemView(id, value);
      if (rule?.before !== undefined && !check(rule.before, item.json(), id).ok) {
        this.skipped += 1;
        continue;
      }
      this.#visited.push({ root: name, item });
      out.push(item);
    }
    return out;
  }

  /**
   * Checks every item visited against its `after` shape. Throws a `StepError` naming the first
   * item that does not match, so the runner leaves the board unchanged.
   */
  verify(): void {
    for (const { root, item } of this.#visited) {
      const after = Object.hasOwn(this.#shapes, root) ? this.#shapes[root]?.after : undefined;
      if (after === undefined) continue;
      const result = check(after, item.json(), `${root}.${item.id}`);
      if (!result.ok) {
        const { path, message } = result.problem;
        throw new StepError(`after the step, ${path} ${message}`);
      }
    }
  }
}
