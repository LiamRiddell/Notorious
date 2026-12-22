/**
 * @module
 * The prelude: the JavaScript QuickJS evaluates before every script (ADR-0413). It takes the four
 * host functions the engine adds (`__call`, `__log`, `__done`, `__fail`) into its own closure and
 * deletes them from the global, so the script reaches the host only through what the prelude
 * builds:
 *
 * - `notorious`: `notorious.boards()` is `board.list`; `notorious.board(id).frame.wrap(input)` is
 *   the binding `board.frame.wrap` with `board` set to `id`; `notorious.vault.search(input)` is
 *   `vault.search`. Every binding's input and answer cross as JSON text.
 * - `board.query` and `board.layout.grid`, `.stack` and `.tree`, written over existing commands
 *   (`queryLayout.ts`, #1773).
 * - `console.log` and `console.error`, which hand one line of text to the host each.
 * - `NotoriousError`, which a refused binding throws, carrying the refusal's `code`.
 * - a seeded `Math.random` and a clock fixed at the run's start, so a run can be replayed.
 * - the allowlist (`allowlist.ts`): every global and every member of the intrinsics that the list
 *   does not name is deleted, and the guards (`guards.ts`) stand over the allowed ones that walk a
 *   length or search a string (ADR-0479).
 *
 * The prelude's own value is the function that starts the script: the engine evaluates the script
 * as an async function, not yet called, and hands it to that function. A script session keeps the
 * prelude and its global between runs (ADR-0413 decision 16), so its later runs call the same
 * starter again with their own seed and clock. It calls the script and
 * settles what it gives back through the `Promise.prototype.then`, `Reflect.apply` and
 * `JSON.stringify` it took before any script ran, so a script that replaces `Promise`, `then` or
 * `JSON` changes nothing the host relies on. The return value becomes JSON text, and a thrown value
 * its name, message and stack, inside QuickJS, in jobs the engine runs under the script's CPU
 * limit: a hostile `toJSON` or getter is the script's own time, never the host's (H1 of the Code
 * Mode security review). Nothing of this is on the global for the script to reach.
 */
import { ALLOWLIST_SOURCE } from "./allowlist.ts";
import { GUARD_SOURCE } from "./guards.ts";
import { QUERY_LAYOUT_SOURCE } from "./queryLayout.ts";

/**
 * The prelude's source. `SEED` and `NOW` are filled in with whole numbers, once for a run and for a
 * session's first.
 */
