/**
 * @module
 * The Solve plugin's part of notes (`solveNotes.ts`, `noteEditing.ts`, #1544): a note at rest asks
 * the core for Solve's parts of its expression lines, for its board, and is colored by them; one
 * store serves each board's call; an edit draws each line's result while the line reads as worked
 * out, asks about the lines on screen once, draws again when parts or a new answer come and stops
 * when its field is gone; with no way to reach the core it draws the results it has and asks
 * nothing. Boundary: a note with no rows, a call that fails. Hostile: prototype words as notes and
 * texts, a core answer that does not read, a field closed before the answer came.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { CORE_METHOD_TABLE, type CoreMethodName, type CoreMethodReply } from "@notorious/protocol";
import { check, type Schema } from "@notorious/validation";
import { type BoardCall, BridgeError, type NoteRow } from "@notorious/app/plugin";
import type { ScreenLine } from "@notorious/app/noteEditor";
import { SOLVE_NOTES } from "../src/solveNotes.ts";
import { LiveResults, SOLVE_NOTE_EDITOR, solveNoteLines } from "../src/noteEditing.ts";
import { SOLVE_PAGE } from "../src/solvePage.ts";

/**
 * A board call whose calls are noted in `calls` and answered by `answer`, read through the Core
 * API's schemas as the bridge reads them.
 */
function fakeCall(answer: (method: string, params: Record<string, unknown>) => Promise<unknown>) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const call: BoardCall = {
    board: "b1",
    call: async <Name extends CoreMethodName>(
      method: Name,
      params: Record<string, unknown>,
    ): Promise<CoreMethodReply<Name>> => {
      calls.push({ method, params });
      const schema: Schema<CoreMethodReply<Name>> = CORE_METHOD_TABLE[method].reply;
      const read = check(schema, await answer(method, params), method);
      if (!read.ok) throw new BridgeError(`the core answered ${method} with something unreadable`);
      return read.value;
    },
  };
  return { call, calls };
}

/**
 * Each line asked about answered with one part over its first character, a number.
 */
function numbered(_method: string, params: Record<string, unknown>): Promise<unknown> {
  const lines: unknown = params["lines"];
  const asked = Array.isArray(lines) ? lines : [];
  return Promise.resolve({
    lines: asked.map((_, index) => ({
      line: index,
      tokens: [{ from: 0, to: 1, category: "number" }],
    })),
  });
}

/**
 * An expression row of a card.
 */
function line(at: number, text: string): NoteRow {
  return { kind: "line", line: at, text, result: undefined, error: undefined };
}

/**
 * Lets the store's wait and the answers settle.
 */
async function settled(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 80));
}

Deno.test("solve notes: the page part adds to notes and owns no command", () => {
  assertEquals(SOLVE_PAGE.plugin, "solve");
  assertEquals(SOLVE_PAGE.commands.commands, []);
  assertStrictEquals(SOLVE_PAGE.note, SOLVE_NOTES);
});

Deno.test("solve notes: a card at rest asks for its board and is colored by Solve's parts", async () => {
  const { call, calls } = fakeCall(numbered);
  const store = SOLVE_NOTES.resting(call);
  assertStrictEquals(SOLVE_NOTES.resting(call), store, "one store for each board's call");
  assert(SOLVE_NOTES.resting(fakeCall(numbered).call) !== store, "another board has its own");
  let heard = 0;
  const stop = store.subscribe("n1", () => heard++);
  assertEquals(store.colors("n1", "2 km"), undefined, "the kit's colors until Solve answers");
  store.want("n1", [{ kind: "heading", text: "Trip" }, line(1, "2 km"), line(2, "3 km")]);
  await settled();
  assertEquals(calls.map((one) => one.method), ["solve.tokens"]);
  assertEquals(calls[0]?.params["board"], "b1");
  assertEquals(calls[0]?.params["note"], "n1");
  assertEquals(heard, 1);
  assertEquals(store.colors("n1", "2 km"), [{ from: 0, to: 1, color: "number" }]);
  store.forgetNamed("n1");
  stop();
});

Deno.test("solve notes: boundary: no rows asks nothing, and a failed call keeps the kit's colors", async () => {
  const { call, calls } = fakeCall(() => Promise.reject(new BridgeError("the worker failed")));
  const store = SOLVE_NOTES.resting(call);
  const stop = store.subscribe("n1", () => {});
  store.want("n1", []);
  await settled();
  assertEquals(calls.length, 0);
  store.want("n1", [line(0, "2 km")]);
  await settled();
  assertEquals(store.colors("n1", "2 km"), undefined);
  stop();
});

