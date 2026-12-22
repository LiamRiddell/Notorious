/// <reference lib="dom" />
/**
 * @module
 * Collapsing a frame collapses its contents (#3511): the frame Sprint is folded, as another writer
 * would through `board.block.collapse`, and the three stickies it holds are put away by the scene
 * while every stored position stays as it was; expanding brings them back; a block another writer
 * adds to the collapsed frame is put away too, and one that leaves it is shown.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { runsSince } from "./toolbarPlays.ts";

const FRAME = "frame-sprint";
const CONTENTS = ["sticky-one", "sticky-two", "sticky-three"];

/**
 * Where each of the ids is stored: its position as the board holds it.
 */
function places(state: HarnessState, ids: readonly string[]): string[] {
  return ids.map((id) => {
    const block = state.block(id);
    return `${id}:${block?.x},${block?.y},${block?.w},${block?.h}`;
  });
}

/**
 * Folds or unfolds the frame as another writer.
 */
function fold(state: HarnessState, collapse: boolean): void {
  const command = collapse ? "board.block.collapse" : "board.block.expand";
  expectTrue(state.remote([{ command, input: { ids: [FRAME] } }]), `${command} ran`);
}

/**
 * Collapse puts the contents away and leaves their places, expand brings them back, and a block
 * that moves in or out while the frame is collapsed is put away or shown with it.
 */
export async function frameCollapseHidesContents(): Promise<void> {
  const state = await settledHarness();
  const before = places(state, [FRAME, ...CONTENTS]);
  for (const id of CONTENTS) {
    expectTrue(!state.concealed(id), `${id} is shown while the frame is open`);
  }
  fold(state, true);
  await waitUntil(() => state.block(FRAME)?.collapsed === true, "the frame is collapsed");
  for (const id of CONTENTS) {
    await waitUntil(() => state.concealed(id), `${id} is put away with the collapsed frame`);
  }
  await animationFrames(4);
  expectSameList(places(state, [FRAME, ...CONTENTS]), before, "collapsing moves nothing stored");
  fold(state, false);
  await waitUntil(() => state.block(FRAME)?.collapsed !== true, "the frame is expanded");
  for (const id of CONTENTS) {
    await waitUntil(() => !state.concealed(id), `${id} is shown again with the open frame`);
  }
  expectSameList(places(state, [FRAME, ...CONTENTS]), before, "expanding moves nothing stored");
}

/**
 * A collapsed frame is left collapsed, as a person leaves it: its strip says "Content collapsed"
 * beside a chevron, its contents are put away and not drawn, and nothing stored moved. The end
 * state is the picture (#3558).
 */
export async function frameCollapsedShowsItsStrip(): Promise<void> {
  const state = await settledHarness();
  // Bring the frame's start into view, so the strip's chevron and words are not cut by the edge.
  const frame = expectDefined(state.block(FRAME), "the frame");
  state.setCamera({ x: frame.x - 80, y: frame.y - 80, zoom: 1 });
  await state.settled();
  await animationFrames(3);
  const before = places(state, [FRAME, ...CONTENTS]);
  expectTrue(
    document.querySelector("[data-frame-collapsed]") === null,
    "no collapsed strip while the frame is open",
  );
  fold(state, true);
  await waitUntil(() => state.block(FRAME)?.collapsed === true, "the frame is collapsed");
  await waitUntil(
    () => document.querySelector("[data-frame-collapsed]") !== null,
    "the collapsed strip",
  );
  const strip = document.querySelector("[data-frame-collapsed]");
  expectTrue(
    (strip?.textContent ?? "").trim() === "Content collapsed",
    `the strip says Content collapsed, it says "${strip?.textContent ?? ""}"`,
  );
  expectTrue(strip?.querySelector("svg") instanceof SVGElement, "the strip has its chevron");
  for (const id of CONTENTS) {
    await waitUntil(() => state.concealed(id), `${id} is put away, not drawn`);
  }
  await animationFrames(4);
  expectSameList(places(state, [FRAME, ...CONTENTS]), before, "collapsing moves nothing stored");
}

