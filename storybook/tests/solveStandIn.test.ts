/**
 * @module
 * Tests for the harness's stand-in for the core working notes out (../harness/solveStandIn.ts,
 * #1502): it runs the real Solve Engine through the core's own pool, hands on only the answer to
 * a note's newest text, takes a hostile note of 100,000 characters, and catches an engine that
 * fails or a worker that refuses, reporting each as a typed error and going on with the next
 * note. The channel here runs the real Solve worker's messages in this process; the browser
 * starts the same module in a worker (solveSpawn.ts).
 */
// A sticky is the stickies plugin's kind, so the plugins' model joins first as the page joins it
// (ADR-0368, ADR-0384), and the stand-in reads it as solvable as the board view does.
import "../../apps/desktop/plugins/modelJoin.ts";
import { delay } from "@notorious/common";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { ProtocolError } from "@notorious/protocol";
import type { SolveChannel } from "@notorious/solve-engine";
import {
  EngineCache,
  handleSolveMessage,
  MAX_NOTE_TEXT,
  type SolveReply,
} from "@notorious/solve-engine/engine";
import { isNotoriousError, type NotoriousError } from "@notorious/validation/errors";
import type { SceneBlock } from "@notorious/canvas";
import type { SceneSink } from "../harness/fakeBoard/fakeBoardTypes.ts";
import { note as sceneNote } from "../harness/fixtures/baseBoards.ts";
import {
  NO_SOLVING,
  type SolveAnswer,
  type SolvedBlock,
  SolveStandIn,
  solvingSink,
} from "../harness/solveStandIn.ts";

/**
 * A channel to the real Solve worker's messages, answered in this process as a worker answers
 * them. An error reply rejects as the core's channel rejects it.
 */
function engineChannel(cache: EngineCache = new EngineCache()): SolveChannel {
  let next = 1;
  return {
    call: (message) =>
      new Promise((resolve, reject) => {
        const id = next++;
        handleSolveMessage(cache, { ...message, id }, (reply: SolveReply) => {
          if (reply.type === "error") reject(new ProtocolError(reply.code, reply.message));
          else resolve({ ...reply });
        });
      }),
    close: () => {},
  };
}

/**
 * A stand-in over `channel`, with the answers and the reported errors it hands on kept.
 */
function standIn(channel: () => Promise<SolveChannel> = () => Promise.resolve(engineChannel())) {
  const answers: SolveAnswer[] = [];
  const reported: NotoriousError[] = [];
  const stand = new SolveStandIn(channel, {
    answer: (answer) => answers.push(answer),
    report: (error) => reported.push(error),
  });
  return { stand, answers, reported };
}

/**
 * A note block with `text`.
 */
function note(id: string, text: string, kind = "note"): SceneBlock {
  return sceneNote({ id, x: 0, y: 0, text, kind });
}

/**
 * The text of the lines an answer holds, by line.
 */
function resultsOf(answer: SolveAnswer | undefined): Map<number, string> {
  return new Map((answer?.lines ?? []).map((line) => [line.line, line.text]));
}

Deno.test("solve stand-in: a note's text is worked out by the real engine and its answer handed on", async () => {
  const { stand, answers, reported } = standIn();
  stand.changed(note("n1", "2 * 3 =\nflights = 2 * 640 GBP\nTotal: flights + 100 GBP"));
  await stand.settled();
  assertEquals(reported, []);
  assertEquals(answers.length, 1);
  assertEquals(answers[0]?.note, "n1");
  const results = resultsOf(answers[0]);
  assertEquals(results.get(0), "6");
  assert(results.get(1)?.includes("1,280") === true, `${results.get(1)}`);
  assertEquals(stand.counts, { sent: 1, answers: 1, overtaken: 0, failures: 0 });
  await stand.close();
});

Deno.test("solve stand-in: a note's Total is handed on with its lines", async () => {
  const { stand, answers } = standIn();
  stand.changed(note("n1", "a = 10 GBP\nb = 20 GBP"));
  await stand.settled();
  assertNotEquals(answers[0]?.total, undefined);
  assert(answers[0]?.total?.includes("30") === true, `${answers[0]?.total}`);
  await stand.close();
});

