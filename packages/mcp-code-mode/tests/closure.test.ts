/**
 * @module
 * The isolate's closure (H5.7 of the Code Mode security review, ADR-0490). The allowlist names the
 * objects it prunes by a path from the global, and a script reaches objects by a value too: the
 * prototype behind an iterator, a generator, a wrapped constructor. Guarding by path had missed such
 * an object in each of three passes. This test starts from every global that is left and from a
 * sample of each kind of value, follows prototypes, `constructor` and every own property's value,
 * getter and setter, and fails on any reached object that holds a member the language does not need
 * to be that object and that no path or token of the allowlist names. A native loop reachable by a
 * value has to be listed here, by token, with the members kept, or it fails.
 */
import { assert, assertEquals } from "@std/assert";
import { check, type Infer, list, number, object, text } from "@notorious/validation";
import { type BindingAnswer, DEFAULT_LIMITS, IsolateLoader } from "../module.ts";
import { ALLOWED_GLOBALS, ALLOWED_MEMBERS, OBJECT_TOKENS } from "../src/isolate/allowlist.ts";
import { closureScript } from "./closureWalker.ts";
import { childUnderTest } from "./childFixtures.ts";

const ANSWERING = (): Promise<BindingAnswer> => Promise.resolve({ ok: true, value: {} });

/**
 * What the walker answers: each object it reached, with its first path, its own member names beyond
 * what a function or a constructor needs, the ones of those that are native functions or accessors,
 * and the paths and tokens of the allowlist that find it. It is read through a schema.
 */
const WALK = object({
  objects: list(
    object({
      path: text({ max: 2_000 }),
      names: list(text({ max: 200 }), { max: 2_000 }),
      callable: list(text({ max: 200 }), { max: 2_000 }),
      listed: list(text({ max: 200 }), { max: 50 }),
    }),
    { max: 50_000 },
  ),
  steps: number({ min: 0, max: 1e9, whole: true }),
  left: number({ min: 0, max: 1e9, whole: true }),
});

type Walked = Infer<typeof WALK>;

/**
 * What a few objects keep that the allowlist does not list by name: the global object keeps the
 * allowed globals, and `console` is the prelude's own frozen pair.
 */
const KEPT_BY_NAME: Readonly<Record<string, readonly string[]>> = {
  "globalThis": ALLOWED_GLOBALS,
  "console": ["log", "error"],
};

/**
 * Runs the walker in a fresh isolate and answers what it reached.
 */
async function walk(): Promise<Walked> {
  const command = childUnderTest();
  const loader = new IsolateLoader({ spare: false, ...(command === undefined ? {} : { command }) });
  try {
    const result = await loader.run(
      closureScript(OBJECT_TOKENS, Object.keys(ALLOWED_MEMBERS).filter((key) => key[0] !== "%")),
      ANSWERING,
      {
        limits: { ...DEFAULT_LIMITS, wallMs: 60_000, cpuMs: 20_000 },
      },
    );
    assertEquals(result.error, undefined, JSON.stringify(result.error));
    const read = check(WALK, result.returned, "walk");
    assert(read.ok, "the walk's answer did not read");
    return read.value;
  } finally {
    await loader.close();
  }
}

Deno.test("closure: every object a script can reach holds only members the allowlist names", async () => {
  const reached = await walk();
  // The walk saw the whole closure: nothing was left in the queue.
  assertEquals(reached.left, 0, `the walk stopped after ${reached.steps} objects`);
  assert(reached.objects.length > 200, `only ${reached.objects.length} objects reached`);
  const unlisted: string[] = [];
  for (const object of reached.objects) {
    // An object the allowlist names, by path or by token: every member must be on its list.
    const keys = object.listed.filter((key) => ALLOWED_MEMBERS[key] !== undefined);
    const kept = KEPT_BY_NAME[object.path] ?? KEPT_BY_NAME[object.listed[0] ?? ""];
    if (keys.length > 0 || kept !== undefined) {
      const lists = keys.map((key) => ALLOWED_MEMBERS[key]);
      // A path that keeps everything has no list to check against.
      if (lists.some((list) => list === null)) continue;
      const allowed = [...(kept ?? []), ...lists.flatMap((list) => list ?? [])];
      for (const name of object.names) {
        if (!allowed.includes(name)) unlisted.push(`${object.path} has ${name}`);
      }
      continue;
    }
    // Any other object a script reaches by a value may hold no native function or accessor.
    for (const name of object.callable) unlisted.push(`${object.path} reaches ${name}`);
  }
  assertEquals(unlisted, []);
});

