/**
 * @module
 * The script that reads the isolate's closure back from inside (H5.7 of the security review,
 * ADR-0490): every object a script can reach, not only those the allowlist names by path. It starts
 * from every global that is left and from a sample of each kind of value (an array, a string, a
 * number, a function of each kind, a generator, an iterator of each collection, a promise, a
 * regular expression, an error, a date, a map, a set, `arguments`), and follows what a script can
 * follow: `Object.getPrototypeOf`, `constructor`, and the value, getter and setter of every own
 * property, symbol-keyed ones too. It never calls a getter.
 *
 * It answers, for each reached object, the first path it was found by and its own member names. The
 * test marks the objects the allowlist names (by path or by token) and fails on any other object
 * with a member the language does not need to be that object.
 */

/**
 * The walker, as the source of a script. `TOKENS` is given as an object of token names to the
 * source of an expression that finds the object, which the walker evaluates with `Function`, so the
 * same tokens the prelude resolves are the ones the test marks as listed.
 */
export function closureScript(
  tokens: Readonly<Record<string, string>>,
  paths: readonly string[],
): string {
  // The script is plain JavaScript run inside the isolate: it needs no import and no permission.
  return `
const TOKENS = ${JSON.stringify(tokens)};
const PATHS = ${JSON.stringify(paths)};
const nativeCode = Function.prototype.toString;
const isNative = (value) => {
  try { return typeof value === "function" && nativeCode.call(value).indexOf("[native code]") >= 0; }
  catch (error) { return false; }
};
const own = Object.getOwnPropertyNames;
const symbols = Object.getOwnPropertySymbols;
const descriptor = Object.getOwnPropertyDescriptor;
const proto = Object.getPrototypeOf;
const found = new Map();
const queue = [];
const see = (value, path) => {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) return;
  if (found.has(value)) return;
  found.set(value, path);
  queue.push(value);
};
const sample = {
  array: [1], string: "a", number: 1, boolean: true, symbol: Symbol("s"), undefinedValue: undefined,
  object: {}, bare: Object.create(null), fn: function () {}, arrow: () => 1, method: { m() {} }.m,
  klass: class A { #p = 1; static s = 1; m() {} }, asyncFn: async function () {},
  generatorFn: function* () {}, asyncGeneratorFn: async function* () {},
  generator: (function* () {})(), asyncGenerator: (async function* () {})(),
  arrayIterator: [].values(), stringIterator: ""[Symbol.iterator](), mapIterator: new Map().entries(),
  setIterator: new Set().values(), regexpIterator: "a".matchAll(/a/g), regexp: /a/g, date: new Date(0),
  error: new Error("e"), typeError: new TypeError("t"), promise: Promise.resolve(1),
  map: new Map(), set: new Set(), weakMap: new WeakMap(), weakSet: new WeakSet(),
  numberObject: new Number(1), stringObject: new String("a"), booleanObject: new Boolean(true),
  symbolObject: Object(Symbol("o")), args: (function () { return arguments; })(),
  bound: function () {}.bind(null), thenable: { then() {} },
};
see(globalThis, "globalThis");
for (const name of own(globalThis)) {
  if (name === "notorious") continue;
  const found1 = descriptor(globalThis, name);
  if (found1 !== undefined && "value" in found1) see(found1.value, name);
}
for (const [name, source] of Object.entries(TOKENS)) {
  try { see(Function("return (" + source + ")")(), "%" + name + "%"); } catch (error) {}
}
// The samples last, so an object is first found by the path or token that names it.
for (const [name, value] of Object.entries(sample)) see(value, "sample." + name);
const stepsLimit = 20000;
let steps = 0;
while (queue.length > 0 && steps < stepsLimit) {
  steps += 1;
  const at = queue.shift();
  const path = found.get(at);
  see(proto(at), path + ".[[Prototype]]");
  const keys = [...own(at), ...symbols(at)];
  for (const key of keys) {
    const entry = descriptor(at, key);
    if (entry === undefined) continue;
    const label = path + "." + String(key);
    if ("value" in entry) see(entry.value, label);
    else { see(entry.get, label + "<get>"); see(entry.set, label + "<set>"); }
  }
}
const KEPT = ["constructor", "prototype", "length", "name", "callee", "caller", "arguments"];
const resolveAll = (list, evaluate) => list.map(([name, source]) => {
  try { return [name, evaluate(source)]; } catch (error) { return [name, undefined]; }
});
const listed = [
  ...resolveAll(PATHS.map((path) => [path, path]), (path) => {
    let at = globalThis;
    for (const part of path.split(".")) at = at === undefined || at === null ? undefined : at[part];
    return at;
  }),
  ...resolveAll(Object.entries(TOKENS).map(([name, source]) => ["%" + name + "%", source]),
    (source) => Function("return (" + source + ")")()),
];
const report = [];
for (const [object, path] of found) {
  const names = own(object).filter((name) => KEPT.indexOf(name) < 0);
  // Members a script can call that are native code: functions and accessors of the engine.
  const callable = names.filter((name) => {
    const entry = descriptor(object, name);
    if (entry === undefined) return false;
    return "value" in entry ? isNative(entry.value) : isNative(entry.get) || isNative(entry.set);
  });
  report.push({
    path,
    names,
    callable,
    listed: listed.filter(([, target]) => target === object).map(([name]) => name),
  });
}
return { objects: report, steps, left: queue.length };
`;
}
