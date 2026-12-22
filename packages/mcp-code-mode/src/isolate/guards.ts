/**
 * @module
 * The guards of the prelude against native work the CPU interrupt cannot stop (F1 of the final
 * pass of the Code Mode security review, G1 of its re-check, ADR-0479). QuickJS polls its interrupt
 * between instructions, so one call of a native method that walks a huge `length` or searches a huge
 * string runs to its end, and `Worker.terminate()` cannot end a worker busy in it. Each such method
 * is wrapped to refuse, with a `RangeError`, a call whose size is past what a script has any use
 * for, before the native code starts.
 *
 * The wrappers are written so a script cannot get round them:
 *
 * - Every value is coerced once, here, and the coerced value is what the native method is given, so
 *   a `toString` that answers a short text the first time and a huge one the second measures one and
 *   searches the other of nothing.
 * - A regular expression's source is read with the `source` getter taken before the script ran, never
 *   the property the script may have redefined.
 * - Every intrinsic a guard uses is taken into its closure before the script runs, and a guard uses
 *   no spread, destructuring, `Array.from` or `for of` at call time (each walks the array iterator,
 *   which a script can replace), and reads a descriptor only through its own properties
 *   (`hasOwn`), never `in`, which `Object.prototype` can answer.
 * - An array-like whose `length` is an accessor is refused, since the length could change between
 *   the guard's read and the method's. `Proxy` is deleted from the global (the prelude took it first),
 *   so no object answers `length` or `Array.isArray` as the script pleases.
 *
 * The text is spliced into the prelude's closure, which defines `apply`; it holds no `SEED` or `NOW`
 * word, which the prelude replaces, and no backtick.
 */

/**
 * The guards' source, spliced into the prelude.
 */