Deno.test("solve stand-in: the same text twice, a seeded text and other kinds are not worked out", async () => {
  const { stand, answers } = standIn();
  stand.seed([note("seeded", "1 + 1"), note("shape", "ignored", "shape")]);
  stand.changed(note("seeded", "1 + 1"));
  stand.changed(note("shape", "2 + 2", "shape"));
  stand.changed(note("n1", "1 + 1"));
  stand.changed(note("n1", "1 + 1"));
  await stand.settled();
  assertEquals(answers.map((answer) => answer.note), ["n1"]);
  assertEquals(stand.counts.sent, 1);
  // A new text of the seeded note is worked out; a sticky is, as the board view does for one.
  stand.changed(note("seeded", "1 + 2"));
  stand.changed(note("s1", "3 + 3", "sticky"));
  await stand.settled();
  assertEquals(answers.map((answer) => answer.note).sort(), ["n1", "s1", "seeded"]);
  await stand.close();
});

Deno.test("solve stand-in: a text a newer one overtook is dropped and only the newest is shown", async () => {
  const gates: Array<() => void> = [];
  const cache = new EngineCache();
  const gated: SolveChannel = {
    call: (message) =>
      new Promise((resolve, reject) => {
        // The first evaluation waits at the gate, as a worker busy with a long note does.
        const run = () =>
          handleSolveMessage(cache, { ...message, id: 1 }, (reply) => {
            if (reply.type === "error") reject(new ProtocolError(reply.code, reply.message));
            else resolve({ ...reply });
          });
        if (message.type === "solve.evaluate") gates.push(run);
        else run();
      }),
    close: () => {},
  };
  const { stand, answers, reported } = standIn(() => Promise.resolve(gated));
  stand.changed(note("n1", "1 + 1"));
  // Wait until the worker holds the first text; the next two wait their turn behind it.
  while (gates.length === 0) await delay(1);
  stand.changed(note("n1", "2 + 2"));
  stand.changed(note("n1", "3 + 3"));
  gates.shift()?.();
  while (gates.length === 0) await delay(1);
  gates.shift()?.();
  await stand.settled();
  assertEquals(reported, []);
  // The first answer was for a text the newest overtook, and the second never reached the worker.
  assertEquals(answers.length, 1);
  assertEquals(resultsOf(answers[0]).get(0), "6");
  assertEquals(stand.counts, { sent: 3, answers: 1, overtaken: 2, failures: 0 });
  await stand.close();
});

Deno.test("solve stand-in: a hostile note of 100,000 characters is worked out and one a character longer is refused", async () => {
  const { stand, answers, reported } = standIn();
  const line = "item = 12 * 34 GBP + 56 * 78 GBP - 90 GBP + 1 * 2 GBP + 3 * 4 GBP + 5 * 6 GBP";
  const lines = Math.floor(MAX_NOTE_TEXT / (line.length + 1));
  const rows = Array.from({ length: lines }, () => line);
  const text = rows.join("\n").padEnd(MAX_NOTE_TEXT, "x");
  assertEquals(text.length, MAX_NOTE_TEXT);
  stand.changed(note("long", text));
  await stand.settled();
  assertEquals(reported, []);
  assertEquals(answers.length, 1);
  assert((answers[0]?.lines.length ?? 0) > 0);
  // One character past the limit is refused by the worker, honestly, and reported.
  stand.changed(note("long", `${text}x`));
  await stand.settled();
  assertEquals(answers.length, 1);
  assertEquals(reported.length, 1);
  assert(isNotoriousError(reported[0]));
  assertEquals(stand.counts.failures, 1);
  // The stand-in goes on: the next note is worked out.
  stand.changed(note("next", "4 * 5"));
  await stand.settled();
  assertEquals(resultsOf(answers.at(-1)).get(0), "20");
  await stand.close();
});

Deno.test("solve stand-in: an engine that fails is caught and reported, and the next note is worked out", async () => {
  class FailingCache extends EngineCache {
    override work(note: string, text: string, now?: number) {
      if (text.includes("boom")) throw new RangeError("the engine fell over");
      return super.work(note, text, now);
    }
  }
  const cache = new FailingCache();
  const { stand, answers, reported } = standIn(() => Promise.resolve(engineChannel(cache)));
  stand.changed(note("n1", "boom"));
  await stand.settled();
  assertEquals(answers, []);
  assertEquals(reported.length, 1);
  assert(isNotoriousError(reported[0]));
  assertEquals(stand.counts, { sent: 1, answers: 0, overtaken: 0, failures: 1 });
  stand.changed(note("n1", "6 * 7"));
  await stand.settled();
  assertEquals(resultsOf(answers[0]).get(0), "42");
  assertEquals(reported.length, 1);
  await stand.close();
});

