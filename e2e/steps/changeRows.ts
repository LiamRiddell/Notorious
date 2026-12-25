/**
 * @module
 * The steps of the scenarios about the rows for what changed (#4328): a change row, a writer's line
 * and the return pill, seen, heard and used on the app's page.
 */
import { assert, assertEquals, assertNotEquals, assertStringIncludes } from "@std/assert";
import { type DrawnRow, type ListWidth, PageChangeRows } from "../hands/changeRows.ts";
import { numberAt, type StepTable, textAt } from "../runner/steps.ts";
import type { World } from "../runner/world.ts";

/**
 * The row most scenarios are about: the agent Research changed the sticky "Book flights".
 */
const ROW: DrawnRow = {
  name: "Book flights",
  writer: { name: "Research", tone: "violet", icon: "bot" },
  did: "Changed",
  time: "02:14",
  undo: { label: "Undo" },
};

/**
 * Why the Undo of a row is not available.
 */
const REASON = "Sam changed this block since";

/**
 * Ten stickies of a trip's board, in the order of their rows.
 */
const TEN_NAMES = [
  "Book flights",
  "Hotel near the station",
  "Pack the chargers",
  "Compare rail passes",
  "Museum tickets",
  "Dinner on Friday",
  "Travel insurance",
  "Airport transfer",
  "Budget",
  "Ideas for Sunday",
];

/**
 * A first line of exactly 300 characters.
 */
const LONG_NAME =
  "Ask the hotel whether the late arrival on Friday night costs anything extra, and "
    .repeat(4).slice(0, 299) + ".";

/**
 * The writer whose name is longer than the board's side panel has room for.
 */
const LONG_WRITER = "Alexandria Konstantinopoulou of Thessaloniki";

/**
 * Fails unless each of `words` is on screen whole.
 */
async function seesAll(world: World, words: readonly string[]): Promise<void> {
  const seen = await world.hands(PageChangeRows).seen();
  for (const word of words) assert(seen.includes(word), `"${word}" is not in ${seen.join(" | ")}`);
}

/**
 * Opens the app and puts a list of `rows` on its page, `width` wide.
 */
async function showsRows(
  world: World,
  rows: readonly DrawnRow[],
  width?: ListWidth,
): Promise<void> {
  await world.makeVault();
  await world.hands(PageChangeRows).drawsRows(rows, width);
}

/**
 * Adds to `steps` what a person sees and does on the rows for what changed.
 */
export function changeRowsSteps(steps: StepTable<World>): void {
  rowSteps(steps);
  keyboardSteps(steps);
  writerLineSteps(steps);
  returnPillSteps(steps);
  longNameSteps(steps);
  shortListSteps(steps);
}

/**
 * Adds the steps about what a row says.
 */
function rowSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a change row for the sticky {string}, changed by {string} at {word}",
    async (world, args) => {
      const writer = { ...ROW.writer, name: textAt(args, 1) };
      await showsRows(world, [{ ...ROW, name: textAt(args, 0), writer, time: textAt(args, 2) }]);
    },
  );
  steps.defineStep("I see {string}, {string}, {string} and {string}", async (world, args) => {
    await seesAll(world, [0, 1, 2, 3].map((at) => textAt(args, at)));
  });
  // One row is one item of the list, whose one button is named by all four facts.
  steps.defineStep("a screen reader reads them as one row", async (world) => {
    const rows = world.hands(PageChangeRows);
    assertEquals(await rows.spoken("listitem"), 1);
    assertEquals(await rows.spoken("button", "Book flights Research Changed 02:14"), 1);
  });
  // A change that was put back has nothing left to undo, so its row has no Undo.
  steps.defineStep("a change row that was put back", async (world) => {
    const { undo: _, ...row } = ROW;
    await showsRows(world, [{ ...row, putBack: "Put back" }]);
  });
  steps.defineStep("it says {string}", async (world, args) => {
    const words = textAt(args, 0);
    await seesAll(world, [words]);
    const name = `Book flights Research Changed 02:14 ${words}`;
    assertEquals(await world.hands(PageChangeRows).spoken("button", name), 1);
  });
}

/**
 * Adds the steps about the keyboard on the rows.
 */
function keyboardSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a change row whose Undo is not available because Sam changed the block since",
    async (world) => {
      await showsRows(world, [{ ...ROW, undo: { label: "Undo", unavailable: REASON } }]);
    },
  );
  steps.defineStep(
    "I move focus to its Undo",
    async (world) => await world.hands(PageChangeRows).tabsTo("Undo"),
  );
  // The reason is read on the row with the eyes, and heard with the button that has the focus.
  steps.defineStep("I read the reason", async (world) => {
    await seesAll(world, [REASON]);
    const focus = await world.hands(PageChangeRows).focus();
    assertEquals(focus.words, "Undo");
    assertStringIncludes(focus.description, REASON);
  });
  // The person comes to the list with Tab, which stops at its first row.
  steps.defineStep("ten change rows with focus on the first", async (world) => {
    await showsRows(world, TEN_NAMES.map((name) => ({ ...ROW, name })));
    const rows = world.hands(PageChangeRows);
    await rows.presses("Tab");
    assertEquals(await rows.spoken("listitem"), 10);
    assertEquals((await rows.focus()).row, 1);
  });
  steps.defineStep("I press Down twice", async (world) => {
    await world.hands(PageChangeRows).presses("ArrowDown");
    await world.hands(PageChangeRows).presses("ArrowDown");
  });
  steps.defineStep("focus is on the third row", async (world) => {
    const focus = await world.hands(PageChangeRows).focus();
    assertEquals(focus.row, 3);
    assertStringIncludes(focus.words, "Pack the chargers");
  });
}

