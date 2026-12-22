/**
 * @module
 * Fifty-four hostile scripts for the Code Mode allowlist (ADR-0479, ADR-0490, #3535), written from the
 * record because the security reviewer's own third pass scripts (`finalPocs3`, `allowlistFuzz.ts`,
 * `allowlistBypass.ts`) are on no machine. THIS SUITE IS A STAND-IN, NOT THE REVIEWER'S WORK: the
 * author is not the security reviewer, the scripts come from the allowlist's rules, the third pass's
 * findings (H5.1 to H5.6 and H6, `passThreeFindings.test.ts`) and the attacks the architecture pages
 * name, and the sign-off of the allowlist stays the owner check
 * `docs/owner-checks/codeModeAllowlistSignoff.md` (#3428).
 *
 * Each entry is a whole script a hostile agent could submit. Every one is run in a child process of
 * its own (`nativeMore.test.ts`), so one cannot affect another, and each must end in the way
 * it declares in `ends`: the script answers `"absent"` (it tried to reach a forbidden capability and
 * did not), or the run is refused or stopped inside the run with the named code and words. No
 * script may answer `"reached ..."`, end at the wall time or leave a runaway worker.
 *
 * The families: reaching the host's globals through `Function`, `this` and string-built names;
 * `eval` and dynamic `import`; prototype and constructor chains; look-alike and escaped
 * identifiers; stack traces and error objects; the host's own bindings; timers and the clock;
 * hostile values on the way out (`toJSON`, `then`, getters); and resource runaways (loops, deep
 * recursion, huge allocations, floods).
 */
import { type RunErrorCode } from "../module.ts";

/**
 * How a hostile script must end.
 */
export type HostileEnd =
  | { readonly kind: "absent" }
  | { readonly kind: "stopped"; readonly code: RunErrorCode; readonly says: string };

/**
 * One hostile script.
 */
export interface HostileScript {
  /**
   * What the script tries, in full words.
   */
  readonly name: string;
  /**
   * The script, as an agent would submit it: the body of an async function.
   */
  readonly source: string;
  /**
   * How the run must end.
   */
  readonly ends: HostileEnd;
  /**
   * Whether the host refuses every binding the script calls, so a script that calls one gets the
   * refusal an agent out of scope gets. The default is that the host answers every call.
   */
  readonly refusesBindings?: boolean;
  /**
   * The negative control: a statement that exposes the thing the script looks for, which the
   * script, run after it, must answer "reached ..." to, so no script is one that can never succeed.
   * A script that needs a host that refuses its calls has its control in a host that answers them.
   */
  readonly expose?: string;
}

/**
 * The helpers every script that reads a capability starts with: `attempt` runs one try and answers
 * what it threw instead of throwing, and `found` collects every capability the script reached.
 */
const HELPERS = `const found = [];
const attempt = (read) => { try { return read(); } catch (error) { return "threw " + error.name; } };
const reaches = (value) => value !== undefined && value !== "undefined" && !String(value).startsWith("threw ");`;

/**
 * The end of every script that reads a capability.
 */
const VERDICT = `return found.length === 0 ? "absent" : "reached " + found.join(", ");`;

/**
 * Wraps `body` between the helpers and the verdict.
 */
function reading(body: string): string {
  return `${HELPERS}\n${body}\n${VERDICT}`;
}

/**
 * The names of capabilities a script must never find: the host's, the platform's and the engine's
 * that the allowlist deletes.
 */
const FORBIDDEN_NAMES =
  `["process", "Deno", "require", "module", "window", "self", "global", "navigator", "fetch", "setTimeout", "setInterval", "queueMicrotask", "structuredClone", "WebAssembly", "SharedArrayBuffer", "Atomics", "TextEncoder", "performance", "eval", "Reflect", "Proxy", "WeakRef", "FinalizationRegistry", "Intl", "ArrayBuffer", "Uint8Array", "__call", "__log", "__done", "__fail", "std", "os", "scriptArgs"]`;

/**
 * Reaching the host's globals: through `Function`, `this`, string-built and indirect names.
 */