Deno.test("solve stand-in: a worker that cannot start, stops or answers nonsense is reported, never left unhandled", async () => {
  const unhandled: unknown[] = [];
  const hear = (event: PromiseRejectionEvent) => {
    unhandled.push(event.reason);
    event.preventDefault();
  };
  addEventListener("unhandledrejection", hear);
  try {
    // Four ways the work-out fails: no worker starts, the worker is gone, its answer has the wrong
    // shape, and its answer has no lines.
    const failing: Array<() => Promise<SolveChannel>> = [
      () => Promise.reject(new TypeError("no worker to start")),
      () =>
        Promise.resolve({
          call: () => Promise.reject(new ProtocolError("closed", "gone")),
          close() {},
        }),
      () =>
        Promise.resolve({
          call: () => Promise.resolve({ type: "solve.result", lines: "nope" }),
          close() {},
        }),
      () => Promise.resolve({ call: () => Promise.resolve({ type: "solve.result" }), close() {} }),
    ];
    // Each is reported once as a typed error, with no answer, and the stand-in stays usable.
    for (const spawn of failing) {
      const { stand, answers, reported } = standIn(spawn);
      stand.changed(note("n1", "1 + 1"));
      await stand.settled();
      assertEquals(answers, []);
      assertEquals(reported.length, 1, `${reported}`);
      assert(isNotoriousError(reported[0]));
      assertEquals(stand.counts.failures, 1);
      await stand.close();
    }
    // Nothing was left for the page's watchdog as unhandled: give a late rejection time to show.
    await delay(20);
    assertEquals(unhandled, []);
  } finally {
    removeEventListener("unhandledrejection", hear);
  }
});

Deno.test("solve stand-in: nothing is handed on after it is closed", async () => {
  const { stand, answers, reported } = standIn();
  stand.changed(note("n1", "1 + 1"));
  await stand.close();
  await stand.settled();
  stand.changed(note("n2", "2 + 2"));
  await stand.settled();
  assertEquals(answers, []);
  assertEquals(reported, []);
  assertEquals(stand.counts.sent, 1);
  assertEquals(NO_SOLVING, { sent: 0, answers: 0, overtaken: 0, failures: 0 });
});

Deno.test("solve stand-in: notes named like prototype members, and hostile text, are worked out or refused honestly", async () => {
  const { stand, answers, reported } = standIn();
  const names = PROTOTYPE_WORDS.filter((word) => word.length > 0 && word.length <= 128);
  for (const name of names) stand.changed(note(name, "2 + 2"));
  await stand.settled();
  assertEquals(reported, []);
  assertEquals(answers.map((answer) => answer.note).sort(), [...names].sort());
  assert(answers.every((answer) => resultsOf(answer).get(0) === "4"));
  for (const text of TEXT_EDGES) stand.changed(note("edge", text));
  // A block from outside whose text is no string is left alone.
  for (const text of ["5", "null", "true", "[]", '{"length":3}', '{"__proto__":{}}']) {
    const odd: SolvedBlock = JSON.parse(`{"id":"odd","kind":"note","text":${text}}`);
    stand.changed(odd);
  }
  await stand.settled();
  // Whatever came, every failure was reported as a typed error and none escaped.
  assert(reported.every((error) => isNotoriousError(error)));
  assertEquals(stand.counts.failures, reported.length);
  await stand.close();
});

Deno.test("solve stand-in: the sink offers each patch's notes after the scene took the patch, and forgets removed blocks", async () => {
  const log: string[] = [];
  const inner: SceneSink = {
    apply: (patch) => log.push(`apply ${patch.blocks.map((block) => block.id).join(",")}`),
    setSelection: () => {},
    clearPending: () => {},
  };
  const { stand, answers } = standIn();
  const sink = solvingSink(inner, stand);
  const patch = (blocks: readonly SceneBlock[], removed: readonly string[] = []) => ({
    blocks,
    removed,
    removedBy: [],
    connectors: [],
    disconnected: [],
  });
  sink.apply(patch([note("n1", "1 + 1")]));
  await stand.settled();
  assertEquals(log, ["apply n1"]);
  assertEquals(answers.length, 1);
  // The same text again is not worked out; removed and added again, it is.
  sink.apply(patch([note("n1", "1 + 1")]));
  await stand.settled();
  assertEquals(answers.length, 1);
  sink.apply(patch([], ["n1"]));
  sink.apply(patch([note("n1", "1 + 1")]));
  await stand.settled();
  assertEquals(answers.length, 2);
  await stand.close();
});
