/**
 * The fence on a script's memory (ADR-0413, #1776 finding): QuickJS's own memory limit counts
 * almost nothing in a WebAssembly build, so the limit that holds is the WebAssembly memory's
 * ceiling, 64 MB for a one-run isolate and 26 MB for a script session. A script that allocates
 * past it is refused with the typed `codemode.memory`, never a crash of the child or the core,
 * applies nothing, and leaves the loader serving. These tests measure where the fence stands so
 * that a change to the engine or its limits that moved it would fail here.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { DEFAULT_LIMITS, IsolateLoader, MEMORY_CEILING_BYTES, type RunResult } from "../module.ts";
import { FakeBoard, WRITER } from "./fakeBindings.ts";

const LIMITS = { ...DEFAULT_LIMITS, cpuMs: 8_000, wallMs: 20_000 };

/**
 * The bytes one `new Array(10000).fill(n)` holds: 10,000 values of eight bytes.
 */
const ARRAY_BYTES = 80_000;

/**
 * A script that keeps allocating until the fence stops it, uncaught.
 */
const UNTIL_REFUSED = "globalThis.big = []; for (;;) big.push(new Array(10000).fill(1));";

/**
 * A script that allocates until the fence stops it, catches the refusal and says how far it got.
 */
const COUNTS_THEM = `
  globalThis.big = [];
  let count = 0;
  try { for (;;) { big.push(new Array(10000).fill(1)); count += 1; } } catch (error) {}
  big.length = 0;
  return count;
`;

/**
 * Runs `script` on a loader made for this test, twice: a hog, and then a plain script on the same
 * loader to show it still serves.
 */
async function hogThenServe(
  options: { readonly session?: string },
  script: string,
): Promise<{ readonly hog: RunResult; readonly next: RunResult }> {
  const loader = new IsolateLoader({ spare: true });
  const bindings = new FakeBoard().bindings(() => WRITER);
  try {
    const hog = await loader.run(script, bindings, { limits: LIMITS, key: "k", ...options });
    const next = await loader.run("return 6 * 7", bindings, { limits: LIMITS, key: "k" });
    return { hog, next };
  } finally {
    await loader.close();
  }
}

Deno.test("a script that allocates past a one-run isolate's fence ends with codemode.memory and the loader serves", async () => {
  const { hog, next } = await hogThenServe({}, UNTIL_REFUSED);
  assertFalse(hog.ok);
  assertEquals(hog.error?.code, "codemode.memory");
  // A clean typed end: not the isolate failing, not the CPU, not the wall time.
  assert(!/isolate|process/i.test(hog.error?.message ?? ""), hog.error?.message);
  assertEquals(next.returned, 42);
});

Deno.test("a script that allocates past a session's fence ends with codemode.memory and ends the session", async () => {
  const { hog, next } = await hogThenServe({ session: "talk" }, UNTIL_REFUSED);
  assertEquals(hog.error?.code, "codemode.memory");
  assertEquals(hog.session, { continued: false, kept: false, ended: "failed" });
  assertEquals(next.returned, 42);
});

Deno.test("the fence stands where it is documented: about 47 MB of arrays in a one-run isolate, about 16 MB in a session", async () => {
  const loader = new IsolateLoader({ spare: false });
  const bindings = new FakeBoard().bindings(() => WRITER);
  try {
    const plain = await loader.run(COUNTS_THEM, bindings, { limits: LIMITS, key: "k" });
    const kept = await loader.run(COUNTS_THEM, bindings, {
      limits: LIMITS,
      key: "k",
      session: "s",
    });
    assert(plain.ok && kept.ok, JSON.stringify([plain.error, kept.error]));
    const plainBytes = Number(plain.returned) * ARRAY_BYTES;
    const keptBytes = Number(kept.returned) * ARRAY_BYTES;
    // Under the ceilings (64 MB and 26 MB), and not far under: the data is most of what fits.
    assert(plainBytes > 32e6 && plainBytes < 64 * 1024 * 1024, `${plainBytes} bytes in one run`);
    assert(keptBytes > 8e6 && keptBytes < 26 * 1024 * 1024, `${keptBytes} bytes in a session`);
    assert(keptBytes < plainBytes / 2, "a session holds under half of what a one-run isolate does");
  } finally {
    await loader.close();
  }
});

Deno.test("hostile: many small objects, a huge string and a deep structure end typed, never in a crash", async () => {
  const hogs = [
    "globalThis.m = new Map(); for (let i = 0; ; i++) m.set(i, { i, name: 'n' + i });",
    "let s = 'x'; for (;;) s = s + s;",
    "let a = []; for (;;) a = [a];",
    "const big = []; for (;;) big.push({ list: new Array(1000).fill({ deep: [1, 2, 3] }) });",
  ];
  const loader = new IsolateLoader({ spare: true });
  const bindings = new FakeBoard().bindings(() => WRITER);
  try {
    for (const script of hogs) {
      const result = await loader.run(script, bindings, { limits: LIMITS, key: "k" });
      assertFalse(result.ok, script);
      // Every end is one of the typed refusals of a script, never `codemode.isolate`.
      assert(
        ["codemode.memory", "codemode.script", "codemode.cpu-time"].includes(
          result.error?.code ?? "",
        ),
        `${script}: ${JSON.stringify(result.error)}`,
      );
    }
    const after = await loader.run("return 'still serving'", bindings, {
      limits: LIMITS,
      key: "k",
    });
    assertEquals(after.returned, "still serving");
  } finally {
    await loader.close();
  }
});