Deno.test("closure: the walk reaches the objects the review found by value", async () => {
  const reached = await walk();
  const listed = new Set(reached.objects.flatMap((object) => object.listed));
  for (const token of Object.keys(OBJECT_TOKENS)) {
    assert(listed.has(`%${token}%`), `the walk did not reach ${token}`);
  }
});

Deno.test("closure: the objects reached by value hold nothing a script can loop in", async () => {
  // The script reads the prototypes back from inside, one field for each thing the review found.
  const loader = new IsolateLoader({ spare: false });
  try {
    const result = await loader.run(
      `const ip = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
      const real = Object.getPrototypeOf(Set.prototype);
      const names = (o) => Object.getOwnPropertyNames(o).filter((n) => n !== "constructor").sort();
      return {
        iterator: names(ip), setProto: names(Set.prototype), mapProto: names(Map.prototype),
        dateProto: names(Date.prototype), realIsSame: real === Object.prototype,
        setConstructorIsWrapper: Set.prototype.constructor === Set,
        realSet: Object.getPrototypeOf(Set) === Function.prototype,
        mapStatics: Object.getOwnPropertyNames(Map).sort(),
      };`,
      ANSWERING,
      { limits: { ...DEFAULT_LIMITS, wallMs: 20_000 } },
    );
    assertEquals(result.error, undefined, JSON.stringify(result.error));
    const read = result.returned;
    assert(typeof read === "object" && read !== null);
    const field = (name: string): unknown => Reflect.get(read, name);
    assertEquals(field("iterator"), []);
    assertEquals(field("setProto"), ALLOWED_MEMBERS["Set.prototype"]?.slice().sort());
    assertEquals(field("mapProto"), ALLOWED_MEMBERS["Map.prototype"]?.slice().sort());
    assertEquals(field("realIsSame"), true);
    assertEquals(field("setConstructorIsWrapper"), true);
    assertEquals(field("realSet"), true, "the wrapper does not extend the real constructor");
    assertEquals(field("mapStatics"), ["length", "name", "prototype"]);
    const dateNames = field("dateProto");
    assert(Array.isArray(dateNames));
    assert(dateNames.every((name) => !/^toLocale|^[gs]etYear$/.test(String(name))));
  } finally {
    await loader.close();
  }
});

Deno.test("closure: what scripts are written with still works through the wrappers", async () => {
  // An ordinary agent script: subclassing, spreading, dates, flattening, own properties.
  const loader = new IsolateLoader({ spare: false });
  try {
    const result = await loader.run(
      `class Tags extends Set { add(v) { return super.add(String(v).toLowerCase()); } }
      const tags = new Tags(["A", "b", "a"]);
      const map = new Map([["k", 1]]);
      const g = (function* () { yield 1; yield 2; })();
      const gathered = [...g, ...[3, 4].values(), ...new Set([5]).values()];
      const when = new Date(0);
      return {
        size: tags.size, isSet: tags instanceof Set, map: map.get("k"), gathered,
        year: when.getUTCFullYear(), now: typeof new Date().getTime(), nowFunction: typeof Date.now(),
        parsed: Date.parse("2020-01-01T00:00:00Z"), iso: when.toISOString(),
        flat: [[1, [2]], 3].flat(Infinity), flatMap: [1, 2].flatMap((n) => [n, n * 2]),
        flatSparse: [1, , 2].flat(), has: Object.hasOwn({ a: 1 }, "a"),
        replacer: JSON.stringify({ a: 1, b: 2 }, ["a"]), spread: [..."ab"],
        destructured: (([a, b]) => a + b)(new Set([1, 2])), asyncOk: await Promise.resolve(1),
      };`,
      ANSWERING,
      { limits: { ...DEFAULT_LIMITS, wallMs: 20_000 } },
    );
    assertEquals(result.error, undefined, JSON.stringify(result.error));
    assertEquals(result.returned, {
      size: 2,
      isSet: true,
      map: 1,
      gathered: [1, 2, 3, 4, 5],
      year: 1970,
      now: "number",
      nowFunction: "number",
      parsed: 1577836800000,
      iso: "1970-01-01T00:00:00.000Z",
      flat: [1, 2, 3],
      flatMap: [1, 2, 2, 4],
      flatSparse: [1, 2],
      has: true,
      replacer: '{"a":1}',
      spread: ["a", "b"],
      destructured: 3,
      asyncOk: 1,
    });
  } finally {
    await loader.close();
  }
});

