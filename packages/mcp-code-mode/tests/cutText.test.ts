/**
 * @module
 * Text a script wrote is cut on a character boundary (ADR-0413, ADR-0490): the output at the run's
 * limit, an error's name and message at theirs. An emoji is two UTF-16 units, and a cut between them
 * leaves a lone half that a well-formed text may not hold. The helper cuts before the pair, and the
 * run carries on with output and an error that are well formed.
 */
import { assert, assertEquals } from "@std/assert";
import { DEFAULT_LIMITS, IsolateLoader } from "../module.ts";
import { cutText } from "../src/isolate/cutText.ts";
import { OutputLimit } from "../src/isolate/outputLimit.ts";
import { FakeBoard } from "./fakeBindings.ts";

const EMOJI = "\u{1f600}";

Deno.test("cut text: a cut inside a pair falls before it, anywhere else it is exact", () => {
  assertEquals(cutText("abc", 2), "ab");
  assertEquals(cutText("abc", 3), "abc");
  assertEquals(cutText("abc", 10), "abc");
  // The pair is units 3 and 4: a cut at 4 would leave its first half.
  assertEquals(cutText("abc" + EMOJI + "d", 4), "abc");
  assertEquals(cutText("abc" + EMOJI + "d", 5), "abc" + EMOJI);
  assertEquals(cutText("abc" + EMOJI + "d", 3), "abc");
  assertEquals(cutText(EMOJI.repeat(3), 3), EMOJI);
  for (let max = 0; max < 12; max += 1) {
    assert(cutText(EMOJI.repeat(5), max).isWellFormed(), String(max));
  }
});

Deno.test("cut text: nothing, hostile numbers and halves the text already holds", () => {
  assertEquals(cutText("abc", 0), "");
  assertEquals(cutText("abc", -4), "");
  assertEquals(cutText("abc", Number.NaN), "");
  assertEquals(cutText("abc", 1.9), "a");
  assertEquals(cutText("", 5), "");
  // A lone half the script wrote is kept: only a pair split by the cut is made whole.
  assertEquals(cutText("a\ud83dbc", 3), "a\ud83db");
  assertEquals(cutText("a\ud83d", 5), "a\ud83d");
  assertEquals(cutText("ab\ude00c", 3), "ab\ude00");
});

Deno.test("cut text: the output limit never keeps half of a pair, and counts what it left out", () => {
  const posted: string[] = [];
  const output = new OutputLimit(10, (lines) => posted.push(...lines));
  output.line("a".repeat(9) + EMOJI);
  output.flush();
  assertEquals(posted, ["a".repeat(9)]);
  assert(posted.every((line) => line.isWellFormed()));
  assertEquals(output.omitted, 2);
});

Deno.test("cut text: output and an error cut at their limits through a real run are well formed", async () => {
  const loader = new IsolateLoader({ spares: 1 });
  try {
    // The output limit is 10 characters; the emoji starts at the 10th.
    const logged = await loader.run(
      `console.log("a".repeat(9) + String.fromCodePoint(0x1f600)); return 1;`,
      new FakeBoard().bindings(),
      { key: "output", limits: { ...DEFAULT_LIMITS, outputCharacters: 10 } },
    );
    assertEquals(logged.error, undefined, JSON.stringify(logged.error));
    assert(logged.output.isWellFormed(), JSON.stringify(logged.output));
    assertEquals(logged.output, "a".repeat(9));
    // The error message is cut at 2,000 units; the emoji starts at the 2,000th.
    const thrown = await loader.run(
      `throw new Error("x".repeat(1999) + String.fromCodePoint(0x1f600) + "tail");`,
      new FakeBoard().bindings(),
      { key: "error" },
    );
    assertEquals(thrown.error?.code, "codemode.script", JSON.stringify(thrown.error));
    assert(thrown.error?.message.isWellFormed());
    // The error's name is cut at 200 units the same way.
    const named = await loader.run(
      `const e = new Error("m"); e.name = "n".repeat(199) + String.fromCodePoint(0x1f600); throw e;`,
      new FakeBoard().bindings(),
      { key: "name" },
    );
    assertEquals(named.error?.code, "codemode.script", JSON.stringify(named.error));
    assert(named.error?.message.isWellFormed());
  } finally {
    await loader.close();
  }
});