const PRELUDE_SOURCE = String.raw`"use strict";
(() => {
  const call = globalThis.__call;
  const log = globalThis.__log;
  const done = globalThis.__done;
  const fail = globalThis.__fail;
  delete globalThis.__call;
  delete globalThis.__log;
  delete globalThis.__done;
  delete globalThis.__fail;
  // What settling the script relies on, taken before any of the script runs.
  const then = Promise.prototype.then;
  const apply = Reflect.apply;
  const stringify = JSON.stringify;
  // The guards delete Proxy from the global, so the prelude keeps its own.
  const ProxyClass = Proxy;
  class NotoriousError extends Error {
    constructor(wire) {
      super(String(wire && wire.message));
      this.name = "NotoriousError";
      this.code = String(wire && wire.code);
      this.details = wire && wire.details;
    }
  }
  const invoke = (name, input) =>
    call(name, JSON.stringify(input === undefined ? {} : input)).then((text) => {
      const answer = JSON.parse(text);
      if (answer.ok) return answer.value;
      throw new NotoriousError(answer.error);
    });
${QUERY_LAYOUT_SOURCE}
  const api = (prefix, board) => new ProxyClass(function () {}, {
    get(_target, key) {
      if (typeof key !== "string" || key === "then") return undefined;
      // One board's query and layout helpers (#1773) are written over its commands.
      if (prefix === "board" && board !== undefined) {
        if (key === "query") return queryOf(board);
        if (key === "layout") return layoutOf(board);
      }
      return api(prefix + "." + key, board);
    },
    apply(_target, _self, args) {
      const input = args[0] === undefined ? {} : args[0];
      return invoke(prefix, board === undefined ? input : Object.assign({}, input, { board }));
    },
    set() { return false; },
    defineProperty() { return false; },
  });
  const show = (value) => {
    if (typeof value === "string") return value;
    try {
      const json = JSON.stringify(value, null, 1);
      return json === undefined ? String(value) : json;
    } catch (error) {
      return String(value);
    }
  };
  const line = (values) => log(values.map(show).join(" "));
  globalThis.console = Object.freeze({ log: (...values) => line(values), error: (...values) => line(values) });
  const roots = new Map();
  globalThis.notorious = new ProxyClass(Object.freeze({}), {
    get(_target, key) {
      if (typeof key !== "string" || key === "then") return undefined;
      if (key === "boards") return () => invoke("board.list", {});
      if (key === "board") return (id) => api("board", String(id));
      if (!roots.has(key)) roots.set(key, api(key, undefined));
      return roots.get(key);
    },
    set() { return false; },
    defineProperty() { return false; },
    deleteProperty() { return false; },
  });
  globalThis.NotoriousError = NotoriousError;
  let state = (SEED >>> 0) || 1;
  // The run's clock: a session's later runs set it again (the starter's second and third arguments).
  let clock = NOW;
  Math.random = () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
  // Date is a function of its own that builds the real date, with the real prototype, so no script
  // reaches the real constructor (H5.6); a date made with no argument is the run's start.
  const RealDate = Date;
  const constructDate = Reflect.construct;
  const FixedDate = { Date: function (...values) {
    if (new.target === undefined) throw new TypeError("Constructor Date requires 'new'");
    return constructDate(RealDate, values.length === 0 ? [clock] : values, new.target);
  } }.Date;
  Object.defineProperty(FixedDate, "prototype", { value: RealDate.prototype });
  Object.defineProperty(RealDate.prototype, "constructor", { value: FixedDate, writable: true, configurable: true });
  for (const name of ["parse", "UTC"]) {
    Object.defineProperty(FixedDate, name, { value: RealDate[name], writable: true, configurable: true });
  }
  Object.defineProperty(FixedDate, "now", { value: () => clock, writable: true, configurable: true });
  globalThis.Date = FixedDate;
${GUARD_SOURCE}
${ALLOWLIST_SOURCE}
  const settle = (value) => {
    if (value === undefined) return "";
    try {
      checkNested(value);
      const json = stringify(value);
      return json === undefined ? "\u0001the return value is not JSON" : json;
    } catch (error) {
      return "\u0001the return value is not JSON";
    }
  };
  // A field of a thrown value as text, its getter run here, under the script's CPU limit.
  const textOf = (value, key) => {
    try {
      const field = value === null || value === undefined ? undefined : value[key];
      return typeof field === "string" ? field : "";
    } catch (error) {
      return "";
    }
  };
  const failed = (error) => {
    const message = textOf(error, "message") ||
      (typeof error === "string" ? error : "the script failed");
    fail(textOf(error, "name") || "Error", message, textOf(error, "stack"));
  };
  // A session's later runs hand the starter their own seed and clock; a one-run isolate gives none.
  return (script, seed, now) => {
    if (typeof seed === "number" && typeof now === "number") {
      state = (seed >>> 0) || 1;
      clock = now;
    }
    apply(then, script(), [(value) => done(settle(value)), failed]);
  };
})()
`;

/**
 * The first character of what the prelude settles a return value as when it is not JSON: a control
 * character no JSON text starts with, and not NUL, which QuickJS's strings are cut at on the way
 * out.
 */
export const NOT_JSON_MARK = "\u0001";

/**
 * The prelude for one run, with its seed and its fixed clock.
 */
export function preludeFor(seed: number, now: number): string {
  const wholeSeed = Number.isSafeInteger(seed) ? seed : 1;
  const wholeNow = Number.isSafeInteger(now) ? now : 0;
  return PRELUDE_SOURCE.replace("SEED", String(wholeSeed)).replaceAll("NOW", String(wholeNow));
}

/**
 * The script as an async function, so its top-level `await` and `return` work, not yet called:
 * the prelude's starter calls it. The wrapper adds exactly one line before the script's first,
 * which `scriptLine` takes back off.
 */
export function wrapScript(code: string): string {
  return `(async () => {\n${code}\n})`;
}

/**
 * The file name QuickJS gives the wrapped script in its stack traces.
 */
export const SCRIPT_FILE = "script.ts";

/**
 * The script's own line for an error's stack, or undefined when the stack names none.
 */
export function scriptLine(stack: unknown): number | undefined {
  if (typeof stack !== "string") return undefined;
  const match = /script\.ts:(\d+)/.exec(stack);
  if (match === null) return undefined;
  const line = Number(match[1]) - 1;
  return line >= 1 ? line : undefined;
}
