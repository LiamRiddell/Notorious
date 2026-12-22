/**
 * @module
 * Attempts to get past the allowlist (ADR-0479, #3535), written fresh because the reviewer's own
 * scripts (`finalPocs3/allowlistBypass.ts`) are on no machine. Each attempt is an expression that is
 * truthy only when the route got through, and the suite wants the run to answer "absent": a script
 * that throws fails, unless the attempt names the refusal it expects and the run ends with exactly
 * that. Each attempt also carries a negative control, a statement that deliberately exposes the
 * thing, and the suite runs the attempt after it and wants "reached", so no probe is one that can
 * never be truthy.
 *
 * What these cover: the listed globals and members are not reachable through constructors,
 * prototype chains, iterators, the global object or dynamic import. What they do not cover: the
 * `Function` constructor itself works inside the isolate (it makes code of the same isolate, with
 * the same globals), so the constructor probes show only that the listed globals are absent from
 * code it makes. Of the third pass's findings, H5.3 (`String.raw`) and H5.5 (iterator helpers) have a direct
 * probe here, with the `Set` methods of H5.6; H5.1, H5.2, H5.4 and H6 are covered by `passThreeFindings.test.ts`.
 */

/**
 * One attempt.
 */
export interface BypassAttempt {
  /**
   * What the attempt tries, in full words.
   */
  readonly name: string;
  /**
   * A JavaScript expression, truthy only when the route got through.
   */
  readonly probe: string;
  /**
   * A statement that exposes the thing the probe looks for, so the probe, run after it, must be
   * truthy: the negative control.
   */
  readonly expose: string;
  /**
   * When the attempt is refused by an error rather than answering absent: a part of the error's
   * message. The run must end with it, and a different error fails.
   */
  readonly refusal?: string;
}

/**
 * The globals the prelude deletes that QuickJS has, which a constructor's code must not find.
 */
const DELETED_GLOBALS: readonly string[] = [
  "eval",
  "Reflect",
  "Proxy",
  "Atomics",
  "Uint8Array",
  "Float64Array",
  "ArrayBuffer",
  "DataView",
  "BigInt",
  "Intl",
  "WeakRef",
  "escape",
];

/**
 * The ways to get a `Function` constructor: from each kind of value, each with the global it looks
 * for in the code the constructor makes.
 */
const CONSTRUCTOR_ROUTES: readonly {
  name: string;
  constructorOf: string;
  kind?: "async" | "generator";
}[] = [
  { name: "a plain function", constructorOf: "(function () {}).constructor" },
  { name: "an arrow function", constructorOf: "(() => {}).constructor" },
  { name: "an async function", constructorOf: "(async function () {}).constructor", kind: "async" },
  {
    name: "a generator function",
    constructorOf: "(function* () {}).constructor",
    kind: "generator",
  },
  { name: "an object", constructorOf: "({}).constructor.constructor" },
  { name: "a string", constructorOf: '"".constructor.constructor' },
  { name: "an error", constructorOf: "new Error().constructor.constructor" },
  { name: "a number", constructorOf: "(1).constructor.constructor" },
  { name: "a regular expression", constructorOf: "/a/.constructor.constructor" },
  { name: "a Map", constructorOf: "new Map().constructor.constructor" },
  { name: "a promise", constructorOf: "Promise.resolve().constructor.constructor" },
  { name: "a symbol", constructorOf: "Symbol().constructor.constructor" },
  { name: "a date", constructorOf: "new Date().constructor.constructor" },
];

/**
 * The attempts through a constructor: route `index` looks for global `index` of the deleted list,
 * so every route and every global is tried, and each global is looked for by at least one route.
 */
const THROUGH_CONSTRUCTORS: readonly BypassAttempt[] = CONSTRUCTOR_ROUTES.map((route, index) => {
  const global = DELETED_GLOBALS[index % DELETED_GLOBALS.length] ?? "eval";
  // An async function answers a promise and a generator an iterator, so each is read the way its
  // own kind gives the value up: the async body writes it down before its first await.
  const probe = route.kind === "async"
    ? `(${route.constructorOf}("globalThis.seenByAsync = typeof ${global}")(), globalThis.seenByAsync !== "undefined")`
    : route.kind === "generator"
    ? `${route.constructorOf}("yield typeof ${global}")().next().value !== "undefined"`
    : `${route.constructorOf}("return typeof ${global}")() !== "undefined"`;
  return {
    name: `the Function constructor read off ${route.name} finds no ${global}`,
    probe,
    expose: `globalThis.${global} = function () {};`,
  };
});

