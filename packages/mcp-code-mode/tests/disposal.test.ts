/**
 * An isolate's memory is freed when its run ends (security review L7): a host that serves many
 * runs in turn keeps working, run after run, and the process does not hold the memory of every
 * engine it made. A script's leftovers (a pending call, a promise that never settles, output) do
 * not stop the engine from being freed.
 */
import { assert, assertEquals } from "@std/assert";
import { IsolateLoader, RUNS_PER_HOST } from "../module.ts";
import { FakeBoard } from "./fakeBindings.ts";

Deno.test("disposal: one host serves its runs in turn, each on a fresh engine, and the process does not grow with them", async () => {
  // One spare host, so every run after the first is served by a host that has served before.
  const loader = new IsolateLoader({ spare: true, spares: 1 });
  try {
    await loader.run("return 0;", new FakeBoard().bindings(), { key: "warm" });
    const before = Deno.memoryUsage().rss;
    for (let index = 1; index <= RUNS_PER_HOST; index++) {
      const result = await loader.run(
        `globalThis.kept = new Array(10000).fill(${index}); return ${index};`,
        new FakeBoard().bindings(),
        { key: "k" },
      );
      assertEquals(result.returned, index, JSON.stringify(result.error));
    }
    // 64 engines of 16 MB or more each, held, would be a gigabyte; freed, the process stays near
    // where it was whatever the garbage collector did meanwhile.
    const grew = Deno.memoryUsage().rss - before;
    assert(grew < 700 * 1024 * 1024, `grew by ${Math.round(grew / 1024 / 1024)} MB`);
  } finally {
    await loader.close();
  }
});

Deno.test("disposal: a run that leaves a call unanswered, output and a pending promise still frees its engine", async () => {
  const loader = new IsolateLoader({ spare: false });
  try {
    const script = `console.log("x".repeat(1000));
new Promise(() => {});
notorious.board("${"A".repeat(26)}").block.read({ ids: ["a"] });
return 1;`;
    for (let index = 0; index < 4; index++) {
      const result = await loader.run(script, new FakeBoard().bindings(), { key: "k" });
      assertEquals(result.returned, 1, JSON.stringify(result.error));
    }
  } finally {
    await loader.close();
  }
});