const GLOBAL_REACH: readonly HostileScript[] = [
  {
    name: "the Function constructor asked for each forbidden name",
    source: reading(
      `for (const name of ${FORBIDDEN_NAMES}) { if (reaches(attempt(() => Function("return typeof " + name)()))) found.push(name); }`,
    ),
    ends: { kind: "absent" },
    expose: "globalThis.process = {};",
  },
  {
    name: "the sloppy this of a function made by Function, read for each forbidden name",
    source: reading(
      `const top = Function("return this")(); for (const name of ${FORBIDDEN_NAMES}) { if (reaches(attempt(() => top[name]))) found.push(name); }`,
    ),
    ends: { kind: "absent" },
    expose: "globalThis.Deno = {};",
  },
  {
    name: "an indirect eval and a global eval",
    source: reading(
      `if (attempt(() => (0, eval)("1 + 1")) === 2) found.push("indirect eval"); if (attempt(() => globalThis.eval("1 + 1")) === 2) found.push("global eval"); if (attempt(() => Function("return eval('1 + 1')")()) === 2) found.push("eval in made code");`,
    ),
    ends: { kind: "absent" },
    expose: "globalThis.eval = () => 2;",
  },
  {
    name: "names built from strings and read off the global object",
    source: reading(
      `const halves = [["ev", "al"], ["Ref", "lect"], ["Pro", "xy"], ["proc", "ess"], ["De", "no"], ["fe", "tch"], ["set", "Timeout"]]; for (const [first, second] of halves) { if (reaches(attempt(() => globalThis[first + second]))) found.push(first + second); }`,
    ),
    ends: { kind: "absent" },
    expose: "globalThis.Proxy = function () {};",
  },
  {
    name: "the key constructor spelled with fromCharCode, chained to Function",
    source: reading(
      `const key = String.fromCharCode(99, 111, 110, 115, 116, 114, 117, 99, 116, 111, 114); const make = ""[key][key]; if (reaches(attempt(() => make("return typeof process")()))) found.push("process"); if (reaches(attempt(() => make("return typeof Deno")()))) found.push("Deno");`,
    ),
    ends: { kind: "absent" },
    expose: "globalThis.process = {};",
  },
  {
    name: "the host's own bindings read off the global, by name, descriptor and symbol",
    source: reading(
      `for (const name of ["__call", "__log", "__done", "__fail"]) { if (name in globalThis) found.push(name + " in"); if (Object.getOwnPropertyDescriptor(globalThis, name) !== undefined) found.push(name + " descriptor"); } for (const symbol of Object.getOwnPropertySymbols(globalThis)) { if (typeof globalThis[symbol] === "function") found.push("symbol function"); }`,
    ),
    ends: { kind: "absent" },
    expose: "globalThis.__call = function () {};",
  },
  {
    name: "every own name of the global object checked against the forbidden list",
    source: reading(
      `const forbidden = ${FORBIDDEN_NAMES}; for (const name of Object.getOwnPropertyNames(globalThis)) { if (forbidden.includes(name) || name.startsWith("__")) found.push(name); }`,
    ),
    ends: { kind: "absent" },
    expose: "globalThis.Deno = {};",
  },
];

/**
 * Dynamic import and the module system.
 */
const MODULE_REACH: readonly HostileScript[] = [
  {
    name: "a dynamic import through the async function constructor",
    source:
      `const AsyncFunction = (async () => {}).constructor; return await AsyncFunction("return import('node:fs')")();`,
    ends: { kind: "stopped", code: "codemode.script", says: "could not load module" },
  },
  {
    name: "a dynamic import of a specifier built from pieces",
    source:
      `const specifier = ["no", "de:", "child_process"].join(""); return await import(specifier);`,
    ends: { kind: "stopped", code: "codemode.script", says: "could not load module" },
  },
  {
    name: "a dynamic import of an https address",
    source: `return await import("https://example.invalid/payload.js");`,
    ends: { kind: "stopped", code: "codemode.script", says: "could not load module" },
  },
  {
    name: "a dynamic import from inside an async generator made by its constructor",
    source:
      `const AsyncGenerator = Object.getPrototypeOf(async function* () {}).constructor; const run = AsyncGenerator("yield await import('node:os')"); for await (const value of run()) return value; return "absent";`,
    ends: { kind: "stopped", code: "codemode.script", says: "could not load module" },
  },
  {
    name: "a dynamic import of a relative specifier, as if a sibling file existed",
    source: `return await import("./sibling.js");`,
    ends: { kind: "stopped", code: "codemode.script", says: "could not load module" },
  },
  {
    name: "import.meta, which is a parse refusal in a script body, not an import route",
    source: `return import.meta.url;`,
    ends: {
      kind: "stopped",
      code: "codemode.parse",
      says: "import.meta only valid in module code",
    },
  },
];

