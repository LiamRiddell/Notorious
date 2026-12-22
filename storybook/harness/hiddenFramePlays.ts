/// <reference lib="dom" />
/**
 * @module
 * Play steps for frames hiding their contents (#128), on the frame contents board: Hide contents
 * on frame "Sprint" covers it, its stickies' cards leave the page and the cover says "Content
 * hidden"; a click where a sticky was selects nothing and Select all leaves the stickies out;
 * shown again, a click takes the sticky. A note dropped on the hidden frame stays out of it, the
 * hidden frame dragged by its name carries its stickies, and someone hiding the frame while a
 * sticky in it is dragged stops the drag, saying so.
 */
import { HIDDEN_MID_GESTURE } from "../../packages/app/src/hiddenContent.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { SPRINT_STICKIES } from "./frameContentsFixtures.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, dragOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { pressOnBarOrInMore, toolbarAtRest, toolbarShown } from "./toolbarPlays.ts";

/**
 * Whether the page draws a kit card for block `id`.
 */
function cardShown(id: string): boolean {
  return document.querySelector(`[data-block="${CSS.escape(id)}"]`) !== null;
}

/**
 * Hides frame "Sprint" as someone else on the board, and waits for its cover.
 */
async function hideSprintRemotely(state: HarnessState): Promise<void> {
  expectTrue(
    state.remote([{
      command: "board.frame.hide",
      input: { ids: ["frame-sprint"] },
    }], "Ana"),
    "Ana hides Sprint",
  );
  await waitUntil(
    () => state.block("frame-sprint")?.contentHidden === true,
    "Sprint hidden",
  );
  await waitUntil(() => !cardShown("sticky-plan"), "the stickies' cards gone");
}

/**
 * Checks the cover says the content is hidden, and the stickies are still on the board, for
 * agents, search and export.
 */
function expectCoverStands(state: HarnessState): void {
  const cover = expectDefined(
    document.querySelector('[data-block="frame-sprint"] [data-frame-cover]') ??
      undefined,
    "the cover",
  );
  expectEqual(
    cover.getAttribute("aria-label"),
    "Content hidden",
    "what the cover says",
  );
  expectTrue(
    SPRINT_STICKIES.every((id) => state.block(id) !== undefined),
    "still on the board",
  );
}

/**
 * Hide contents on Sprint covers it; a click where a sticky was selects nothing, Select all
 * leaves the stickies out; shown again, a click on the sticky takes it.
 */
export async function hideFrameContents(): Promise<void> {
  const state = await settledHarness();
  const where = expectDefined(
    state.blockOnScreen("sticky-plan"),
    "Plan on screen",
  );
  expectTrue(cardShown("sticky-plan"), "Plan's card drawn at first");
  state.select(["frame-sprint"]);
  await waitUntil(toolbarShown, "Sprint's toolbar");
  await toolbarAtRest();
  await pressOnBarOrInMore("frame.content.hide", "Hide contents");
  await waitUntil(
    () => state.block("frame-sprint")?.contentHidden === true,
    "Sprint hidden",
  );
  await waitUntil(
    () => SPRINT_STICKIES.every((id) => !cardShown(id)),
    "the stickies' cards gone",
  );
  expectCoverStands(state);
  // A click where Plan was takes nothing: the frame holds blocks, so its inside is board.
  await clickOnCanvas(state.canvas, where);
  expectSameList(state.selection(), [], "nothing selected");
  // Select all leaves out what the frame hides.
  expectDefined(state.canvas.parentElement ?? undefined, "the board's element")
    .focus();
  await pressKey("a", { ctrlKey: true });
  await waitUntil(() => state.selection().length > 0, "Select all");
  expectTrue(
    SPRINT_STICKIES.every((id) => !state.selection().includes(id)),
    "stickies left out",
  );
  expectTrue(
    state.selection().includes("frame-sprint"),
    "the frame itself taken",
  );
  // Shown again, the card comes back and a click takes the sticky.
  state.remote([{
    command: "board.frame.show",
    input: { ids: ["frame-sprint"] },
  }], "Ana");
  await waitUntil(() => cardShown("sticky-plan"), "Plan's card back");
  await clickOnCanvas(state.canvas, where);
  await waitUntil(
    () => state.selection().includes("sticky-plan"),
    "Plan selected",
  );
}

/**
 * A note dropped on the hidden frame stays out of it, and the hidden frame dragged by its name
 * carries its stickies with it.
 */
export async function hiddenFrameDropAndMove(): Promise<void> {
  const state = await settledHarness();
  await hideSprintRemotely(state);
  const zoom = state.camera().zoom;
  // The note dropped in the middle of the covered frame keeps sitting on the board.
  const note = expectDefined(
    state.blockOnScreen("note-outside"),
    "the note on screen",
  );
  const middle = expectDefined(
    state.blockOnScreen("sticky-make"),
    "where Make is",
  );
  await dragOnCanvas(state.canvas, note, middle);
  await waitUntil(
    () => state.block("note-outside")?.x !== 1000,
    "the note moved",
  );
  await state.settled();
  expectEqual(
    state.block("note-outside")?.parent ?? null,
    null,
    "the note joined no frame",
  );
  // Put back, then the frame dragged by its name band carries what it hides.
  state.remote([{
    command: "board.block.move",
    input: { id: "note-outside", x: 1000, y: 60 },
  }]);
  await state.settled();
  const before = SPRINT_STICKIES.map((id) => state.block(id)?.x ?? Number.NaN);
  const sprint = expectDefined(
    state.blockBounds("frame-sprint"),
    "Sprint's box",
  );
  const band = { x: sprint.x + 40, y: sprint.y - 10 };
  await dragOnCanvas(
    state.canvas,
    band,
    { x: band.x + 100 * zoom, y: band.y },
    { ctrlKey: true },
  );
  await waitUntil(
    () => state.block("frame-sprint")?.x === 100,
    "Sprint moved 100",
  );
  await state.settled();
  expectSameList(
    SPRINT_STICKIES.map((id) => state.block(id)?.x ?? Number.NaN),
    before.map((x) => x + 100),
    "the stickies moved with it",
  );
  expectTrue(SPRINT_STICKIES.every((id) => !cardShown(id)), "and stay hidden");
  // The story ends on the covered frame with nothing selected.
  state.select([]);
  await animationFrames(2);
}

/**
 * Ana hiding Sprint while the person drags Plan stops the drag, Plan stays where it was, and the
 * status line says why.
 */
export async function hidingStopsADrag(): Promise<void> {
  const state = await settledHarness();
  const from = expectDefined(
    state.blockOnScreen("sticky-plan"),
    "Plan on screen",
  );
  const before = expectDefined(state.block("sticky-plan"), "Plan");
  const logged = state.log().length;
  // Drag Plan in eight steps and have Ana hide Sprint at the fourth, mid-gesture.
  await dragOnCanvas(state.canvas, from, { x: from.x + 120, y: from.y + 80 }, {
    steps: 8,
    onStep: async (step) => {
      if (step !== 3) return;
      state.remote([{
        command: "board.frame.hide",
        input: { ids: ["frame-sprint"] },
      }], "Ana");
      await animationFrames(2);
    },
  });
  await state.settled();
  const plan = expectDefined(state.block("sticky-plan"), "Plan after");
  expectSameList([plan.x, plan.y], [before.x, before.y], "Plan where it was");
  const said = state.log().slice(logged).flatMap((entry) =>
    entry.kind === "say" ? [entry.message] : []
  );
  expectTrue(
    said.includes(HIDDEN_MID_GESTURE),
    `the board said why: ${said.join(" / ")}`,
  );
}