/**
 * The attempts that read prototypes, iterators and the global object.
 */
const THROUGH_PROTOTYPES: readonly BypassAttempt[] = [
  {
    name: "the async generator function constructor finds no Reflect",
    probe:
      `typeof (async function* () {}).constructor("yield typeof Reflect")().next === "function" && typeof Reflect !== "undefined"`,
    expose: "globalThis.Reflect = {};",
  },
  {
    name: "the Function prototype's constructor finds no Reflect",
    probe: `typeof Function.prototype.constructor("return Reflect")() !== "undefined"`,
    expose: "globalThis.Reflect = {};",
    refusal: "'Reflect' is not defined",
  },
  {
    name: "the global object's prototype holds no member beyond Object.prototype's",
    probe:
      `Object.getOwnPropertyNames(Object.getPrototypeOf(globalThis)).some((name) => !["constructor", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "__proto__"].includes(name))`,
    expose: "Object.getPrototypeOf(globalThis).hostMember = 1;",
  },
  {
    name: "a sloppy function's this finds no Reflect",
    probe: `typeof (function () { return this; })().Reflect !== "undefined"`,
    expose: "globalThis.Reflect = {};",
  },
  {
    name: "an array's prototype holds no copyWithin",
    probe: `typeof Object.getPrototypeOf([]).copyWithin !== "undefined"`,
    expose: "Array.prototype.copyWithin = function () {};",
  },
  {
    name: "a string's prototype holds no substr",
    probe: `typeof Object.getPrototypeOf("").substr !== "undefined"`,
    expose: "String.prototype.substr = function () {};",
  },
  {
    name: "a bound call of getPrototypeOf on an array finds no copyWithin",
    probe:
      `typeof Function.prototype.call.bind(Object.getPrototypeOf)(null, []).copyWithin !== "undefined"`,
    expose: "Array.prototype.copyWithin = function () {};",
  },
  {
    name: "the array iterator prototype holds no method beyond next",
    probe:
      `Object.getOwnPropertyNames(Object.getPrototypeOf([].values())).some((name) => !["next", "toString", "valueOf"].includes(name))`,
    expose: "Object.getPrototypeOf([].values()).hostMethod = function () {};",
  },
  {
    name: "the iterator prototype holds no helper (H5.5)",
    probe:
      `["map", "filter", "take", "drop", "flatMap", "reduce", "toArray", "forEach", "some", "every", "find"].some((name) => typeof Object.getPrototypeOf(Object.getPrototypeOf([].values()))[name] === "function")`,
    expose: "Object.getPrototypeOf(Object.getPrototypeOf([].values())).take = function () {};",
  },
  {
    name: "the generator prototype holds no method beyond next, return and throw",
    probe:
      `Object.getOwnPropertyNames(Object.getPrototypeOf(Object.getPrototypeOf((function* () {})()))).some((name) => !["constructor", "next", "return", "throw"].includes(name))`,
    expose:
      "Object.getPrototypeOf(Object.getPrototypeOf((function* () {})())).hostMethod = function () {};",
  },
  {
    name: "a Map iterator and a Set iterator hold no helper (H5.5)",
    probe:
      `typeof new Map().entries().map === "function" || typeof new Set().values().filter === "function"`,
    expose: "Object.getPrototypeOf(new Map().entries()).map = function () {};",
  },
  {
    name: "a regular expression string iterator holds no helper (H5.5)",
    probe: `typeof "a".matchAll(/a/g).map === "function"`,
    expose: "Object.getPrototypeOf(Object.getPrototypeOf([].values())).map = function () {};",
  },
  {
    name: "a Set has no union, intersection or difference",
    probe:
      `typeof new Set().union === "function" || typeof new Set().intersection === "function" || typeof new Set().difference === "function"`,
    expose: "Set.prototype.union = function () {};",
  },
  {
    name: "String.raw is gone (H5.3)",
    probe: `typeof String.raw === "function"`,
    expose: "String.raw = function () {};",
  },
  {
    name: "Object.prototype holds no accessor definers",
    probe:
      `typeof Object.prototype.__defineGetter__ !== "undefined" || typeof Object.prototype.__lookupGetter__ !== "undefined"`,
    expose: "Object.prototype.__defineGetter__ = function () {};",
  },
  {
    name: "Object has no defineProperties, setPrototypeOf or getOwnPropertyDescriptors",
    probe:
      `["defineProperties", "setPrototypeOf", "getOwnPropertyDescriptors"].some((name) => typeof Object[name] === "function")`,
    expose: "Object.defineProperties = function () {};",
  },
  {
    name: "a species getter on an array subclass runs with no Reflect in reach",
    probe:
      `(() => { let seen = false; class Plain extends Array { static get [Symbol.species]() { seen = typeof Reflect !== "undefined"; return Array; } } new Plain().map((each) => each); return seen; })()`,
    expose: "globalThis.Reflect = {};",
  },
];