export const GUARD_SOURCE = String.raw`
  // What the guards use, taken before any script runs.
  const StringClass = String;
  const NumberClass = Number;
  const RangeErrorClass = RangeError;
  const TypeErrorClass = TypeError;
  const getDescriptor = Object.getOwnPropertyDescriptor;
  const getPrototype = Object.getPrototypeOf;
  const defineProperty = Object.defineProperty;
  const isArray = Array.isArray;
  const hasOwn = Object.hasOwn;
  const isView = ArrayBuffer.isView;
  const sourceGetter = getDescriptor(RegExp.prototype, "source").get;
  const MAX_SEARCH_WORK = 1e8;
  const MAX_BUILT_LENGTH = 16777216;
  const MAX_WALKED_LENGTH = 16777216;
  const MAX_REGEX_SOURCE = 32;
  const refuse = (what) => { throw new RangeErrorClass(what + " is too large for one call"); };
  const define = (target, name, value) =>
    defineProperty(target, name, { value, writable: true, configurable: true });
  const isRegExp = (value) => {
    if (typeof value !== "object" || value === null) return false;
    try {
      apply(sourceGetter, value, []);
      return true;
    } catch (error) {
      return false;
    }
  };
  // Whether key of value is a data property holding a function, found along its prototypes.
  const dataFunction = (value, key) => {
    for (let at = value, depth = 0; at !== null && depth < 32; depth += 1, at = getPrototype(at)) {
      const found = getDescriptor(at, key);
      if (found !== undefined) return hasOwn(found, "value") && typeof found.value === "function";
    }
    return false;
  };

  // Searching a string for a string takes the haystack's length times the needle's.
  const SEARCHES = [
    ["indexOf", 0], ["lastIndexOf", 0], ["includes", 0],
    ["split", Symbol.split], ["replace", Symbol.replace], ["replaceAll", Symbol.replace],
    ["match", Symbol.match], ["matchAll", Symbol.matchAll], ["search", Symbol.search],
  ];
  for (const [name, symbol] of SEARCHES) {
    const real = String.prototype[name];
    if (typeof real !== "function") continue;
    define(String.prototype, name, { [name](...args) {
      // The arguments stay in the one array the engine made, never spread into a new one: a spread
      // walks the array iterator, whose next a script can replace.
      if (this === undefined || this === null) return apply(real, this, args);
      const needle = args[0];
      const haystack = StringClass(this);
      let passed = needle;
      if (typeof needle === "string") {
        passed = needle;
      } else if (symbol !== 0 && typeof needle === "object" && needle !== null && dataFunction(needle, symbol)) {
        // A matcher object: a regular expression, or the script's own code, which is polled.
        return apply(real, haystack, args);
      } else if (name === "includes" && isRegExp(needle)) {
        // The method itself refuses a regular expression, before any search.
        return apply(real, haystack, args);
      } else {
        passed = StringClass(needle);
      }
      if (haystack.length * passed.length > MAX_SEARCH_WORK) refuse("a string search");
      if (args.length > 0) args[0] = passed;
      return apply(real, haystack, args);
    } }[name]);
  }

  // A regular expression with a long literal source is matched in a loop that does not poll either.
  for (const name of ["exec", "test"]) {
    const real = RegExp.prototype[name];
    define(RegExp.prototype, name, { [name](input) {
      const size = isRegExp(this) ? apply(sourceGetter, this, []).length : 0;
      const text = StringClass(input);
      if (size > MAX_REGEX_SOURCE && size * text.length > MAX_SEARCH_WORK) refuse("a pattern search");
      return apply(real, this, [text]);
    } }[name]);
  }

  // Repeating and padding build a string as long as they are asked.
  const realRepeat = String.prototype.repeat;
  define(String.prototype, "repeat", { repeat(count) {
    if (this === undefined || this === null) return apply(realRepeat, this, [count]);
    const haystack = StringClass(this);
    const times = NumberClass(count);
    if (haystack.length * times > MAX_BUILT_LENGTH) refuse("a repeated string");
    return apply(realRepeat, haystack, [times]);
  } }.repeat);
  for (const name of ["padStart", "padEnd"]) {
    const real = String.prototype[name];
    define(String.prototype, name, { [name](length, fill) {
      if (this === undefined || this === null) return apply(real, this, [length, fill]);
      const wanted = NumberClass(length);
      if (wanted > MAX_BUILT_LENGTH) refuse("a padded string");
      return apply(real, StringClass(this), [wanted, fill]);
    } }[name]);
  }

  // The length an array method would walk: an array's own, a string's, or an array-like's data
  // property. A typed array is held to the memory it was made from; a computed length is refused.
  const walkedLength = (value) => {
    if (typeof value === "string") return value.length;
    // A function is walked like any object: its length is a property a script can redefine.
    if ((typeof value !== "object" && typeof value !== "function") || value === null) return 0;
    if (isArray(value)) return value.length;
    if (isView(value)) return 0;
    let depth = 0;
    for (let at = value; at !== null; at = getPrototype(at)) {
      // A chain this deep is refused, never taken as having no length: a native method would find
      // the length further up and walk it unpolled.
      if (depth >= 32) throw new TypeErrorClass("an array method does not take a prototype chain this deep");
      depth += 1;
      const found = getDescriptor(at, "length");
      if (found !== undefined) {
        // An accessor, or a value that is not a plain number (an object whose valueOf answers
        // differently each time it is read), is refused: a native method would read it again.
        if (!hasOwn(found, "value") || typeof found.value !== "number") {
          throw new TypeErrorClass("an array method does not take a computed length");
        }
        const length = found.value;
        return length === length ? length : 0;
      }
    }
    return 0;
  };
  const checkWalk = (value) => {
    if (walkedLength(value) > MAX_WALKED_LENGTH) refuse("an array walk");
  };
  // A value one level down: an array or an object holding a huge array, which JSON.stringify, join,
  // flat and the like walk natively without going through a guarded method. Looks at the first
  // thousand children; a deeper nest is the residue a process boundary closes (ADR-0479 addendum).
  const ownNames = Object.getOwnPropertyNames;
  const checkNested = (value) => {
    if ((typeof value !== "object" && typeof value !== "function") || value === null) return;
    checkWalk(value);
    if (isArray(value)) {
      const count = value.length < 1000 ? value.length : 1000;
      for (let at = 0; at < count; at += 1) {
        const item = value[at];
        if (typeof item === "object" && item !== null) checkWalk(item);
      }
      return;
    }
    let seen = 0;
    // Indexed loops throughout: a for of walks the array iterator, whose next a script can replace.
    const keys = ownNames(value);
    const keyCount = keys.length < 1000 ? keys.length : 1000;
    for (let index = 0; index < keyCount; index += 1) {
      seen += 1;
      const found = getDescriptor(value, keys[index]);
      const item = found !== undefined && hasOwn(found, "value") ? found.value : undefined;
      if (typeof item === "object" && item !== null) checkWalk(item);
    }
  };
  // A lookup table, not an array search: indexOf is itself wrapped below.
  const NESTED_WALKERS = { join: true, toString: true, flat: true, flatMap: true, concat: true, toLocaleString: true };
  const WALKERS = [
    "forEach", "map", "filter", "some", "every", "reduce", "reduceRight", "find", "findIndex",
    "findLast", "findLastIndex", "indexOf", "lastIndexOf", "includes", "join", "toString",
    "reverse", "sort", "fill", "copyWithin", "flat", "flatMap", "slice", "splice", "concat",
    "shift", "unshift", "toReversed", "toSorted", "toSpliced", "with", "toLocaleString",
  ];
  for (const name of WALKERS) {
    const real = Array.prototype[name];
    if (typeof real !== "function") continue;
    define(Array.prototype, name, { [name](...args) {
      if (this !== undefined && this !== null) {
        if (NESTED_WALKERS[name] === true) checkNested(this);
        else checkWalk(this);
      }
      if (name === "concat") for (let at = 0; at < args.length; at += 1) checkNested(args[at]);
      return apply(real, this, args);
    } }[name]);
  }
  // flat and flatMap walk the arrays they flatten natively, nested as deep as the script likes and
  // through whatever a callback answers, so they are written here in JavaScript, where each step is
  // polled by the CPU limit (H5.2).
  const flattenInto = (out, source, depth) => {
    const count = source.length;
    for (let at = 0; at < count; at += 1) {
      if (!(at in source)) continue;
      const item = source[at];
      if (depth > 0 && isArray(item)) flattenInto(out, item, depth - 1);
      else out.push(item);
    }
  };
  define(Array.prototype, "flat", { flat(depth) {
    const levels = depth === undefined ? 1 : NumberClass(depth);
    const out = [];
    flattenInto(out, this, levels);
    return out;
  } }.flat);
  define(Array.prototype, "flatMap", { flatMap(callback, thisArg) {
    if (typeof callback !== "function") throw new TypeErrorClass("flatMap needs a function");
    const out = [];
    const count = this.length;
    for (let at = 0; at < count; at += 1) {
      if (!(at in this)) continue;
      const mapped = apply(callback, thisArg, [this[at], at, this]);
      if (isArray(mapped)) flattenInto(out, mapped, 0);
      else out.push(mapped);
    }
    return out;
  } }.flatMap);
  const realFrom = Array.from;
  define(Array, "from", { from(...args) {
    const items = args[0];
    if (items !== undefined && items !== null) checkWalk(items);
    return apply(realFrom, this, args);
  } }.from);

  // Collections built from a huge array loop over it natively. The wrapper is a function of its
  // own that builds the real collection, and takes the real prototype, so no script reaches the
  // real constructor or a prototype behind the wrapper (H5.6): the constructor property answers the wrapper.
  const construct = Reflect.construct;
  for (const name of ["Set", "Map", "WeakSet", "WeakMap"]) {
    const Real = globalThis[name];
    if (typeof Real !== "function") continue;
    const Wrapped = { [name]: function (items) {
      if (new.target === undefined) throw new TypeErrorClass("Constructor " + name + " requires 'new'");
      if (items !== undefined && items !== null) checkWalk(items);
      return construct(Real, [items], new.target);
    } }[name];
    defineProperty(Wrapped, "prototype", { value: Real.prototype });
    define(Real.prototype, "constructor", Wrapped);
    globalThis[name] = Wrapped;
  }
  // A regular expression built from a huge text is compiled in a loop that does not poll (L1 of the
  // final pass), so the constructor refuses a source past what a script has any use for. A literal
  // in the script is as long as the script, which is already at most 64 KB.
  const MAX_REGEX_SOURCE_LENGTH = 65536;
  const RealRegExp = RegExp;
  const WrappedRegExp = { RegExp: function (pattern, flags) {
    const text = isRegExp(pattern) ? apply(sourceGetter, pattern, []) : StringClass(pattern);
    if (text.length > MAX_REGEX_SOURCE_LENGTH) refuse("a regular expression");
    return construct(RealRegExp, [isRegExp(pattern) ? pattern : text, flags], new.target ?? WrappedRegExp);
  } }.RegExp;
  defineProperty(WrappedRegExp, "prototype", { value: RealRegExp.prototype });
  define(RealRegExp.prototype, "constructor", WrappedRegExp);
  globalThis.RegExp = WrappedRegExp;
  const realStringify = JSON.stringify;
  define(JSON, "stringify", { stringify(...args) {
    checkNested(args[0]);
    // A replacer list is walked natively, as a huge sparse one would be.
    if (args.length > 1 && typeof args[1] === "object" && args[1] !== null) checkWalk(args[1]);
    return apply(realStringify, JSON, args);
  } }.stringify);
  const realFromEntries = Object.fromEntries;
  define(Object, "fromEntries", { fromEntries(items) {
    if (items !== undefined && items !== null) checkWalk(items);
    return apply(realFromEntries, this, [items]);
  } }.fromEntries);
  // No object answers length, isArray or a descriptor as a script pleases.
  delete globalThis.Proxy;
`;
