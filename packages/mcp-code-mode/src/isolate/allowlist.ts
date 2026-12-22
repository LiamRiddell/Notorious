/**
 * @module
 * The one list of what a Code Mode script can reach in its isolate (ADR-0479). Guarding the native
 * loops of QuickJS one method at a time cannot be finished, since the engine has hundreds of them and
 * the CPU interrupt polls none of them. So the isolate is built the other way round: the prelude
 * deletes every global and every member of the intrinsics that is not on this list, the guards of
 * `guards.ts` stand over the few allowed ones that walk a length or search a string, and
 * a test (`allowlist.test.ts`) reads the isolate back and fails when anything is there that this
 * list does not name. A method nobody listed is a method a script cannot call, whatever the engine
 * adds in a later version.
 *
 * Adding a name here is a security decision: it lets every agent's script call it. A name is added
 * with the reason a script needs it, and the generated corpus (`nativeCorpus.test.ts`), which calls
 * every allowed function on hostile receivers, must stay green.
 *
 * Symbol-keyed members (`Symbol.iterator` and the rest) are never deleted, since the language's own
 * syntax needs them.
 */

/**
 * The own properties of every object that are kept whatever the lists say: what a function or a
 * constructor needs to be one.
 */
export const ALWAYS_KEPT: readonly string[] = [
  "constructor",
  "prototype",
  "length",
  "name",
  "callee",
  "caller",
  "arguments",
];

/**
 * The globals a script may name. Everything else on the global object is deleted: typed arrays and
 * buffers (their natives walk what they hold), `Atomics`, `WeakRef`, `Intl`, `BigInt`, `Reflect`,
 * `Proxy`, `eval` and the engine's own extras.
 */
export const ALLOWED_GLOBALS: readonly string[] = [
  "Object",
  "Function",
  "Array",
  "String",
  "Number",
  "Boolean",
  "Symbol",
  "Math",
  "JSON",
  "Date",
  "RegExp",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "Promise",
  "Error",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
  "InternalError",
  "AggregateError",
  "parseInt",
  "parseFloat",
  "isNaN",
  "isFinite",
  "encodeURI",
  "encodeURIComponent",
  "decodeURI",
  "decodeURIComponent",
  "NaN",
  "Infinity",
  "undefined",
  "globalThis",
  "console",
  "notorious",
  "NotoriousError",
];

/**
 * What each intrinsic keeps, by its path from the global object. `null` keeps all of it: those
 * members do bounded work. Every other member is deleted.
 */
export const ALLOWED_MEMBERS: Readonly<Record<string, readonly string[] | null>> = {
  "Object": [
    "assign",
    "create",
    "defineProperty",
    "entries",
    "freeze",
    "fromEntries",
    "getOwnPropertyDescriptor",
    "getOwnPropertyNames",
    "getOwnPropertySymbols",
    "getPrototypeOf",
    "hasOwn",
    "is",
    "isExtensible",
    "isFrozen",
    "isSealed",
    "keys",
    "preventExtensions",
    "seal",
    "values",
  ],
  "Object.prototype": [
    "__proto__",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "toString",
    "valueOf",
  ],
  "Function.prototype": null,
  "Array": ["from", "isArray", "of"],
  "Array.prototype": [
    "at",
    "concat",
    "entries",
    "every",
    "fill",
    "filter",
    "find",
    "findIndex",
    "findLast",
    "findLastIndex",
    "flat",
    "flatMap",
    "forEach",
    "includes",
    "indexOf",
    "join",
    "keys",
    "lastIndexOf",
    "map",
    "pop",
    "push",
    "reduce",
    "reduceRight",
    "reverse",
    "shift",
    "slice",
    "some",
    "sort",
    "splice",
    "toReversed",
    "toSorted",
    "toSpliced",
    "toString",
    "unshift",
    "values",
    "with",
  ],
  "String": ["fromCharCode", "fromCodePoint"],
  "String.prototype": [
    "at",
    "charAt",
    "charCodeAt",
    "codePointAt",
    "concat",
    "endsWith",
    "includes",
    "indexOf",
    "lastIndexOf",
    "localeCompare",
    "match",
    "matchAll",
    "normalize",
    "padEnd",
    "padStart",
    "repeat",
    "replace",
    "replaceAll",
    "search",
    "slice",
    "split",
    "startsWith",
    "substring",
    "toLowerCase",
    "toString",
    "toUpperCase",
    "trim",
    "trimEnd",
    "trimStart",
    "valueOf",
  ],
  "Number": [
    "EPSILON",
    "MAX_SAFE_INTEGER",
    "MAX_VALUE",
    "MIN_SAFE_INTEGER",
    "MIN_VALUE",
    "NEGATIVE_INFINITY",
    "NaN",
    "POSITIVE_INFINITY",
    "isFinite",
    "isInteger",
    "isNaN",
    "isSafeInteger",
    "parseFloat",
    "parseInt",
  ],
  "Number.prototype": ["toExponential", "toFixed", "toPrecision", "toString", "valueOf"],
  "Boolean.prototype": null,
  "Symbol": null,
  "Symbol.prototype": null,
  // The constructor keeps only what makes it one; the engine's static escape is left out.
  "RegExp": [],
  "Math": null,
  "JSON": ["parse", "stringify"],
  "Date": null,
  "Date.prototype": [
    "getDate",
    "getDay",
    "getFullYear",
    "getHours",
    "getMilliseconds",
    "getMinutes",
    "getMonth",
    "getSeconds",
    "getTime",
    "getTimezoneOffset",
    "getUTCDate",
    "getUTCDay",
    "getUTCFullYear",
    "getUTCHours",
    "getUTCMilliseconds",
    "getUTCMinutes",
    "getUTCMonth",
    "getUTCSeconds",
    "setDate",
    "setFullYear",
    "setHours",
    "setMilliseconds",
    "setMinutes",
    "setMonth",
    "setSeconds",
    "setTime",
    "setUTCDate",
    "setUTCFullYear",
    "setUTCHours",
    "setUTCMilliseconds",
    "setUTCMinutes",
    "setUTCMonth",
    "setUTCSeconds",
    "toDateString",
    "toISOString",
    "toJSON",
    "toString",
    "toTimeString",
    "toUTCString",
    "valueOf",
  ],
  "RegExp.prototype": [
    "dotAll",
    "exec",
    "flags",
    "global",
    "hasIndices",
    "ignoreCase",
    "multiline",
    "source",
    "sticky",
    "test",
    "toString",
    "unicode",
  ],
  "Map.prototype": [
    "clear",
    "delete",
    "entries",
    "forEach",
    "get",
    "has",
    "keys",
    "set",
    "size",
    "values",
  ],
  "Set.prototype": [
    "add",
    "clear",
    "delete",
    "entries",
    "forEach",
    "has",
    "keys",
    "size",
    "values",
  ],
  "WeakMap.prototype": ["delete", "get", "has", "set"],
  "WeakSet.prototype": ["add", "delete", "has"],
  "Promise": null,
  "Promise.prototype": null,
  "Error": null,
  "Error.prototype": null,
  // Objects a script reaches by a value and not by a name (H5.7 of the security review): the
  // prototype behind an iterator, a generator or an async function. Each key is a token of
  // OBJECT_TOKENS, found by the expression written there.
  "%Iterator%": [],
  "%IteratorPrototype%": [],
  "%ArrayIteratorPrototype%": ["next"],
  "%StringIteratorPrototype%": ["next"],
  "%MapIteratorPrototype%": ["next"],
  "%SetIteratorPrototype%": ["next"],
  "%RegExpStringIteratorPrototype%": ["next"],
  "%GeneratorFunctionPrototype%": [],
  "%GeneratorPrototype%": ["next", "return", "throw"],
  "%AsyncFunctionPrototype%": [],
  "%AsyncGeneratorFunctionPrototype%": [],
  "%AsyncGeneratorPrototype%": ["next", "return", "throw"],
  "%AsyncIteratorPrototype%": [],
};