Deno.test("solve notes: hostile: an answer that does not read keeps the kit's colors", async () => {
  const { call } = fakeCall(() => Promise.resolve({ lines: "everything" }));
  const store = SOLVE_NOTES.resting(call);
  const stop = store.subscribe("n1", () => {});
  store.want("n1", [line(0, "2 km")]);
  await settled();
  assertEquals(store.colors("n1", "2 km"), undefined);
  stop();
});

Deno.test("solve notes: hostile: prototype words as notes and texts are asked about as words", async () => {
  await expectPrototypeUntouched(async () => {
    const { call, calls } = fakeCall(numbered);
    const store = SOLVE_NOTES.resting(call);
    const stops = PROTOTYPE_WORDS.map((word) => store.subscribe(word, () => {}));
    for (const word of PROTOTYPE_WORDS) store.want(word, [line(0, `${word} = 1`)]);
    await settled();
    assertEquals(calls.length, PROTOTYPE_WORDS.length);
    for (const stop of stops) stop();
  });
});

/**
 * The lines of a note reading `text`, all on screen.
 */
function screenOf(text: string): ScreenLine[] {
  let from = 0;
  return text.split("\n").map((line, index) => {
    const screen = { from, text: line, number: index + 1 };
    from += line.length + 1;
    return screen;
  });
}

Deno.test("solve editing: each line's result while it reads as worked out, Solve's colors once asked", async () => {
  const text = "a = 2 * 3\nsome words\nb = a + 1";
  const live = new LiveResults(text, [
    { line: 0, text: "6", error: false },
    { line: 2, text: "7", error: false },
  ]);
  // Every line asked about comes back as a name over its first character.
  const asked: string[][] = [];
  let redrawn = 0;
  const lines = solveNoteLines(live, (wanted) => {
    asked.push(wanted.map((one) => one.text));
    return Promise.resolve({
      lines: wanted.map((one) => ({
        line: one.line,
        tokens: [{ from: 0, to: 1, category: "variable" }],
      })),
    });
  })(() => redrawn++);
  // A result sits beside a line only while it reads as worked out.
  assert(lines.answer(0, "a = 2 * 3") !== undefined);
  assertEquals(lines.answer(0, "a = 2 * 4"), undefined, "a changed line drops its result");
  assertEquals(lines.answer(1, "some words"), undefined);
  // The lines on screen are asked about once, however often they are drawn.
  lines.shown?.(screenOf(text));
  lines.shown?.(screenOf(text));
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(asked, [["a = 2 * 3", "b = a + 1"]], "the expressions on screen, asked once");
  assertEquals(redrawn, 1);
  assertEquals(lines.colorsOf("a = 2 * 3")[0], { from: 0, to: 1, color: "variable" });
  // A new answer draws again, until the field is gone.
  live.update(text, [{ line: 0, text: "8", error: false }]);
  assertEquals(redrawn, 2, "a new answer draws again");
  lines.close?.();
  live.update(text, []);
  assertEquals(redrawn, 2, "a field gone draws nothing more");
});

Deno.test("solve editing: hostile: an answer after the field closed draws nothing, a failed ask keeps the kit's", async () => {
  const live = new LiveResults("1 + 1", []);
  let redrawn = 0;
  const lines = solveNoteLines(live, () => Promise.reject(new BridgeError("the core is gone")))(
    () => redrawn++,
  );
  lines.shown?.(screenOf("1 + 1"));
  lines.close?.();
  await Promise.resolve();
  await Promise.resolve();
  assertEquals(redrawn, 0);
  assert(lines.colorsOf("1 + 1").length > 0, "the kit's colors");
});

Deno.test("solve editing: with no way to reach the core the results are drawn and nothing is asked", () => {
  const session = SOLVE_NOTE_EDITOR.open({
    note: "n1",
    text: "2 * 3",
    results: [{ line: 0, text: "6", error: false }],
    call: null,
  });
  assertEquals(session.extension, []);
  const lines = session.lines(() => {});
  assert(lines.answer(0, "2 * 3") !== undefined);
  lines.shown?.(screenOf("2 * 3"));
  lines.close?.();
});

Deno.test("solve editing: an edit asks for its own note on its board, and takes new answers", async () => {
  const { call, calls } = fakeCall(numbered);
  const session = SOLVE_NOTE_EDITOR.open({ note: "n9", text: "1 + 1", results: [], call });
  const lines = session.lines(() => {});
  assertEquals(lines.answer(0, "1 + 1"), undefined);
  session.update("1 + 1", [{ line: 0, text: "2", error: false }]);
  assert(lines.answer(0, "1 + 1") !== undefined);
  lines.shown?.(screenOf("1 + 1"));
  await settled();
  assertEquals(calls.map((one) => [one.method, one.params["board"], one.params["note"]]), [
    ["solve.tokens", "b1", "n9"],
  ]);
  lines.close?.();
});
