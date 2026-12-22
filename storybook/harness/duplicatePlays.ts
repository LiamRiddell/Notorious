/// <reference lib="dom" />
/**
 * @module
 * Play steps for duplicating (#192): Ctrl+D on a frame copies it with both its stickies and the
 * connector between them and selects the copy; Alt and Right three times builds a row of four;
 * Ctrl+D after moving a copy goes as far again; an Alt drag leaves the original and drops a copy
 * that one Ctrl+Z takes back, and letting Alt go mid-drag turns it back into a move.
 */
import type { SceneBlock } from "@notorious/canvas";
import type { ConnectorTarget } from "@notorious/model/blocks";
import { DUPLICATE_GAP } from "@notorious/model/fragment";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, dragOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The blocks whose text is `text`, left to right: on the copies board, the stickies.
 */
function stickiesReading(state: HarnessState, text: string): SceneBlock[] {
  return state.blocks().filter((block) => block.text === text)
    .sort((left, right) => left.x - right.x);
}

/**
 * Selects `ids` and waits for the board to show it.
 */
async function selectOnly(
  state: HarnessState,
  ids: readonly string[],
): Promise<void> {
  state.select(ids);
  await animationFrames(3);
  expectSameList(state.selection(), ids, "the selection");
}

/**
 * Ctrl+D on the Plan frame: a copy of the frame to its right with a copy of each sticky inside
 * it and a connector between those copies, the copy of the frame selected.
 */
export async function duplicateFrameWithContents(): Promise<void> {
  const state = await settledHarness();
  const before = state.blocks().length;
  await selectOnly(state, ["frame-plan"]);
  await pressKey("d", { ctrlKey: true });
  await waitUntil(
    () => state.blocks().length === before + 3,
    "the frame and its stickies copied",
  );
  // Find the frame's copy and check it sits one gap to the right of the original.
  const frames = state.blocks().filter((block) => block.title === "Plan");
  const copy = expectDefined(
    frames.find((block) => block.id !== "frame-plan"),
    "the copy",
  );
  expectSameList(
    [copy.title, copy.x, copy.y],
    ["Plan", 640 + DUPLICATE_GAP, 0],
    "the frame's copy",
  );
  // The copy holds a copy of each sticky, joined by one new connector.
  const inside = state.blocks().filter((block) => block.parent === copy.id);
  expectSameList(inside.map((block) => block.text).sort(), [
    "Flights",
    "Hotels",
  ], "inside it");
  const lines = state.connectors().filter((line) => line.id !== "line-plan");
  expectEqual(lines.length, 1, "one new connector");
  const ends = new Set(inside.map((block) => block.id));
  const copied = (end: ConnectorTarget) => typeof end === "string" && ends.has(end);
  expectTrue(
    lines.every((line) => copied(line.from) && copied(line.to)),
    "between the copies",
  );
  expectSameList(state.selection(), [copy.id], "the copy selected");
}

/**
 * Alt and Right three times on the lone sticky: a row of four, 40 units apart, the last copy
 * selected and no connector added.
 */
export async function altRightMakesARow(): Promise<void> {
  const state = await settledHarness();
  const lines = state.connectors().length;
  await selectOnly(state, ["sticky-lone"]);
  for (let press = 1; press <= 3; press++) {
    await pressKey("ArrowRight", { altKey: true });
    await waitUntil(
      () => stickiesReading(state, "Budget").length === press + 1,
      `copy ${press}`,
    );
  }
  const row = stickiesReading(state, "Budget");
  expectSameList(
    row.map((block) => block.x),
    [0, 240, 480, 720],
    "a row 40 units apart",
  );
  expectTrue(row.every((block) => block.y === 420), "all on one line");
  expectSameList(
    state.selection(),
    [expectDefined(row.at(-1), "the last").id],
    "the last copy",
  );
  expectEqual(state.connectors().length, lines, "no connector added");
}

/**
 * Ctrl+D, the copy dragged 100 down, Ctrl+D: the third sticky is 100 below the second.
 */
export async function duplicateRepeatsTheOffset(): Promise<void> {
  const state = await settledHarness();
  await selectOnly(state, ["sticky-lone"]);
  await pressKey("d", { ctrlKey: true });
  await waitUntil(
    () => stickiesReading(state, "Budget").length === 2,
    "the first copy",
  );
  const second = expectDefined(stickiesReading(state, "Budget")[1], "the copy");
  const from = expectDefined(
    state.blockOnScreen(second.id),
    "the copy on screen",
  );
  const zoom = state.camera().zoom;
  // Ctrl held once the button is down turns snapping off, so the copy moves exactly 100.
  await dragOnCanvas(
    state.canvas,
    from,
    { x: from.x, y: from.y + 100 * zoom },
    {
      ctrlKey: true,
    },
  );
  await waitUntil(
    () => state.block(second.id)?.y === 520,
    "the copy 100 lower",
  );
  await pressKey("d", { ctrlKey: true });
  await waitUntil(
    () => stickiesReading(state, "Budget").length === 3,
    "the second copy",
  );
  const third = expectDefined(stickiesReading(state, "Budget")[2], "the third");
  expectEqual(third.y - 520, 100, "the third 100 below the second");
}

/**
 * An Alt drag of the lone sticky: the original stays, a copy lands at the drop, and one Ctrl+Z
 * takes the copy back.
 */
export async function altDragDropsACopy(): Promise<void> {
  const state = await settledHarness();
  const from = expectDefined(
    state.blockOnScreen("sticky-lone"),
    "the sticky on screen",
  );
  const zoom = state.camera().zoom;
  // Alt held through the drag leaves the original and drops a copy 400 units to the right.
  await dragOnCanvas(
    state.canvas,
    from,
    { x: from.x + 400 * zoom, y: from.y },
    { altKey: true },
  );
  await waitUntil(
    () => stickiesReading(state, "Budget").length === 2,
    "a copy dropped",
  );
  // The original stays put, and the copy is where it landed and selected.
  const [original, copy] = stickiesReading(state, "Budget");
  expectEqual(original?.id, "sticky-lone", "the original left of the copy");
  expectSameList(
    [original?.x, original?.y],
    [0, 420],
    "the original where it was",
  );
  expectTrue((copy?.x ?? 0) > 300, "the copy where it was dropped");
  expectSameList(
    state.selection(),
    [expectDefined(copy, "the copy").id],
    "the copy selected",
  );
  // One undo takes the whole copy back.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => stickiesReading(state, "Budget").length === 1,
    "one undo",
  );
}

/**
 * Alt held for the first half of a drag and let go for the second: no copy, the sticky moved.
 */
export async function altLetGoMidDragMoves(): Promise<void> {
  const state = await settledHarness();
  const from = expectDefined(
    state.blockOnScreen("sticky-lone"),
    "the sticky on screen",
  );
  const zoom = state.camera().zoom;
  await dragOnCanvas(
    state.canvas,
    from,
    { x: from.x + 400 * zoom, y: from.y },
    {
      altKey: (step) => step < 4,
    },
  );
  await waitUntil(
    () => (state.block("sticky-lone")?.x ?? 0) > 300,
    "the sticky moved",
  );
  expectEqual(stickiesReading(state, "Budget").length, 1, "no copy");
}
