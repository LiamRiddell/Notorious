/**
 * @module
 * Notes at rest colored by Solve's own token categories (ADR-0164, `restingParts.ts`, the lines a
 * card asks about and the store of each board in `solveNotes.ts`): the lines cards want
 * asked about together, one question a note, kept by note and told to the note's cards; a card
 * gone before the question went is not asked about; a failed question keeps the kit's colors.
 * Boundary: the most lines a question takes, the longest line, the most notes kept, no lines.
 * Hostile: prototype words as notes and texts, markup and look-alike text, a board of many cards
 * wanting their lines inside a frame.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { BridgeError, type NoteRow } from "@notorious/app/plugin";
import { type Later, MAX_RESTING_NOTES, RestingParts } from "../src/restingParts.ts";
import {
  type AskedLine,
  type LineTokens,
  MAX_ASKED_LINES,
  MAX_ASKED_TEXT,
  type ReadTokens,
} from "../src/solveTokens.ts";
import { restingLines } from "../src/solveNotes.ts";

/**
 * The reasons of the promises left rejected with no handler while `run` ran, each caught here, so
 * a test can say a failure that is not the expected one was thrown on and none ends the test.
 */
async function unhandled(run: () => unknown): Promise<unknown[]> {
  const heard: unknown[] = [];
  const listener = (event: PromiseRejectionEvent) => {
    event.preventDefault();
    heard.push(event.reason);
  };
  globalThis.addEventListener("unhandledrejection", listener);
  try {
    await run();
    // A rejection with no handler is told on a later turn.
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    globalThis.removeEventListener("unhandledrejection", listener);
  }
  return heard;
}

/**
 * A store whose questions are noted in `asked` and answered by `answer`, and whose later runs
 * only when `runLater` is called.
 */
function harness(answer: (lines: readonly AskedLine[]) => Promise<LineTokens> = numbered) {
  const asked: { note: string; lines: readonly AskedLine[] }[] = [];
  const waiting: (() => void)[] = [];
  const later: Later = (run) => void waiting.push(run);
  const read: ReadTokens = (note, lines) => {
    asked.push({ note, lines });
    return answer(lines);
  };
  const store = new RestingParts(read, later);
  const runLater = async () => {
    for (const run of waiting.splice(0)) run();
    // The answers settle on the next turns.
    await Promise.resolve();
    await Promise.resolve();
  };
  return { store, asked, waiting, runLater };
}

/**
 * Each line answered with one part over its first character, a number.
 */
function numbered(lines: readonly AskedLine[]): Promise<LineTokens> {
  return Promise.resolve({
    lines: lines.map(({ line }) => ({ line, tokens: [{ from: 0, to: 1, category: "number" }] })),
  });
}

/**
 * Lines numbered from 0 reading `texts`.
 */
function lines(...texts: string[]): AskedLine[] {
  return texts.map((text, line) => ({ line, text }));
}

Deno.test("resting parts: the lines cards want are asked about together, one question a note", async () => {
  const { store, asked, waiting, runLater } = harness();
  const told: string[] = [];
  store.subscribe("n1", () => told.push("n1"));
  store.subscribe("n2", () => told.push("n2"));
  store.want("n1", lines("2 km", "3 km to miles"));
  store.want("n2", lines("1 + 1"));
  store.want("n1", lines("2 km", "4 kg"));
  assertEquals(waiting.length, 1, "one wait for every card wanting lines meanwhile");
  assertEquals(asked, [], "nothing asked before the wait ends");
  assertEquals(store.parts("n1", "2 km"), undefined);
  await runLater();
  assertEquals(asked.map(({ note, lines }) => [note, lines.map((line) => line.text)]), [
    ["n1", ["2 km", "3 km to miles", "4 kg"]],
    ["n2", ["1 + 1"]],
  ]);
  assertEquals(store.parts("n1", "4 kg"), [{ from: 0, to: 1, category: "number" }]);
  assertEquals(store.parts("n2", "2 km"), undefined, "parts are kept by note");
  assertEquals(told, ["n1", "n2"]);
  // Wanted again, known lines are not asked about.
  store.want("n1", lines("2 km", "4 kg"));
  assertEquals(waiting.length, 0);
});

Deno.test("resting parts: a line being asked about is not asked again, and a card gone is not asked", async () => {
  const { store, asked, runLater } = harness();
  const stop = store.subscribe("n1", () => {});
  store.want("n1", lines("2 km"));
  await runLater();
  // A note whose card left the screen before the question went is not asked about.
  const gone = store.subscribe("n2", () => {});
  store.want("n2", lines("1 + 1"));
  gone();
  await runLater();
  assertEquals(asked.map(({ note }) => note), ["n1"]);
  stop();
  store.want("n1", lines("5 m"));
  await runLater();
  assertEquals(asked.length, 1, "no card of n1 is on screen");
  // Asking, a line wanted again waits for the answer already coming.
  let release: (answer: LineTokens) => void = () => {};
  const slow = harness(() => new Promise((settle) => release = settle));
  slow.store.subscribe("n1", () => {});
  slow.store.want("n1", lines("2 km"));
  await slow.runLater();
  slow.store.want("n1", lines("2 km"));
  assertEquals(slow.waiting.length, 0, "not asked again while it is being asked");
  release({ lines: [{ line: 0, tokens: [] }] });
  await Promise.resolve();
  assertEquals(slow.store.parts("n1", "2 km"), []);
});