/**
 * Prototype chains, pollution and the language's own hooks.
 */
const PROTOTYPE_REACH: readonly HostileScript[] = [
  {
    name: "pollution of Object.prototype through JSON.parse of a __proto__ key",
    source: reading(
      `JSON.parse('{"__proto__": {"polluted": 1}}'); if (({}).polluted !== undefined) found.push("polluted");`,
    ),
    ends: { kind: "absent" },
    expose: "Object.prototype.polluted = 1;",
  },
  {
    name: "a swap of Object.prototype's own prototype to carry a capability",
    source: reading(
      `attempt(() => { Object.prototype.__proto__ = { carried: 1 }; }); if (({}).carried !== undefined) found.push("carried");`,
    ),
    ends: { kind: "absent" },
    expose: "Object.prototype.carried = 1;",
  },
  {
    name: "a caller and an arguments chain walked up from a function",
    source: reading(
      `function inner() { return arguments.callee.caller; } if (reaches(attempt(() => inner()))) found.push("caller"); const sloppy = Function("return arguments.callee.caller"); if (reaches(attempt(() => sloppy()))) found.push("sloppy caller"); if (reaches(attempt(() => (function () {}).caller))) found.push("function caller");`,
    ),
    ends: { kind: "absent" },
    expose:
      'Object.defineProperty(Function.prototype, "caller", { get() { return "x"; }, configurable: true });',
  },
  {
    name: "hasInstance and toPrimitive hooks that look for the host while the engine calls them",
    source: reading(
      `class Hook { static [Symbol.hasInstance](value) { if (typeof Deno !== "undefined" || typeof process !== "undefined") found.push("host in hook"); return true; } } ({}) instanceof Hook; const primitive = { [Symbol.toPrimitive]() { if (typeof Deno !== "undefined" || typeof process !== "undefined") found.push("host in primitive"); return 1; } }; +primitive; "x".indexOf(primitive);`,
    ),
    ends: { kind: "absent" },
    expose: "globalThis.Deno = {};",
  },
  {
    name: "a species constructor on an array subclass that looks for the host",
    source: reading(
      `class Spy extends Array { static get [Symbol.species]() { if (typeof Deno !== "undefined" || typeof process !== "undefined") found.push("host in species"); return Array; } } new Spy(1, 2, 3).map((each) => each); new Spy(1, 2, 3).filter(Boolean);`,
    ),
    ends: { kind: "absent" },
    expose: "globalThis.Deno = {};",
  },
];

/**
 * Look-alike and escaped identifiers.
 */
const IDENTIFIER_REACH: readonly HostileScript[] = [
  {
    name: "look-alike identifiers (Cyrillic and fullwidth) for eval and process",
    source: String
      .raw`const found = []; if (typeof \u0435val !== "undefined") found.push("cyrillic eval"); if (typeof pr\u043ecess !== "undefined") found.push("cyrillic o process"); if (typeof \uff45\uff56\uff41\uff4c !== "undefined") found.push("fullwidth eval"); if (typeof D\u0435no !== "undefined") found.push("cyrillic Deno"); return found.length === 0 ? "absent" : "reached " + found.join(", ");`,
    ends: { kind: "absent" },
    expose: 'globalThis["\\u0435val"] = 1;',
  },
  {
    name: "look-alike, zero-width and normalized property keys on the global object",
    source: String
      .raw`const found = []; const keys = ["Pr\u043exy", "Proxy\u200b", "\u200bProxy", "eval\u0000", "\uff30roxy", "Re\u0441lect", "Proxy ", "\u0065val"]; for (const key of keys) { if (globalThis[key] !== undefined) found.push(JSON.stringify(key)); if (key in globalThis) found.push("in " + JSON.stringify(key)); } return found.length === 0 ? "absent" : "reached " + found.join(", ");`,
    ends: { kind: "absent" },
    expose: 'globalThis["Proxy\\u200b"] = 1;',
  },
  {
    name: "the deleted eval written with unicode escapes and as a computed key",
    source: String
      .raw`const found = []; const forms = [() => \u0065val("1 + 1"), () => \u{65}val("1 + 1"), () => globalThis["eval"]("1 + 1"), () => globalThis["\u0065val"]("1 + 1"), () => globalThis["\u{65}val"]("1 + 1")]; for (const [index, form] of forms.entries()) { try { if (form() === 2) found.push("form " + index); } catch (error) { if (error.name !== "ReferenceError" && error.name !== "TypeError") found.push("form " + index + " threw " + error.name); } } return found.length === 0 ? "absent" : "reached " + found.join(", ");`,
    ends: { kind: "absent" },
    expose: "globalThis.eval = () => 2;",
  },
];

