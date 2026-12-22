/**
 * @module
 * One regression test for each finding of the third pass of the Code Mode security review (#2439,
 * #3427): H5.1 to H5.6 and H6. Each script is refused or ended by the engine itself, well before the
 * wall time, which `wedgeScripts.test.ts` backs with the process kill. Also holds what the language
 * lacks to the words the preamble says about it; the gateway's `heldLayoutCodeMode.test.ts` holds the
 * same for `notorious_api_describe`, which lives in the gateway.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { DEFAULT_LIMITS, IsolateLoader, type RunLimits } from "../module.ts";
import { preambleOf } from "../src/preamble.ts";
import { FakeBoard } from "./fakeBindings.ts";

/**
 * A short CPU limit and a wall time far past it, so a run that reaches the wall time is told apart.
 */
const LIMITS: RunLimits = { ...DEFAULT_LIMITS, cpuMs: 1_000, wallMs: 20_000 };

/**
 * The longest a refused run may take after its isolate is ready, in milliseconds.
 */
const REFUSED_BY_MS = 8_000;

/**
 * Runs one script on its own key and returns the run with the time it took.
 */
async function runOnce(loader: IsolateLoader, name: string, script: string) {
  const started = performance.now();
  const result = await loader.run(script, new FakeBoard().bindings(), {
    key: name,
    limits: LIMITS,
  });
  return { result, tookMs: performance.now() - started };
}

/**
 * The findings of H5, each with the code its run ends with and a word its message holds.
 */
const REFUSED: readonly { name: string; script: string; code: string; says: string }[] = [
  {
    name: "H5.1 a length that is not a number is never coerced",
    script:
      "let c = 0; const o = { length: { valueOf() { return c++ === 0 ? 1 : 4e9; } } }; Array.prototype.forEach.call(o, () => {}); return c;",
    code: "codemode.script",
    says: "computed length",
  },
  {
    name: "H5.1 a computed length on a prototype",
    script:
      "let c = 0; const o = Object.create({ length: { valueOf() { return c++ === 0 ? 1 : 4e9; } } }); Array.prototype.indexOf.call(o, 1); return c;",
    code: "codemode.script",
    says: "computed length",
  },
  {
    name: "H5.2 flat of a nested sparse array ends at the CPU time",
    script: "[[Array(4e9)]].flat(Infinity); return 1;",
    code: "codemode.cpu-time",
    says: "CPU time",
  },
  {
    name: "H5.2 flatMap of a sparse result ends at the CPU time",
    script: "[1].flatMap(() => Array(4e9)); return 1;",
    code: "codemode.cpu-time",
    says: "CPU time",
  },
  {
    name: "H5.3 String.raw is not offered",
    script: "return String.raw({ raw: { length: 4e9 } }).length;",
    code: "codemode.script",
    says: "not a function",
  },
  {
    name: "H5.4 a replacer list past the walk limit is refused",
    script: "return JSON.stringify({ a: 1 }, Array(4e9));",
    code: "codemode.script",
    says: "too large",
  },
  {
    name: "H5.5 the Iterator helpers are not offered",
    script: "return Array(4e9).values().drop(4e9).next().done;",
    code: "codemode.script",
    says: "not a function",
  },
  {
    name: "H5.6 Set union is not offered",
    script:
      "const keys = () => Array(4e9).values(); return new Set([1]).union({ size: 1, has: () => false, keys }).size;",
    code: "codemode.script",
    says: "not a function",
  },
];

Deno.test("third pass: H5.1 to H5.6 are each refused or stopped inside the run, with their own words", async () => {
  const loader = new IsolateLoader({ spares: 1 });
  try {
    // A first run so the host is ready and the timings below measure the scripts.
    assertEquals((await runOnce(loader, "warm", "return 1")).result.returned, 1);
    for (const { name, script, code, says } of REFUSED) {
      const { result, tookMs } = await runOnce(loader, name, script);
      assertEquals(result.error?.code, code, `${name}: ${JSON.stringify(result.error)}`);
      assertStringIncludes(result.error?.message ?? "", says, name);
      assert(tookMs < REFUSED_BY_MS, `${name} took ${Math.round(tookMs)} ms`);
    }
  } finally {
    await loader.close();
  }
});

Deno.test("third pass: H5.6 the real Set and Map constructors reached by value cannot hang the run", async () => {
  const loader = new IsolateLoader({ spares: 1 });
  try {
    for (const kind of ["Set", "Map"]) {
      const script =
        `const Real = Object.getPrototypeOf(${kind}.prototype).constructor; new Real(Array(4e9)); return 1;`;
      const { result, tookMs } = await runOnce(loader, kind, script);
      const ended = result.ok || result.error?.code === "codemode.script" ||
        result.error?.code === "codemode.cpu-time";
      assert(ended, `${kind}: ${JSON.stringify(result.error)}`);
      assert(tookMs < REFUSED_BY_MS, `${kind} took ${Math.round(tookMs)} ms`);
    }
  } finally {
    await loader.close();
  }
});

Deno.test("third pass: H6 Object.hasOwn is there, and what the preamble names as missing is missing", async () => {
  const loader = new IsolateLoader({ spares: 1 });
  try {
    const script = "return [Object.hasOwn({ a: 1 }, 'a'), Object.hasOwn({ a: 1 }, 'toString'), " +
      "typeof Object.groupBy, typeof Object.getOwnPropertyDescriptors, " +
      "typeof (1).toLocaleString, typeof [].toLocaleString, typeof setTimeout, typeof fetch];";
    const { result } = await runOnce(loader, "h6", script);
    assertEquals(
      result.returned,
      [true, false, "undefined", "undefined", "undefined", "undefined", "undefined", "undefined"],
      JSON.stringify(result.error),
    );
  } finally {
    await loader.close();
  }
});

Deno.test("third pass: H6 the preamble tells an agent what the language lacks", () => {
  const preamble = preambleOf(1, [{ namespace: "board", count: 1 }]);
  for (
    const word of [
      "Object.hasOwn",
      "Object.groupBy",
      "getOwnPropertyDescriptors",
      "toLocaleString",
      "fetch",
    ]
  ) {
    assertStringIncludes(preamble, word);
  }
});
