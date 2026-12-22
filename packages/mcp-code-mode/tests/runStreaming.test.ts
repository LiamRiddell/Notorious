/**
 * The output sink of a run (ADR-0413 decision 15, #1775): `RunOptions.onOutput` hears each line
 * the script logs as it is kept, in order and within the output limit, so what it hears is a
 * prefix of the run's output; a sink that throws is logged and the run goes on and ends as it
 * would have; a run with no sink is as before.
 */
import { assert, assertEquals } from "@std/assert";
import { DEFAULT_LIMITS, IsolateLoader, type RunLimits } from "../module.ts";
import { BOARD, FakeBoard } from "./fakeBindings.ts";

/**
 * Runs `source` with `onOutput`, in a loader made for this test and closed after it.
 */
async function run(source: string, onOutput?: (line: string) => void, limits?: Partial<RunLimits>) {
  const loader = new IsolateLoader({ spare: false });
  try {
    return await loader.run(
      `const b = notorious.board("${BOARD}");\n${source}`,
      new FakeBoard().bindings(),
      {
        ...(onOutput === undefined ? {} : { onOutput }),
        ...(limits === undefined ? {} : { limits }),
      },
    );
  } finally {
    await loader.close();
  }
}

Deno.test("output sink: hears each line, in order, as the run's output holds them", async () => {
  const heard: string[] = [];
  const result = await run(
    `console.log("a"); await b.block.read(); console.log("b"); console.log("c");`,
    (line) => heard.push(line),
  );
  assert(result.ok, JSON.stringify(result.error));
  assertEquals(heard, ["a", "b", "c"]);
  assertEquals(result.output, heard.join("\n"));
});

Deno.test("output sink: what it hears is a prefix of the output when the limit cuts it", async () => {
  const heard: string[] = [];
  const result = await run(
    `for (let line = 0; line < 200; line += 1) console.log("line " + line);`,
    (line) => heard.push(line),
    { ...DEFAULT_LIMITS, outputCharacters: 100 },
  );
  assert(result.ok, JSON.stringify(result.error));
  assert(result.omitted > 0, "the limit cut the output");
  assert(result.output.startsWith(heard.join("\n")), "a prefix of the output");
  assert(heard.join("\n").length <= 100);
});

Deno.test("output sink: one that throws is logged, and the run goes on and ends as it would have", async () => {
  let calls = 0;
  const result = await run(`console.log("x"); console.log("y"); return 5;`, () => {
    calls += 1;
    throw new Error("a sink that fails");
  });
  assert(result.ok, JSON.stringify(result.error));
  assertEquals(result.returned, 5);
  assertEquals(result.output, "x\ny");
  assertEquals(calls, 2);
});

Deno.test("output sink: a run with none, and a run that logs nothing, are as before", async () => {
  const quiet: string[] = [];
  const none = await run(`console.log("only");`);
  assertEquals(none.output, "only");
  const silent = await run(`return 1;`, (line) => quiet.push(line));
  assertEquals(silent.returned, 1);
  assertEquals(quiet, []);
});