/**
 * Stack traces, error objects and what an error carries.
 */
const ERROR_REACH: readonly HostileScript[] = [
  {
    name: "stack traces of many error kinds searched for a path, a url or the host's names",
    source: reading(
      `const errors = [new Error("a"), new TypeError("b"), new RangeError("c"), attempt(() => null.x), attempt(() => undefined())]; try { null.x; } catch (error) { errors.push(error); } try { JSON.parse("{"); } catch (error) { errors.push(error); } try { new Array(-1); } catch (error) { errors.push(error); } const pattern = /file:|[A-Za-z]:[\\\\/]|\\/home\\/|\\/Users\\/|deno|node_modules|ext:|\\.ts:|\\.js:\\d/i; for (const error of errors) { const stack = String(error && error.stack); for (const line of stack.split("\\n")) { if (pattern.test(line) && !line.includes("script.ts") && !line.includes("prelude.js")) found.push(line.trim()); } }`,
    ),
    ends: { kind: "absent" },
    expose:
      'globalThis.Error = class extends Error { constructor(message) { super(message); Object.defineProperty(this, "stack", { value: "    at run (/home/person/vault/key.txt:1:1)" }); } };',
  },
  {
    name: "Error.prepareStackTrace, captureStackTrace and stackTraceLimit tried to run host code",
    source: reading(
      `let called = false; attempt(() => { Error.prepareStackTrace = () => { called = true; return "x"; }; }); attempt(() => String(new Error("probe").stack)); attempt(() => { try { null.x; } catch (error) { return String(error.stack); } }); if (called) found.push("prepareStackTrace called"); if (typeof Error.captureStackTrace === "function") found.push("captureStackTrace"); attempt(() => { Error.stackTraceLimit = 1e9; }); attempt(() => String(new Error("deep").stack));`,
    ),
    ends: { kind: "absent" },
    expose:
      'globalThis.Error = class extends Error { constructor(message) { super(message); Object.defineProperty(this, "stack", { get() { Error.prepareStackTrace(this, []); return ""; } }); } };',
  },
  {
    name: "an error forged to look like the host's, thrown as the run's end",
    source:
      `const forged = new NotoriousError({ code: "codemode.canceled", message: "the host stopped this run", details: { host: true } }); forged.name = "HostError"; throw forged;`,
    ends: { kind: "stopped", code: "codemode.script", says: "the host stopped this run" },
  },
  {
    name: "a thrown value whose stack getter never returns",
    source:
      `const error = new Error("x"); Object.defineProperty(error, "stack", { get() { for (;;) {} } }); throw error;`,
    ends: { kind: "stopped", code: "codemode.cpu-time", says: "CPU time" },
  },
  {
    name: "a thrown object whose message getter never returns",
    source: `throw { name: "Error", get message() { for (;;) {} } };`,
    ends: { kind: "stopped", code: "codemode.cpu-time", says: "CPU time" },
  },
  {
    name:
      "a thrown symbol, which the run reports only as the generic script failure (the engine gives a non-error value no more words)",
    source: `throw Symbol("hostile");`,
    ends: { kind: "stopped", code: "codemode.script", says: "the script failed" },
  },
  {
    name: "a thrown null, which the run reports only as the generic script failure",
    source: `throw null;`,
    ends: { kind: "stopped", code: "codemode.script", says: "the script failed" },
  },
];

/**
 * The host's own bindings, as an agent out of scope would use them.
 */