/**
 * A script's ceiling in a session, as `runTypes.ts` sets it (`SESSION_CEILING_BYTES`).
 */
const SESSION_CEILING = 26 * 1024 * 1024;

/**
 * Scripts that allocate in one way until the fence stops them, catch the refusal and answer how
 * many bytes they held at least when it came (a count of what they kept times the least a thing
 * of that kind takes). Each is a lower bound of the memory the script held inside the isolate:
 * the isolate's own memory, which no other test running at the same moment can add to or take
 * from, and which a hog past the ceiling would push over it.
 */
const HOLDS: ReadonlyArray<readonly [string, string]> = [
  [
    "arrays of numbers",
    `const keep = []; let held = 0;
     try { for (;;) { keep.push(new Array(10000).fill(1)); held += 80000; } } catch (error) {}
     keep.length = 0; return held;`,
  ],
  [
    "strings of a megabyte",
    `const keep = []; let held = 0;
     try { for (;;) { keep.push("x".repeat(1 << 20)); held += 1 << 20; } } catch (error) {}
     keep.length = 0; return held;`,
  ],
  [
    "one array after another, each twice the last",
    `let held = 0;
     try { for (let size = 1 << 16; ; size *= 2) { const one = new Array(size).fill(1); held = 8 * size; } }
     catch (error) {}
     return held;`,
  ],
  [
    "map entries",
    `let map = new Map(); let held = 0;
     try { for (let at = 0; ; at += 1) { map.set(at, at); held += 16; } } catch (error) {}
     map = null; return held;`,
  ],
  [
    "objects with a field each",
    `const keep = []; let held = 0;
     try { for (;;) { keep.push({ field: held }); held += 16; } } catch (error) {}
     keep.length = 0; return held;`,
  ],
];

Deno.test("hostile: whatever a script allocates, it holds no more than its isolate's ceiling", async () => {
  const loader = new IsolateLoader({ spare: false });
  const bindings = new FakeBoard().bindings(() => WRITER);
  try {
    for (const [what, script] of HOLDS) {
      const plain = await loader.run(script, bindings, { limits: LIMITS, key: "k" });
      const kept = await loader.run(script, bindings, { limits: LIMITS, key: "k", session: "s" });
      for (
        const [run, ceiling, where] of [
          [plain, MEMORY_CEILING_BYTES, "one run"],
          [kept, SESSION_CEILING, "a session"],
        ] as const
      ) {
        // The script caught the refusal and answered, so the fence stopped it inside the isolate.
        assert(run.ok, `${what}, ${where}: ${JSON.stringify(run.error)}`);
        const held = Number(run.returned);
        // The most a script can hold is its isolate's memory: a script that held more than the
        // ceiling would show it here, as it could not under `--parallel` in a process-wide count.
        assert(held < ceiling, `${what}, ${where}: held at least ${held} bytes of ${ceiling}`);
        // And the script reached the fence rather than ending early: it held a megabyte at least,
        // so a bound that held only because nothing was allocated would fail here.
        assert(held > 1_000_000, `${what}, ${where}: held only ${held} bytes`);
      }
    }
    // A single allocation past the ceiling is refused whole, by the fence: the script says what
    // refused it, which is not a missing name (typed arrays are not in a script's globals).
    const huge = await loader.run(
      "try { new Array(2 ** 28).fill(1); return 'granted'; } catch (error) { return error.name; }",
      bindings,
      { limits: LIMITS, key: "k" },
    );
    assert(huge.ok, JSON.stringify(huge.error));
    assert(
      !["granted", "ReferenceError", "undefined"].includes(String(huge.returned)),
      String(huge.returned),
    );
    const after = await loader.run("return 'still serving'", bindings, {
      limits: LIMITS,
      key: "k",
    });
    assertEquals(after.returned, "still serving");
  } finally {
    await loader.close();
  }
});

Deno.test("hostile: a string doubled to half a gigabyte of length is a rope, and reading it through ends typed, never in a crash", async () => {
  // Doubling a string builds a rope: its length is 2^29 and what it holds is a few nodes, so the
  // length is no measure of memory. Reading it through flattens it, which the fence refuses.
  const loader = new IsolateLoader({ spare: false });
  const bindings = new FakeBoard().bindings(() => WRITER);
  try {
    const rope = await loader.run(
      "let text = 'x'; for (let i = 0; i < 29; i += 1) text += text; return text.length;",
      bindings,
      { limits: LIMITS, key: "k" },
    );
    assert(rope.ok, JSON.stringify(rope.error));
    assertEquals(rope.returned, 2 ** 29);
    const flat = await loader.run(
      "let text = 'x'; for (let i = 0; i < 29; i += 1) text += text; return text.indexOf('y');",
      bindings,
      { limits: LIMITS, key: "k" },
    );
    // Refused by the fence, or answered; never the isolate failing.
    assert(
      flat.ok || ["codemode.memory", "codemode.script"].includes(flat.error?.code ?? ""),
      JSON.stringify(flat.error),
    );
    const after = await loader.run("return 'still serving'", bindings, {
      limits: LIMITS,
      key: "k",
    });
    assertEquals(after.returned, "still serving");
  } finally {
    await loader.close();
  }
});