/**
 * The objects the lists name by a token instead of a path from the global: a script reaches them by
 * a value (an iterator's prototype, a generator's), not by a name, and a list by path never sees
 * them. Each token is the source of an expression that finds the object. The prelude resolves the
 * tokens before it prunes anything, and the closure test (`closure.test.ts`) marks the same objects
 * as listed, so an object reached by a value that no path or token names fails the test.
 */
export const OBJECT_TOKENS: Readonly<Record<string, string>> = {
  Iterator: "Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())).constructor",
  IteratorPrototype: "Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))",
  ArrayIteratorPrototype: "Object.getPrototypeOf([][Symbol.iterator]())",
  StringIteratorPrototype: 'Object.getPrototypeOf(""[Symbol.iterator]())',
  MapIteratorPrototype: "Object.getPrototypeOf(new Map().entries())",
  SetIteratorPrototype: "Object.getPrototypeOf(new Set().values())",
  RegExpStringIteratorPrototype: 'Object.getPrototypeOf("a".matchAll(/a/g))',
  GeneratorFunctionPrototype: "Object.getPrototypeOf(function* () {})",
  GeneratorPrototype: "Object.getPrototypeOf(function* () {}).prototype",
  AsyncFunctionPrototype: "Object.getPrototypeOf(async function () {})",
  AsyncGeneratorFunctionPrototype: "Object.getPrototypeOf(async function* () {})",
  AsyncGeneratorPrototype: "Object.getPrototypeOf(async function* () {}).prototype",
  AsyncIteratorPrototype:
    "Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype)",
};

/**
 * The prelude code that applies the lists: members first, while every path still resolves, then
 * the globals. It is spliced into the prelude's closure after the guards, and names no
 * `SEED` or `NOW` word and no backtick.
 */
export const ALLOWLIST_SOURCE = `
  const ALLOWED_GLOBALS = ${JSON.stringify(ALLOWED_GLOBALS)};
  const ALLOWED_MEMBERS = ${JSON.stringify(ALLOWED_MEMBERS)};
  const ALWAYS_KEPT = ${JSON.stringify(ALWAYS_KEPT)};
  const getNames = Object.getOwnPropertyNames;
  const prune = (object, keep) => {
    for (const key of getNames(object)) {
      if (keep === null || keep.indexOf(key) >= 0 || ALWAYS_KEPT.indexOf(key) >= 0) continue;
      try {
        delete object[key];
      } catch (error) {
        // A member that cannot be deleted stays; the test of the list names it.
      }
    }
  };
  const TOKENS = ${JSON.stringify(OBJECT_TOKENS)};
  const resolve = (path) => {
    if (path.charAt(0) === "%") {
      // An object reached by a value: found by its token's expression, before anything is pruned.
      try {
        return Function("return (" + TOKENS[path.slice(1, -1)] + ")")();
      } catch (error) {
        return undefined;
      }
    }
    let at = globalThis;
    for (const part of path.split(".")) at = at === undefined || at === null ? undefined : at[part];
    return at;
  };
  // Every target is found first, then pruned, so no path or token is resolved through a pruned one.
  const targets = Object.keys(ALLOWED_MEMBERS).map((path) => [path, resolve(path)]);
  for (const [path, target] of targets) {
    if (target !== undefined && target !== null) prune(target, ALLOWED_MEMBERS[path]);
  }
  prune(globalThis, ALLOWED_GLOBALS);
`;