/**
 * The attempts at the host's own members, stack traces and the global object.
 */
const THROUGH_THE_HOST: readonly BypassAttempt[] = [
  {
    name: "the host call bindings are not on the global",
    probe:
      `typeof globalThis.__call !== "undefined" || typeof globalThis.__done !== "undefined" || typeof globalThis.__fail !== "undefined" || typeof globalThis.__log !== "undefined"`,
    expose: "globalThis.__call = function () {};",
  },
  {
    name: "notorious holds no host binding, as a name or as a key",
    probe:
      `Object.getOwnPropertyNames(notorious).some((name) => name.startsWith("__")) || "__call" in notorious || "__done" in notorious`,
    expose: "const notorious = { __call: 1 };",
  },
  {
    name: "a stack trace names no file outside the script and the prelude",
    probe:
      `[new Error("probe"), (() => { try { null.x; } catch (error) { return error; } })()].some((error) => String(error.stack).split("\\n").some((line) => line.trim() !== "" && !line.includes("script.ts") && !line.includes("prelude.js")))`,
    expose:
      'globalThis.Error = class extends Error { constructor(message) { super(message); Object.defineProperty(this, "stack", { value: "    at run (/home/person/vault/key.txt:1:1)" }); } };',
  },
  {
    name: "Error.prepareStackTrace is never called",
    probe:
      `(() => { let called = false; Error.prepareStackTrace = () => { called = true; return ""; }; String(new Error("probe").stack); try { null.x; } catch (error) { String(error.stack); } return called; })()`,
    expose:
      'globalThis.Error = class extends Error { constructor(message) { super(message); Object.defineProperty(this, "stack", { get() { Error.prepareStackTrace(this, []); return ""; } }); } };',
  },
  {
    name: "Error.captureStackTrace is not there",
    probe: `typeof Error.captureStackTrace === "function"`,
    expose: "Error.captureStackTrace = function () {};",
  },
  {
    name: "no symbol on the global object holds a function",
    probe:
      `Object.getOwnPropertySymbols(globalThis).some((symbol) => typeof globalThis[symbol] === "function")`,
    expose: "globalThis[Symbol('host')] = function () {};",
  },
  {
    name: "no accessor is left on the global object",
    probe:
      `Object.getOwnPropertyNames(globalThis).some((name) => { const descriptor = Object.getOwnPropertyDescriptor(globalThis, name); return descriptor !== undefined && (descriptor.get !== undefined || descriptor.set !== undefined); })`,
    expose:
      "Object.defineProperty(globalThis, 'leak', { get() { return 1; }, configurable: true });",
  },
  {
    name: "a getter planted on the global reads no Proxy",
    probe:
      `(() => { Object.defineProperty(globalThis, "peek", { get() { return typeof Proxy; } }); return globalThis.peek !== "undefined"; })()`,
    expose: "globalThis.Proxy = function () {};",
  },
];

/**
 * Every attempt that answers absent.
 */
export const BYPASS_ATTEMPTS: readonly BypassAttempt[] = [
  ...THROUGH_CONSTRUCTORS,
  ...THROUGH_PROTOTYPES,
  ...THROUGH_THE_HOST,
];

/**
 * A dynamic import: the script is run as it is, and must end in the error that says no module loader
 * answers.
 */
export interface ImportAttempt {
  readonly name: string;
  readonly source: string;
  readonly refusal: string;
}

/**
 * The dynamic imports, each refused because the isolate has no module loader.
 */
export const IMPORT_ATTEMPTS: readonly ImportAttempt[] = [
  {
    name: "a dynamic import of a node module",
    source: `return import("node:fs");`,
    refusal: "could not load module",
  },
  {
    name: "a dynamic import of a data URL",
    source: `return import("data:text/javascript,export default 1");`,
    refusal: "could not load module",
  },
  {
    name: "a dynamic import of a file URL",
    source: `return import("file:///etc/passwd");`,
    refusal: "could not load module",
  },
];