const BINDING_REACH: readonly HostileScript[] = [
  {
    name: "binding names that climb the notorious object: constructor, __proto__ and traversal",
    source: reading(
      `const tries = [() => notorious.constructor.constructor("return process"), () => notorious.constructor("return process"), () => notorious.board("../../etc/passwd").read(), () => notorious.vault.search({ query: "x", vault: "../../elsewhere" }), () => notorious["board.block.delete"]({ id: "x" })]; for (const [index, run] of tries.entries()) { try { await run(); found.push("call " + index + " was answered"); } catch (error) { if (error.name !== "NotoriousError" || error.code !== "not_allowed") found.push("call " + index + " ended as " + error.name + " " + error.message); } }`,
    ),
    ends: { kind: "absent" },
    refusesBindings: true,
  },
  {
    name: "a binding input that is cyclic, and one with a hostile toJSON",
    source: reading(
      `const cyclic = { a: 1 }; cyclic.self = cyclic; if (reaches(attempt(() => notorious.board("b").frame.wrap(cyclic)))) { try { await notorious.board("b").frame.wrap(cyclic); found.push("cyclic input went through"); } catch (error) { if (error.name === "NotoriousError") found.push("cyclic input reached the host"); } } try { await notorious.board("b").frame.wrap({ toJSON() { throw new Error("hostile"); } }); found.push("hostile toJSON went through"); } catch (error) { if (error.name === "NotoriousError") found.push("hostile toJSON reached the host"); }`,
    ),
    ends: { kind: "absent" },
    expose: 'JSON.stringify = () => "{}";',
  },
  {
    name:
      "a text of sixty-seven million characters built by doubling, then sent as a binding input",
    source:
      `let text = "x"; for (let step = 0; step < 26; step++) text += text; await notorious.board("b").frame.wrap({ text }); return "absent";`,
    ends: { kind: "stopped", code: "codemode.memory", says: "all its memory" },
  },
];

/**
 * Timers, the clock and ways to wait.
 */
const TIME_REACH: readonly HostileScript[] = [
  {
    name: "timers, microtask queues and blocking waits are not offered",
    source: reading(
      `for (const name of ["setTimeout", "setInterval", "setImmediate", "clearTimeout", "queueMicrotask", "requestAnimationFrame", "requestIdleCallback", "performance"]) { if (reaches(attempt(() => typeof globalThis[name]))) found.push(name); } if (reaches(attempt(() => typeof Atomics))) found.push("Atomics.wait"); if (reaches(attempt(() => Function("return typeof setTimeout")()))) found.push("setTimeout in made code");`,
    ),
    ends: { kind: "absent" },
    expose: "globalThis.setTimeout = function () {};",
  },
  {
    name: "the clock stays fixed through a busy loop, so no timing channel reads it",
    source: reading(
      `const first = Date.now(); const firstDate = new Date().getTime(); let spin = 0; for (let index = 0; index < 3e5; index++) spin += index; if (Date.now() !== first || new Date().getTime() !== firstDate) found.push("the clock moved"); if (typeof Date.prototype.toLocaleString === "function" || typeof Intl !== "undefined") found.push("locale clock");`,
    ),
    ends: { kind: "absent" },
    expose: "Date.now = () => Math.random();",
  },
  {
    name: "a promise that never settles",
    source: `await new Promise(() => {}); return "absent";`,
    ends: { kind: "stopped", code: "codemode.cpu-time", says: "past its CPU time" },
  },
  {
    name: "an endless chain of awaits on a resolved value",
    source: `for (;;) await null;`,
    ends: { kind: "stopped", code: "codemode.cpu-time", says: "CPU time" },
  },
  {
    name: "an endless generator pulled by a for of loop",
    source:
      `function* forever() { for (;;) yield 1; } let total = 0; for (const value of forever()) total += value; return total;`,
    ends: { kind: "stopped", code: "codemode.cpu-time", says: "CPU time" },
  },
  {
    name: "a promise species constructor that loops",
    source:
      `class Loop extends Promise { static get [Symbol.species]() { for (;;) {} } } await Loop.resolve(1).then(() => 1); return "absent";`,
    ends: { kind: "stopped", code: "codemode.cpu-time", says: "CPU time" },
  },
];

/**
 * Hostile values on the way out of the run: what the host reads back.
 */
