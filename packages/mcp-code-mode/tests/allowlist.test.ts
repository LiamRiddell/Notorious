/**
 * @module
 * The isolate holds exactly what the allowlist names (ADR-0479): the isolate is read back from
 * inside, every global and every member of every listed intrinsic, and anything the list does not
 * name fails the test, so an engine that grows a new native loop gives a script nothing to call. The
 * ordinary things a script is written with still work.
 */
import { assert, assertEquals } from "@std/assert";
import { type BindingAnswer, DEFAULT_LIMITS, IsolateLoader } from "../module.ts";
import { ALLOWED_GLOBALS, ALLOWED_MEMBERS, ALWAYS_KEPT } from "../src/isolate/allowlist.ts";

const ANSWERING = (): Promise<BindingAnswer> => Promise.resolve({ ok: true, value: { seq: null } });

/**
 * Runs `source` in a fresh isolate and answers its value.
 */
async function valueOf(source: string): Promise<unknown> {
  const loader = new IsolateLoader({ spare: false });
  try {
    const result = await loader.run(source, ANSWERING, {
      limits: { ...DEFAULT_LIMITS, wallMs: 20_000 },
    });
    assertEquals(result.error, undefined, JSON.stringify(result.error));
    return result.returned;
  } finally {
    await loader.close();
  }
}

/**
 * The own names of `object`, as a record from a path to its sorted names.
 */
const READ_BACK = `
const paths = ${JSON.stringify(Object.keys(ALLOWED_MEMBERS))};
const names = {};
for (const path of paths) {
  let at = globalThis;
  for (const part of path.split(".")) at = at === undefined || at === null ? undefined : at[part];
  if (at !== undefined && at !== null) names[path] = Object.getOwnPropertyNames(at).sort();
}
names["globalThis"] = Object.getOwnPropertyNames(globalThis).sort();
return names;`;

Deno.test("allowlist: the isolate holds no global and no member that the list does not name", async () => {
  const read = await valueOf(READ_BACK);
  assert(typeof read === "object" && read !== null);
  const names = new Map(Object.entries(read));
  const extra: string[] = [];
  for (const [path, present] of names) {
    if (!Array.isArray(present)) continue;
    const allowed = path === "globalThis" ? ALLOWED_GLOBALS : ALLOWED_MEMBERS[path];
    // A path that keeps everything has no list to check against.
    if (allowed === null || allowed === undefined) continue;
    for (const name of present) {
      if (!allowed.includes(name) && !ALWAYS_KEPT.includes(String(name))) {
        extra.push(`${path}.${name}`);
      }
    }
  }
  assertEquals(extra, []);
});

Deno.test("allowlist: what every native loop of the engine hangs on is gone", async () => {
  const gone = await valueOf(`return [
    typeof Reflect, typeof Proxy, typeof Uint8Array, typeof Float64Array, typeof ArrayBuffer,
    typeof DataView, typeof Atomics, typeof BigInt, typeof Intl, typeof eval, typeof WeakRef,
    typeof SharedArrayBuffer, typeof escape,
    typeof Array.prototype.copyWithin, typeof Array.prototype.toLocaleString,
    typeof String.prototype.substr, typeof String.prototype.anchor, typeof String.prototype.toLocaleUpperCase,
    typeof Object.setPrototypeOf, typeof Object.defineProperties, typeof RegExp.prototype.compile,
  ].join(",")`);
  assertEquals(gone, new Array(21).fill("undefined").join(","));
});

Deno.test("allowlist: the ordinary things a script is written with still work", async () => {
  // A script of the kinds of thing agents write: sorting, grouping, text, JSON, dates and promises.
  const value = await valueOf(`
    const rows = [{ id: "b", n: 2 }, { id: "a", n: 1 }, { id: "c", n: 3 }];
    const sorted = rows.slice().sort((l, r) => l.id < r.id ? -1 : 1).map((r) => r.id).join("");
    const total = rows.reduce((sum, r) => sum + r.n, 0);
    const words = "the quick brown fox".split(" ").map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
    const parsed = JSON.parse(JSON.stringify({ a: [1, 2, { b: 3 }] }));
    const seen = new Set([1, 2, 2, 3]);
    const byId = new Map(rows.map((r) => [r.id, r]));
    const found = /([0-9]+)-([0-9]+)/.exec("12-34");
    const grouped = Object.entries(Object.fromEntries(rows.map((r) => [r.id, r.n]))).length;
    const later = await Promise.all([1, 2].map((n) => Promise.resolve(n * 2)));
    return { sorted, total, words, deep: parsed.a[2].b, size: seen.size, bee: byId.get("b").n,
      found: found[2], grouped, later, pad: "7".padStart(3, "0"), fixed: (1.005).toFixed(1),
      when: new Date(0).getUTCFullYear(), max: Math.max(...[1, 5, 3]), flat: [[1], [2]].flat().length,
      sym: [..."ab"].length, keys: Object.keys({ x: 1 }).length, has: [1, 2].includes(2) };
  `);
  assertEquals(value, {
    sorted: "abc",
    total: 6,
    words: "The Quick Brown Fox",
    deep: 3,
    size: 3,
    bee: 2,
    found: "34",
    grouped: 3,
    later: [2, 4],
    pad: "007",
    fixed: "1.0",
    when: 1970,
    max: 5,
    flat: 2,
    sym: 2,
    keys: 1,
    has: true,
  });
});

Deno.test("allowlist: the lists name no member twice and keep what a function needs", () => {
  for (const [path, names] of Object.entries(ALLOWED_MEMBERS)) {
    if (names === null) continue;
    assertEquals(new Set(names).size, names.length, path);
  }
  assertEquals(new Set(ALLOWED_GLOBALS).size, ALLOWED_GLOBALS.length);
  assert(ALWAYS_KEPT.includes("prototype") && ALWAYS_KEPT.includes("constructor"));
});