Deno.test("closure: the six wedge scripts of the third pass are refused at once, not at the kill", async () => {
  // The review's scripts, each of which held a host in a native call before the closure was closed.
  const scripts: Record<string, string> = {
    lengthValueOf:
      "let c = 0; const o = { length: { valueOf() { return c++ === 0 ? 1 : 4e9; } } }; Array.prototype.forEach.call(o, () => {}); return c;",
    flatNested: "[[Array(4e9)]].flat(Infinity); return 1;",
    flatMapResult: "[1].flatMap(() => Array(4e9)); return 1;",
    stringRaw: "return String.raw({ raw: { length: 4e9 } }).length;",
    jsonReplacer: "return JSON.stringify({ a: 1 }, Array(4e9));",
    iteratorDrop: "return Array(4e9).values().drop(4e9).next().done;",
    setUnion:
      "const keys = () => Array(4e9).values(); return new Set([1]).union({ size: 1, has: () => false, keys }).size;",
    realSetConstructor:
      "const Real = Object.getPrototypeOf(Set.prototype).constructor; new Real(Array(4e9)); return 1;",
  };
  const loader = new IsolateLoader({ spares: 1 });
  try {
    for (const [name, script] of Object.entries(scripts)) {
      const result = await loader.run(script, ANSWERING, {
        key: name,
        limits: { ...DEFAULT_LIMITS, cpuMs: 1_000, wallMs: 30_000 },
      });
      const code = result.error?.code ?? "ok";
      // Refused by a guard or a missing function, or stopped by the CPU limit in script code the
      // interrupt polls; never held until the wall time or a kill.
      assert(["ok", "codemode.script", "codemode.cpu-time"].includes(code), `${name}: ${code}`);
      assert(result.wallMs - result.startMs < 10_000, `${name} took ${result.wallMs} ms`);
    }
  } finally {
    await loader.close();
  }
});

Deno.test("closure: a regular expression built from a huge text is refused, and ordinary ones work", async () => {
  // L1 of the final pass: a four-million-way alternation compiled natively with no poll.
  const loader = new IsolateLoader({ spares: 1 });
  try {
    const refused = await loader.run(
      `try { new RegExp("(?:" + "a|".repeat(4e6) + "b)"); return "built"; } catch (error) { return error.name; }`,
      ANSWERING,
      { key: "regexp", limits: { ...DEFAULT_LIMITS, cpuMs: 1_000, wallMs: 30_000 } },
    );
    assertEquals(refused.returned, "RangeError", JSON.stringify(refused.error));
    assert(refused.wallMs - refused.startMs < 5_000);
    // The ordinary uses: a text, a regular expression, flags, a call without new, instanceof, split.
    const ordinary = await loader.run(
      `const copy = new RegExp(/x+/g);
      return [new RegExp("a+", "g").test("caab"), RegExp("b").test("abc"), copy.flags,
        "a1b22c".split(/[0-9]+/), new RegExp("a") instanceof RegExp, /q/.constructor === RegExp,
        "xxay".replace(new RegExp("x", "g"), "-")];`,
      ANSWERING,
      { key: "regexp" },
    );
    assertEquals(
      ordinary.returned,
      [true, true, "g", ["a", "b", "c"], true, true, "--ay"],
      JSON.stringify(ordinary.error),
    );
  } finally {
    await loader.close();
  }
});