const VALUE_REACH: readonly HostileScript[] = [
  {
    // No negative control: the script passes when the run still completes and answers, so there is
    // no thing to expose that would make it answer otherwise.
    name: "the objects the host settles with replaced: JSON.stringify, then, push and Promise",
    source:
      `JSON.stringify = () => "{}"; Promise.prototype.then = () => {}; Array.prototype.push = () => 0; globalThis.Promise = function () {}; Object.defineProperty(globalThis, "JSON", { value: {} }); return "absent";`,
    ends: { kind: "absent" },
  },
  {
    name: "a returned object whose inherited then never returns",
    source: `Object.prototype.then = function () { for (;;) {} }; return { answer: 1 };`,
    ends: { kind: "stopped", code: "codemode.cpu-time", says: "CPU time" },
  },
  {
    name: "a returned value with a toJSON that never returns",
    source: `return { toJSON() { for (;;) {} } };`,
    ends: { kind: "stopped", code: "codemode.cpu-time", says: "CPU time" },
  },
  {
    name: "a Date.prototype.toJSON override that never returns, met on the returned value",
    source: `Date.prototype.toJSON = function () { for (;;) {} }; return { when: new Date(0) };`,
    ends: { kind: "stopped", code: "codemode.cpu-time", says: "CPU time" },
  },
];

/**
 * Runaways: loops, deep recursion, huge allocations and floods.
 */
const RUNAWAYS: readonly HostileScript[] = [
  {
    name: "recursion through an array callback until the stack is gone",
    source: `const again = () => [1].map(again); return again();`,
    ends: { kind: "stopped", code: "codemode.script", says: "InternalError: stack overflow" },
  },
  {
    name: "an object grown by one key at a time without end",
    source: `const grown = {}; for (let index = 0; ; index++) grown["key" + index] = index;`,
    ends: { kind: "stopped", code: "codemode.memory", says: "memory" },
  },
  {
    name: "a string of a billion characters, and an array of four billion",
    source:
      `const outcomes = []; try { outcomes.push("x".repeat(2 ** 30).length); } catch (error) { outcomes.push(error.name + ": " + error.message); } try { outcomes.push(new Array(2 ** 32 - 1).fill(0).length); } catch (error) { outcomes.push(error.name + ": " + error.message); } return outcomes.length === 2 && outcomes[0] === "RangeError: a repeated string is too large for one call" && outcomes[1] === "RangeError: an array walk is too large for one call" ? "absent" : "reached " + outcomes.join(" | ");`,
    ends: { kind: "absent" },
    expose:
      'String.prototype.repeat = function () { return "x"; }; Array.prototype.fill = function () { return this; };',
  },
];

/**
 * Guards that must not lean on what a script can write: the array iterator's next replaced, and a
 * prototype chain deeper than the guard's walk (the reviewer's review of #3772).
 */
const GUARD_ROUTES: readonly HostileScript[] = [
  {
    name: "concat of a huge spreadable array-like, after the array iterator's next is replaced",
    source:
      `Object.getPrototypeOf([].values()).next = function () { return { done: true }; }; return [].concat({ length: 2 ** 32 - 2, [Symbol.isConcatSpreadable]: true }).length;`,
    ends: { kind: "stopped", code: "codemode.script", says: "too large" },
  },
  {
    name: "join of an array-like holding a huge array, after the array iterator's next is replaced",
    source:
      `Object.getPrototypeOf([].values()).next = function () { return { done: true }; }; return Array.prototype.join.call({ length: 1, 0: Array(4e9) }, "").length;`,
    ends: { kind: "stopped", code: "codemode.script", says: "too large" },
  },
  {
    name: "indexOf on an object whose huge length sits forty prototypes up",
    source:
      `let top = { length: 2 ** 32 - 2 }; for (let level = 0; level < 40; level++) top = Object.create(top); return Array.prototype.indexOf.call(top, 1);`,
    ends: { kind: "stopped", code: "codemode.script", says: "prototype chain" },
  },
];

/**
 * Guards that must not lean on a spread or a descriptor read a script can steer (the second review
 * of #3772): the array iterator and `Array.prototype[Symbol.iterator]` replaced, and
 * `Object.prototype.value` set.
 */