/**
 * Where a block is stored, as numbers: its x and y.
 */
function stored(state: HarnessState, id: string): { x: number; y: number } {
  const block = expectDefined(state.block(id), `the block ${id}`);
  return { x: block.x, y: block.y };
}

/**
 * Collapsing from the app, as a person does, then what a person and another writer do around it
 * (#3511). The behavior itself is #3519's; this play proves it end to end:
 * the collapse is one command; a press where a put away sticky was selects nothing hidden; the
 * export of the collapsed frame still holds every block; a block another writer moves while the
 * frame is collapsed stays put away and is stored at its new place; one Ctrl+Z expands the frame
 * and shows the contents with the other writer's move kept; and a frame another writer deletes
 * while collapsed leaves its contents shown, not stuck hidden.
 */
export async function frameCollapseEdgeCases(): Promise<void> {
  const state = await settledHarness();
  const middle = expectDefined(state.blockOnScreen("sticky-one"), "the sticky on screen");
  const first = stored(state, "sticky-one");
  const third = stored(state, "sticky-three");
  const from = state.log().length;
  state.run("board.block.collapse", { ids: [FRAME] });
  await waitUntil(() => state.block(FRAME)?.collapsed === true, "the frame is collapsed");
  for (const id of CONTENTS) await waitUntil(() => state.concealed(id), `${id} put away`);
  expectSameList(runsSince(state, from), ["board.block.collapse"], "one command");
  // A press where the put away sticky was selects nothing that is put away.
  state.select([]);
  await clickOnCanvas(state.canvas, middle);
  await animationFrames(3);
  expectTrue(!state.selection().includes("sticky-one"), "the put away sticky is not picked");
  expectTrue(state.selection().every((id) => !state.concealed(id)), "nothing put away is selected");
  // An exported picture of the collapsed frame still paints what it holds.
  const exported = state.exportedBlocks([FRAME]);
  for (const id of [FRAME, ...CONTENTS]) {
    expectTrue(exported.includes(id), `the export of the collapsed frame holds ${id}`);
  }
  // Another writer moves a content block while the frame is collapsed.
  expectTrue(
    state.remote([{ command: "board.block.move", input: { id: "sticky-two", x: 40, y: 60 } }]),
    "another writer moves a content block",
  );
  await waitUntil(() => stored(state, "sticky-two").x === 40, "the move is stored");
  expectTrue(state.concealed("sticky-two"), "it stays put away");
  // One undo takes the collapse back and keeps the other writer's move.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => state.block(FRAME)?.collapsed !== true, "one undo expands the frame");
  for (const id of CONTENTS) await waitUntil(() => !state.concealed(id), `${id} shown again`);
  expectEqual(
    JSON.stringify(stored(state, "sticky-two")),
    JSON.stringify({ x: 40, y: 60 }),
    "the move kept",
  );
  expectEqual(
    JSON.stringify(stored(state, "sticky-one")),
    JSON.stringify(first),
    "sticky-one stays",
  );
  expectEqual(
    JSON.stringify(stored(state, "sticky-three")),
    JSON.stringify(third),
    "sticky-three stays",
  );
  await deletedWhileCollapsed(state);
}

/**
 * A frame another writer deletes while it is collapsed: its contents are shown and none is left
 * put away with nothing to hide them.
 */
async function deletedWhileCollapsed(state: HarnessState): Promise<void> {
  fold(state, true);
  await waitUntil(() => state.concealed("sticky-three"), "put away again");
  expectTrue(
    state.remote([{ command: "board.block.remove", input: { id: FRAME } }]),
    "another writer deletes the collapsed frame",
  );
  await waitUntil(() => state.block(FRAME) === undefined, "the frame is gone");
  for (const id of CONTENTS) {
    await waitUntil(() => !state.concealed(id), `${id} is shown, not left put away`);
  }
}