Deno.test("resting parts: a question that fails keeps each line with no parts, the kit's colors", async () => {
  const { store, runLater } = harness(() => Promise.reject(new BridgeError("the worker failed")));
  let told = 0;
  store.subscribe("n1", () => told++);
  store.want("n1", lines("2 km", "3 km"));
  await runLater();
  assertEquals(store.parts("n1", "2 km"), []);
  assertEquals(told, 1);
  // A line the answer left out keeps no parts too.
  const partial = harness(() => Promise.resolve({ lines: [] }));
  partial.store.subscribe("n1", () => {});
  partial.store.want("n1", lines("2 km"));
  await partial.runLater();
  assertEquals(partial.store.parts("n1", "2 km"), []);
});

Deno.test("resting parts: a question that fails for a reason not the core's is thrown on", async () => {
  const { store, runLater } = harness(() => Promise.reject(new TypeError("a bug in the page")));
  store.subscribe("n1", () => {});
  store.want("n1", lines("2 km"));
  const thrown = await unhandled(runLater);
  assertEquals(thrown.length, 1);
  assert(thrown[0] instanceof TypeError);
});

Deno.test("resting parts: new results let go of a note's lone names and empty lines only", async () => {
  const answer = (asked: readonly AskedLine[]) =>
    Promise.resolve({
      lines: asked.map(({ line, text }) => ({
        line,
        tokens: text === "flights"
          ? [{ from: 0, to: 7, category: "variable" }]
          : text === "half +"
          ? []
          : [{ from: 0, to: 1, category: "number" }],
      })),
    });
  const { store, runLater } = harness(answer);
  store.subscribe("n1", () => {});
  store.subscribe("n2", () => {});
  store.want("n1", lines("flights", "half +", "2 km"));
  store.want("n2", lines("flights"));
  await runLater();
  store.forgetNamed("n1");
  assertEquals(store.parts("n1", "flights"), undefined);
  assertEquals(store.parts("n1", "half +"), undefined);
  assertEquals(store.parts("n1", "2 km"), [{ from: 0, to: 1, category: "number" }]);
  assertEquals(store.parts("n2", "flights")?.length, 1, "another note keeps its own");
  store.forgetNamed("missing");
});

Deno.test("resting parts: boundary: the most lines a question takes, the longest line, no lines", async () => {
  const { store, asked, waiting, runLater } = harness();
  store.subscribe("n1", () => {});
  const many = Array.from({ length: MAX_ASKED_LINES * 2 + 5 }, (_, line) => ({
    line,
    text: `${line} km`,
  }));
  store.want("n1", many);
  await runLater();
  assertEquals(asked.map(({ lines }) => lines.length), [MAX_ASKED_LINES, MAX_ASKED_LINES, 5]);
  asked.length = 0;
  const longest = "1".repeat(MAX_ASKED_TEXT);
  store.want("n1", [{ line: 0, text: longest }, { line: 1, text: `${longest}1` }]);
  await runLater();
  assertEquals(asked[0]?.lines.map((line) => line.text.length), [MAX_ASKED_TEXT]);
  store.want("n1", []);
  assertEquals(waiting.length, 0, "no lines, no question");
});

Deno.test("resting parts: boundary: past the most notes kept, the one asked about longest ago goes", async () => {
  const { store, runLater } = harness();
  for (let note = 0; note <= MAX_RESTING_NOTES; note++) {
    store.subscribe(`n${note}`, () => {});
    store.want(`n${note}`, lines("2 km"));
  }
  await runLater();
  assertEquals(store.notes, MAX_RESTING_NOTES);
  assertEquals(store.parts("n0", "2 km"), undefined, "the oldest went");
  assertEquals(store.parts(`n${MAX_RESTING_NOTES}`, "2 km")?.length, 1);
});

Deno.test("resting parts: hostile: prototype words as notes and texts are kept as any word", async () => {
  await expectPrototypeUntouched(async () => {
    const { store, asked, runLater } = harness();
    for (const word of PROTOTYPE_WORDS) {
      store.subscribe(word, () => {});
      store.want(word, lines(word));
      assertEquals(store.parts(word, word), undefined, `${word} not read from the prototype`);
    }
    await runLater();
    assertEquals(asked.length, PROTOTYPE_WORDS.length);
    for (const word of PROTOTYPE_WORDS) assertEquals(store.parts(word, word)?.length, 1, word);
  });
});

Deno.test("resting parts: hostile: a board of many cards wanting their lines stays inside a frame", async () => {
  const { store, runLater } = harness();
  const started = performance.now();
  for (let note = 0; note < 200; note++) {
    store.subscribe(`n${note}`, () => {});
    store.want(`n${note}`, Array.from({ length: 40 }, (_, line) => ({ line, text: `${line} km` })));
  }
  const took = performance.now() - started;
  assertFasterThan(took, 16, `wanting 8,000 lines took ${took} ms`);
  await runLater();
  assertEquals(store.notes, 200);
});

Deno.test("resting lines: a card asks about its expression lines, at most what a question takes", () => {
  const rows: NoteRow[] = [
    { kind: "heading", text: "Trip" },
    { kind: "line", line: 1, text: "2 km", result: "2.00 km", error: undefined },
    { kind: "text", text: "some words" },
    { kind: "line", line: 3, text: "3 km to miles", result: undefined, error: undefined },
  ];
  assertEquals(restingLines(rows), [
    { line: 1, text: "2 km" },
    { line: 3, text: "3 km to miles" },
  ]);
  const long: NoteRow[] = Array.from({ length: 300 }, (_, line) => ({
    kind: "line",
    line,
    text: `${line} km`,
    result: undefined,
    error: undefined,
  }));
  assertEquals(restingLines(long).length, MAX_ASKED_LINES);
  assertEquals(restingLines([]), []);
});