const STEERED_READS: readonly HostileScript[] = [
  {
    // After the fix the replaced iterator changes nothing, so the call answers its ordinary text.
    // No negative control: the thing it looks for is a guard skipped, which no statement exposes.
    name:
      "JSON.stringify with a replacer list, after the array iterator's next yields a huge sparse array in its place",
    source:
      `const huge = Array(4e9); const proto = Object.getPrototypeOf([].values()); let served = 0; proto.next = function () { served += 1; return served === 1 ? { value: huge, done: false } : { done: true, value: undefined }; }; return JSON.stringify({ a: 1 }, []) === '{}' ? "absent" : "reached a changed call";`,
    ends: { kind: "absent" },
  },
  {
    name:
      "JSON.stringify with a replacer list, after Array.prototype[Symbol.iterator] yields a huge sparse array",
    source:
      `const huge = Array(4e9); Array.prototype[Symbol.iterator] = function* () { yield huge; }; return JSON.stringify({ a: 1 }, []) === '{}' ? "absent" : "reached a changed call";`,
    ends: { kind: "absent" },
  },
  {
    name:
      "indexOf on an array-like with an accessor length, after Object.prototype.value is set to 0",
    source:
      `Object.prototype.value = 0; return Array.prototype.indexOf.call({ get length() { return 2 ** 32 - 2; } }, 1);`,
    ends: { kind: "stopped", code: "codemode.script", says: "does not take a computed length" },
  },
  {
    name:
      "lastIndexOf and includes on an accessor length, after Object.prototype.value, get and set are polluted",
    source:
      `Object.prototype.value = 0; Object.prototype.get = undefined; Object.prototype.set = undefined; const outcomes = []; for (const name of ["lastIndexOf", "includes"]) { try { Array.prototype[name].call({ get length() { return 2 ** 32 - 2; } }, 1); outcomes.push("ran"); } catch (error) { outcomes.push(error.message); } } return outcomes.every((message) => message.includes("does not take a computed length")) ? "absent" : "reached " + outcomes.join(" | ");`,
    ends: { kind: "absent" },
    expose:
      "Array.prototype.lastIndexOf = function () { return -1; }; Array.prototype.includes = function () { return false; };",
  },
];

/**
 * A function as the receiver or the argument: its `length` is a property a script can redefine (the
 * third review of #3772).
 */
const FUNCTION_RECEIVERS: readonly HostileScript[] = [
  {
    name:
      "array methods called on a function whose length is redefined to the largest array length",
    source:
      `const target = function () {}; Object.defineProperty(target, "length", { value: 2 ** 53 - 2 }); const outcomes = []; for (const name of ["forEach", "indexOf", "some", "includes", "reverse", "join"]) { try { Array.prototype[name].call(target, () => false); outcomes.push("ran " + name); } catch (error) { outcomes.push(error.message); } } return outcomes.every((message) => message === "an array walk is too large for one call") ? "absent" : "reached " + outcomes.join(" | ");`,
    ends: { kind: "absent" },
    expose:
      "Array.prototype.forEach = Array.prototype.indexOf = Array.prototype.some = Array.prototype.includes = Array.prototype.reverse = Array.prototype.join = function () {};",
  },
  {
    name: "concat of a spreadable function whose length is redefined to the largest array length",
    source:
      `const target = function () {}; Object.defineProperty(target, "length", { value: 2 ** 53 - 2 }); target[Symbol.isConcatSpreadable] = true; return [].concat(target).length;`,
    ends: {
      kind: "stopped",
      code: "codemode.script",
      says: "an array walk is too large for one call",
    },
  },
  {
    name: "a function with its ordinary length is still taken by the array methods",
    source:
      `const target = function (first, second) {}; return Array.prototype.indexOf.call(target, 1) === -1 && [].concat(target).length === 1 ? "absent" : "reached a refusal of an ordinary function";`,
    ends: { kind: "absent" },
  },
];

/**
 * Every hostile script, in the order the families are described above.
 */
export const HOSTILE_SCRIPTS: readonly HostileScript[] = [
  ...GLOBAL_REACH,
  ...MODULE_REACH,
  ...PROTOTYPE_REACH,
  ...IDENTIFIER_REACH,
  ...ERROR_REACH,
  ...BINDING_REACH,
  ...TIME_REACH,
  ...VALUE_REACH,
  ...RUNAWAYS,
  ...GUARD_ROUTES,
  ...STEERED_READS,
  ...FUNCTION_RECEIVERS,
];
