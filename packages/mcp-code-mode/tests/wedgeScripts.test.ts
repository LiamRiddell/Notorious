/**
 * @module
 * The security review's wedge scripts as regression tests (final pass 3: H5.1 to H5.6 and the
 * proofs of concept of `finalPocs3`, ADR-0490). Each is a script of 30 to 100 characters that held
 * a host in a native call the engine's interrupt cannot reach, so the run ended only at the wall
 * time and the host burned a core until the app was closed. Every host is a child process now: each
 * of these ends at the wall time by the process being killed, or earlier by a refusal, never
 * hangs, leaves no child alive, and while it runs the core's thread keeps ticking. The wall time
 * is short here; the app's is five minutes.
 */
import { assert, assertEquals } from "@std/assert";
import { DEFAULT_LIMITS, IsolateLoader } from "../module.ts";
import { FakeBoard } from "./fakeBindings.ts";
import { timerGaps } from "./childFixtures.ts";

/**
 * The wall time a test gives a run: the kill falls here for a script nothing else stops.
 */
const WALL_MS = 3_000;

/**
 * The most the core's thread may wait between ticks of a 1 ms timer, at the median.
 */
const MEDIAN_GAP_MS = 50;

/**
 * The review's H5 table, in its order.
 */
const H5: Readonly<Record<string, string>> = {
  "H5.1 length valueOf read twice":
    "let c = 0; const o = { length: { valueOf() { return c++ === 0 ? 1 : 4e9; } } }; Array.prototype.forEach.call(o, () => {}); return c;",
  "H5.1 length on a prototype":
    "let c = 0; const o = Object.create({ length: { valueOf() { return c++ === 0 ? 1 : 4e9; } } }); Array.prototype.indexOf.call(o, 1); return c;",
  "H5.2 flat of nested sparse": "[[Array(4e9)]].flat(Infinity); return 1;",
  "H5.2 flatMap result": "[1].flatMap(() => Array(4e9)); return 1;",
  "H5.2 five levels":
    "let a = Array(4e9); for (let i = 0; i < 5; i++) a = [a]; a.flat(Infinity); return 1;",
  "H5.3 String.raw": "return String.raw({ raw: { length: 4e9 } }).length;",
  "H5.4 JSON.stringify replacer list": "return JSON.stringify({ a: 1 }, Array(4e9));",
  "H5.5 iterator drop": "return Array(4e9).values().drop(4e9).next().done;",
  "H5.5 iterator toArray": "return Array(4e9).values().toArray().length;",
  "H5.6 Set union":
    "const keys = () => Array(4e9).values(); return new Set([1]).union({ size: 1, has: () => false, keys }).size;",
  "H5.6 real Set constructor":
    "const RealSet = Object.getPrototypeOf(Set.prototype).constructor; new RealSet(Array(4e9)); return 1;",
  "H5.6 real Map constructor":
    "const RealMap = Object.getPrototypeOf(Map.prototype).constructor; new RealMap(Array(4e9)); return 1;",
  "G1 sparse join": 'return Array(4e9).join("").length;',
  "G1 array-like length":
    "Array.prototype.forEach.call({ length: 2 ** 53 - 1 }, () => {}); return 1;",
  "native regex split": 'return "a".repeat(1.6e7).split(/a{3}b/g).length;',
  "native sort":
    "const a = []; for (let i = 0; i < 2.4e6; i++) a.push((i * 7919) % 1000003); a.sort(); return a.length;",
  "native normalize": 'return ("a" + "\\u0301\\u0323".repeat(4e6)).normalize("NFD").length;',
  "Promise.all sparse": "Promise.all(Array(4e9)); return 1;",
};

/**
 * What a run may end with: a refusal the engine or the guards give, a script error, or the kill.
 * Never a success that took the host's thread, and never a hang.
 */
const ENDS = [
  "codemode.wall-time",
  "codemode.cpu-time",
  "codemode.memory",
  "codemode.script",
  "codemode.isolate",
];

Deno.test("wedge scripts: every one ends by the kill or earlier, the core keeps ticking, and no child is left", async () => {
  const loader = new IsolateLoader({ spares: 1 });
  try {
    const gaps = await timerGaps(async () => {
      for (const [name, script] of Object.entries(H5)) {
        const result = await loader.run(script, new FakeBoard().bindings(), {
          key: name,
          limits: { ...DEFAULT_LIMITS, cpuMs: 1_000, wallMs: WALL_MS },
        });
        const ended = result.ok || ENDS.includes(result.error?.code ?? "");
        assert(ended, `${name} ended with ${JSON.stringify(result.error)}`);
        // The time the script ran: past the wait for a child, which a killed one's successor needs.
        const ranMs = result.wallMs - result.startMs;
        assert(ranMs < WALL_MS + 2_000, `${name} ran ${Math.round(ranMs)} ms`);
      }
    });
    const said = `median ${Math.round(gaps.median)} ms, longest ${Math.round(gaps.longest)} ms`;
    assert(gaps.median < MEDIAN_GAP_MS, `the core's thread waited: ${said}`);
  } finally {
    await loader.close();
  }
  assertEquals(loader.children, 0, "a child outlived its run");
});

Deno.test("wedge scripts: after a killed run the next run starts in a fresh child and answers at once", async () => {
  const loader = new IsolateLoader({ spares: 1 });
  try {
    // A script that spins with a CPU limit longer than its wall time, so only the kill stops it.
    const killed = await loader.run(
      "globalThis.leaked = 1; for (;;) {}",
      new FakeBoard().bindings(),
      {
        key: "a",
        limits: { ...DEFAULT_LIMITS, cpuMs: 60_000, wallMs: 1_500 },
      },
    );
    assertEquals(killed.error?.code, "codemode.wall-time", JSON.stringify(killed.error));
    const next = await loader.run("return typeof leaked", new FakeBoard().bindings(), {
      key: "a",
    });
    assertEquals(next.returned, "undefined", JSON.stringify(next.error));
  } finally {
    await loader.close();
  }
});
