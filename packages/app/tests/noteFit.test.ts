/**
 * @module
 * Tests of Fit height to content (#3281, ADR-0087): the notes of the selection, or the one named,
 * stored as one change at the height their cards measured; a locked note left as it is and said
 * so; a selection with no note fitting nothing and saying so; the handler offered only with
 * something to fit; and prototype names and hostile ids taken for no note.
 */
import { messageText } from "../src/boardMessage.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { FitPlan, Reshape, SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { fitNoteHeights, fitNoteHeightsSafely, type NoteFit } from "../src/noteFit.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * The notes of a board with their measured heights; "locked" is locked in place.
 */
const MEASURED: Readonly<Record<string, number>> = Object.freeze({
  n1: 120,
  n2: 300,
  locked: 90,
  held: 80,
  folded: 70,
  fresh: 60,
});

/**
 * A note as the board holds it, locked in place or not.
 */
function note(id: string, locked: boolean): SceneBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 0,
    w: 200,
    h: 400,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * A plan with the counts it left alone, over the board above: "held" is held by someone else,
 * "folded" is folded and "fresh" has no measured card.
 */
function planOf(
  ids: readonly string[],
  options: { readOnly?: boolean; editing?: boolean } = {},
): FitPlan {
  const counts = { locked: 0, held: 0, folded: 0, unmeasured: 0 };
  const changes: Reshape[] = [];
  for (const id of options.readOnly === true ? [] : ids) {
    if (!Object.hasOwn(MEASURED, id)) continue;
    if (id === "held") counts.held++;
    else if (id === "folded") counts.folded++;
    else if (id === "fresh") counts.unmeasured++;
    else changes.push({ id, x: 0, y: 0, w: 200, h: MEASURED[id] ?? 0 });
  }
  return { changes, readOnly: options.readOnly === true, ...counts };
}

/**
 * A fit over the board above, recording what it runs and says.
 */
function recorder(
  selection: readonly string[],
  options: { accepts?: boolean; readOnly?: boolean; editing?: boolean } = {},
) {
  const runs: (readonly Reshape[])[] = [];
  const said: string[] = [];
  const fit: NoteFit = {
    selection,
    editing: () => options.editing === true,
    block: (id) => Object.hasOwn(MEASURED, id) ? note(id, id === "locked") : undefined,
    plan: (ids) => planOf(ids, options),
    run: (changes) => {
      runs.push(changes);
      return Promise.resolve(options.accepts !== false);
    },
    say: (message) => void said.push(messageText(message)),
  };
  return { fit, runs, said };
}

Deno.test("fit height: the selected notes are stored at their measured heights, as one change", async () => {
  const { fit, runs, said } = recorder(["n1", "n2"]);
  assert(await fitNoteHeights(fit));
  assertEquals(runs.length, 1, "one change is one undo step");
  assertEquals(runs[0]?.map((change) => [change.id, change.h]), [["n1", 120], ["n2", 300]]);
  assertEquals(said, []);
});

Deno.test("fit height: an empty note is fitted to what its card measured", async () => {
  const empty = recorder(["n1"]);
  assert(await fitNoteHeights(empty.fit));
  assertEquals(empty.runs[0]?.[0]?.h, 120);
});

Deno.test("fit height: a note named by id is fitted in place of the selection", async () => {
  const { fit, runs } = recorder(["n1"]);
  assert(await fitNoteHeights(fit, "n2"));
  assertEquals(runs[0]?.map((change) => change.id), ["n2"]);
});

Deno.test("fit height: a locked note stays as it is, and the screen says so", async () => {
  const mixed = recorder(["n1", "locked"]);
  assert(await fitNoteHeights(mixed.fit));
  assertEquals(mixed.runs[0]?.map((change) => change.id), ["n1"]);
  assertEquals(mixed.said.length, 1, "one line, not two that overwrite each other");
  assert(mixed.said[0]?.includes("locked"), "it names the locked note");
  const only = recorder(["locked"]);
  assertEquals(await fitNoteHeights(only.fit), false);
  assertEquals(only.runs, []);
  assertEquals(only.said.length, 1, "the hint says how to unlock it");
});

Deno.test("fit height: no selection or no note fits nothing and says so", async () => {
  const none = recorder([]);
  assertEquals(await fitNoteHeights(none.fit), false);
  assertEquals(none.said, ["Select a note to fit its height to its content"]);
  const sticky = recorder(["sticky-1"]);
  assertEquals(await fitNoteHeights(sticky.fit), false);
  assertEquals(sticky.runs, []);
  assertEquals(sticky.said, ["Select a note to fit its height to its content"]);
});