/**
 * Adds the steps about a writer's line.
 */
function writerLineSteps(steps: StepTable<World>): void {
  steps.defineStep("a writer line for {string} with {int} changes", async (world, args) => {
    await world.makeVault();
    await world.hands(PageChangeRows).drawsWriterLine({
      writer: { ...ROW.writer, name: textAt(args, 0) },
      count: `${numberAt(args, 1)} changes`,
      undoAll: "Undo all",
    });
  });
  steps.defineStep("I see {string}, {string} and one Undo all button", async (world, args) => {
    await seesAll(world, [textAt(args, 0), textAt(args, 1), "Undo all"]);
    const line = world.hands(PageChangeRows);
    assertEquals(await line.spoken("button", "Undo all"), 1);
    assertEquals(await line.spoken("button"), 1);
  });
}

/**
 * Adds the steps about the return pill.
 */
function returnPillSteps(steps: StepTable<World>): void {
  steps.defineStep("a return pill that says {string}", async (world, args) => {
    await world.makeVault();
    const text = textAt(args, 0);
    await world.hands(PageChangeRows).drawsReturnPill({
      text,
      openLabel: "Show",
      closeLabel: "Close",
      before: "Board",
    });
    await seesAll(world, [text, "Show"]);
  });
  steps.defineStep(
    "I press its close button",
    async (world) => await world.hands(PageChangeRows).pressesButton("Close"),
  );
  steps.defineStep("the pill is gone and focus is back where it was", async (world) => {
    const pill = world.hands(PageChangeRows);
    assertEquals(await pill.seen(), ["Board"]);
    assertEquals(await pill.spoken("button"), 1);
    assertEquals(pill.focusBefore().words, "Board");
    assertEquals(await pill.focus(), pill.focusBefore());
  });
}

/**
 * Adds the steps about a name too long for its row.
 */
function longNameSteps(steps: StepTable<World>): void {
  steps.defineStep(
    "a change row for a sticky whose first line is 300 characters",
    async (world) => {
      assertEquals(LONG_NAME.length, 300);
      await showsRows(world, [{ ...ROW, name: LONG_NAME }]);
    },
  );
  steps.defineStep(
    "the row is cut with an ellipsis and its whole name is readable",
    async (world) => {
      const rows = world.hands(PageChangeRows);
      assertEquals(await rows.cutFault(LONG_NAME), "");
      await seesAll(world, ["Research", "Changed", "02:14"]);
      await rows.presses("Tab");
      assertNotEquals((await rows.focus()).row, 0);
      assertEquals(await rows.tooltip(), [LONG_NAME]);
      assertEquals(await rows.spoken("button", `${LONG_NAME} Research Changed 02:14`), 1);
    },
  );
}

/**
 * Fails unless the one row has its Undo, which shows only with the pointer or the focus on the row.
 */
async function hasUndo(world: World): Promise<void> {
  assertEquals(await world.hands(PageChangeRows).spoken("button", "Undo"), 1);
}

/**
 * Adds the steps about a list that stays short: who, what and when on one line, and the mark of a
 * reason (#4415).
 */
function shortListSteps(steps: StepTable<World>): void {
  const moved = (name: string, writer: string, time: string): DrawnRow => ({
    ...ROW,
    name,
    writer: { name: writer, tone: "green" },
    did: "Moved",
    time,
  });
  steps.defineStep(
    "a change row for the sticky {string}, moved by {string} at {word}, with an Undo",
    async (world, args) => {
      await showsRows(world, [moved(textAt(args, 0), textAt(args, 1), textAt(args, 2))]);
      await hasUndo(world);
    },
  );
  steps.defineStep(
    "a change row as wide as the side panel's list, moved by {string} at {word}, with an Undo",
    async (world, args) => {
      await showsRows(world, [moved(ROW.name, textAt(args, 0), textAt(args, 1))], "panel");
      await hasUndo(world);
    },
  );
  // A name that is cut is on the line too, so each of them must also be whole.
  steps.defineStep("{string}, {string} and {string} are on one line", async (world, args) => {
    const words = [0, 1, 2].map((at) => textAt(args, at));
    assertEquals(await world.hands(PageChangeRows).lineFault(words), "");
    await seesAll(world, words);
  });
  steps.defineStep("the writer's name is cut with an ellipsis", async (world) => {
    assertEquals(await world.hands(PageChangeRows).cutFault(LONG_WRITER), "");
  });
  steps.defineStep(
    "{string} and {string} are whole on the same line as the name",
    async (world, args) => {
      const words = [textAt(args, 0), textAt(args, 1)];
      assertEquals(await world.hands(PageChangeRows).lineFault([LONG_WRITER, ...words]), "");
      await seesAll(world, words);
    },
  );
  steps.defineStep(
    "a writer line whose Undo all is not available, with a reason of more than one line",
    async (world) => {
      await world.makeVault();
      await world.hands(PageChangeRows).drawsWriterLine({
        writer: ROW.writer,
        count: "23 changes",
        undoAll: "Undo all",
        unavailable: "Sam changed these blocks since",
      });
    },
  );
  steps.defineStep(
    "the reason's mark is level with the first line of the reason",
    async (world) => assertEquals(await world.hands(PageChangeRows).markFault(), ""),
  );
}