Deno.test("fit height: a board that refuses the change is reported as false", async () => {
  const refused = recorder(["n1"], { accepts: false });
  assertEquals(await fitNoteHeights(refused.fit), false);
});

Deno.test("fit height: prototype names and hostile ids are no notes", async () => {
  const odd = recorder([...PROTOTYPE_WORDS, "<script>", "\u202Eevil"]);
  assertEquals(await fitNoteHeights(odd.fit), false);
  assertEquals(odd.runs, []);
});

Deno.test("fit height: each thing left alone is said for its real reason", async () => {
  const cases: [readonly string[], { readOnly?: boolean }, string][] = [
    [["held"], {}, "Someone else is holding that note, so its height was left as it is"],
    [["folded"], {}, "Unfold a folded note to fit its height"],
    [["fresh"], {}, "That note is still being drawn. Try again in a moment"],
    [["n1"], { readOnly: true }, "This board is read only, so no height can be changed"],
  ];
  for (const [selection, options, words] of cases) {
    const { fit, runs, said } = recorder(selection, options);
    assertEquals(await fitNoteHeights(fit), false, selection.join());
    assertEquals(runs, []);
    assertEquals(said, [words], selection.join());
  }
  // Some fitted and some left alone: it fits and says so, once, whatever was left alone.
  const left =
    "Some notes were left as they are: locked, folded, held by someone else or still being drawn";
  for (const other of ["folded", "held", "fresh", "locked"]) {
    const mixed = recorder(["n1", other]);
    assert(await fitNoteHeights(mixed.fit), other);
    assertEquals(mixed.said, [left], other);
  }
  // Locked and unmeasured together with a fitted one: still one line, which names both.
  const everything = recorder(["n1", "locked", "fresh"]);
  assert(await fitNoteHeights(everything.fit));
  assertEquals(everything.said, [left]);
});

Deno.test("fit height: a note being edited is not fitted, since its card measures unstored text", async () => {
  const { fit, runs, said } = recorder(["n1"], { editing: true });
  assertEquals(await fitNoteHeights(fit), false);
  assertEquals(runs, []);
  assertEquals(said, ["Finish editing the note to fit its height"]);
});

Deno.test("fit height: several notes are one run, so one undo step", async () => {
  const { fit, runs } = recorder(["n1", "n2", "locked", "folded"]);
  assert(await fitNoteHeights(fit));
  assertEquals(runs.length, 1);
  assertEquals(runs[0]?.length, 2);
});

Deno.test("fault injection: a run that rejects reaches the page's watchdog and nothing is left unhandled", async () => {
  const { fit } = recorder(["n1"]);
  const failing: NoteFit = { ...fit, run: () => Promise.reject(new Error("the run broke")) };
  const reported: unknown[] = [];
  await fitNoteHeightsSafely(failing, undefined, (error) => void reported.push(error));
  assertEquals(reported.length, 1);
  assertEquals(reported[0] instanceof Error && reported[0].message, "the run broke");
  // A fit that works reports nothing.
  await fitNoteHeightsSafely(fit, undefined, (error) => void reported.push(error));
  assertEquals(reported.length, 1);
});

Deno.test("fit height: the handler is offered with a selection or a named note, and runs the port", () => {
  const recording = recordingPort({ selection: ["n1"] });
  const fitted: (string | undefined)[] = [];
  const commands = new PageCommands({
    ...recording.port,
    fitNoteHeight: (id) => void fitted.push(id),
  });
  assert(commands.available("app.note.fit_height", {}));
  commands.run("app.note.fit_height", {});
  commands.run("app.note.fit_height", { id: "n2" });
  assertEquals(fitted, [undefined, "n2"]);
  // Nothing selected and none named, or a port that cannot fit: not offered.
  const empty = recordingPort({ selection: [] });
  assertEquals(
    new PageCommands({ ...empty.port, fitNoteHeight: () => {} }).available(
      "app.note.fit_height",
      {},
    ),
    false,
  );
  assert(
    new PageCommands({ ...empty.port, fitNoteHeight: () => {} }).available("app.note.fit_height", {
      id: "n1",
    }),
  );
  assertEquals(new PageCommands(recording.port).available("app.note.fit_height", {}), false);
});
