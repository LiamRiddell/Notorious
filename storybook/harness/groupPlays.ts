/// <reference lib="dom" />
/**
 * @module
 * Play steps for groups (#188, ADR-0126): three stickies grouped by Ctrl+G or by Group in the
 * right-click menu become one group fitted round them and selected; a click on any of them
 * selects the group, a drag moves all three together, and Ctrl+Shift+G or Ungroup takes the
 * group apart and selects the three. A double click on a member enters the group (#189): the
 * member alone is selected, drags alone and stays in the group; a second double click edits it;
 * Escape steps out to the group and then clears, and Enter on the group enters it at its first member.
 */
import { GROUP } from "@notorious/model/blocks";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, typeText, waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  doubleClickOnCanvas,
  dragOnCanvas,
  hoverOnCanvas,
  pressKey,
  rightClickOnCanvas,
} from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { menuOpen, openMenuLabels } from "./menuPlays.ts";

/**
 * The three plain stickies of the colored fixture, a row of 220 by 200 at x 0, 260 and 520.
 */
const STICKIES = Object.freeze(["sticky-a", "sticky-b", "sticky-c"]);

/**
 * The groups on the board.
 */
function groups(state: HarnessState): string[] {
  return state.blocks().filter((block) => block.kind === GROUP.kind).map((
    block,
  ) => block.id);
}

/**
 * Picks the row labeled `label` in the selection's right-click menu, opened on sticky-b.
 */
async function pickFromTheMenu(
  state: HarnessState,
  label: string,
): Promise<void> {
  const middle = expectDefined(
    state.blockOnScreen("sticky-b"),
    "sticky-b on screen",
  );
  await rightClickOnCanvas(state.canvas, middle);
  await waitUntil(menuOpen, "the selection's menu");
  const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .find((item) => item.querySelector(".nui-menu__text")?.textContent?.trim() === label);
  expectDefined(row, `the ${label} row`).click();
}

/**
 * Groups the three stickies by the menu or by Ctrl+G, and checks the group: one new group round
 * them, holding them, selected. Answers its id.
 */
export async function groupsTheStickies(
  state: HarnessState,
  by: "menu" | "key",
): Promise<string> {
  expectSameList(groups(state), [], "no group before");
  state.select(STICKIES);
  await animationFrames(2);
  if (by === "menu") await pickFromTheMenu(state, "Group");
  else await pressKey("g", { ctrlKey: true });
  await waitUntil(() => groups(state).length === 1, "the new group");
  const id = expectDefined(groups(state)[0], "the new group");
  const group = expectDefined(state.block(id), "the group's block");
  expectSameList(
    [group.x, group.y, group.w, group.h],
    [0, 520, 740, 200],
    "the group's box",
  );
  expectSameList(
    STICKIES.map((sticky) => state.block(sticky)?.parent ?? null),
    [id, id, id],
    "the stickies' group",
  );
  expectSameList(state.selection(), [id], "the group selected");
  return id;
}

/**
 * Clicks sticky-b and checks the group, not the sticky, is selected; then drags it 100 units right
 * with snapping off and checks all three moved together.
 */
async function clickAndDragTheGroup(
  state: HarnessState,
  id: string,
): Promise<void> {
  state.select([]);
  await animationFrames(2);
  const middle = expectDefined(
    state.blockOnScreen("sticky-b"),
    "sticky-b on screen",
  );
  await clickOnCanvas(state.canvas, middle);
  expectSameList(
    state.selection(),
    [id],
    "a click on a member selects its group",
  );
  // Drag the group 100 board units right; the pointer travels 100 times the zoom on screen.
  const before = STICKIES.map((sticky) => state.block(sticky)?.x ?? Number.NaN);
  const zoom = state.camera().zoom;
  const to = { x: middle.x + 100 * zoom, y: middle.y };
  await dragOnCanvas(state.canvas, middle, to, { ctrlKey: true });
  await state.settled();
  expectSameList(
    STICKIES.map((sticky) => Math.round(state.block(sticky)?.x ?? Number.NaN)),
    before.map((x) => Math.round(x + 100)),
    "the members moved together",
  );
  expectSameList(
    [Math.round(state.block(id)?.x ?? Number.NaN)],
    [100],
    "the group followed",
  );
}

/**
 * Ungroups by the menu or by Ctrl+Shift+G and checks the group is gone and the three selected.
 */
async function ungroupsTheStickies(
  state: HarnessState,
  by: "menu" | "key",
): Promise<void> {
  if (by === "menu") await pickFromTheMenu(state, "Ungroup");
  else await pressKey("G", { ctrlKey: true, shiftKey: true });
  await waitUntil(() => groups(state).length === 0, "the group taken apart");
  expectSameList(
    STICKIES.map((sticky) => state.block(sticky)?.parent ?? null),
    [null, null, null],
    "the stickies back on the board",
  );
  expectSameList(
    [...state.selection()].sort(),
    [...STICKIES],
    "the three selected",
  );
  await waitUntil(() => !menuOpen(), "the menu closed");
}

/**
 * Ctrl+G groups the three stickies; a click selects the group, a drag moves the three, and
 * Ctrl+Shift+G takes it apart.
 */
export async function groupWithTheKeys(): Promise<void> {
  const state = await settledHarness();
  const id = await groupsTheStickies(state, "key");
  await clickAndDragTheGroup(state, id);
  await ungroupsTheStickies(state, "key");
}

/**
 * Group and Ungroup in the right-click menu do the same.
 */
export async function groupFromTheMenu(): Promise<void> {
  const state = await settledHarness();
  const id = await groupsTheStickies(state, "menu");
  await clickAndDragTheGroup(state, id);
  state.select([id]);
  await animationFrames(2);
  await ungroupsTheStickies(state, "menu");
}

/**
 * Waits until the camera has not moved for five frames, so a glide has landed.
 */
async function cameraAtRest(state: HarnessState): Promise<void> {
  let last = JSON.stringify(state.camera());
  let still = 0;
  await waitUntil(() => {
    const now = JSON.stringify(state.camera());
    still = now === last ? still + 1 : 0;
    last = now;
    return still >= 5;
  }, "the camera at rest");
}

/**
 * Double clicks sticky-b in group `id`: it alone is selected, a drag moves it alone and it stays
 * in the group; a second double click opens its text, and typing changes it alone.
 */
async function enterAndEditAMember(
  state: HarnessState,
  id: string,
): Promise<void> {
  const middle = expectDefined(
    state.blockOnScreen("sticky-b"),
    "sticky-b on screen",
  );
  await doubleClickOnCanvas(state.canvas, middle);
  expectSameList(state.selection(), ["sticky-b"], "the member alone selected");
  // Stepping in may glide the camera to the member; the drag is measured once it has stopped.
  await cameraAtRest(state);
  const start = expectDefined(
    state.blockOnScreen("sticky-b"),
    "sticky-b on screen once the camera rests",
  );
  // Drag the member 100 board units down and expect the other two to stay where they were.
  const before = STICKIES.map((sticky) => Math.round(state.block(sticky)?.y ?? Number.NaN));
  const zoom = state.camera().zoom;
  await dragOnCanvas(state.canvas, start, {
    x: start.x,
    y: start.y + 100 * zoom,
  }, {
    ctrlKey: true,
  });
  await state.settled();
  expectSameList(
    STICKIES.map((sticky) => Math.round(state.block(sticky)?.y ?? Number.NaN)),
    [before[0] ?? 0, (before[1] ?? 0) + 100, before[2] ?? 0],
    "only the member moved",
  );
  expectSameList(
    [state.block("sticky-b")?.parent ?? null],
    [id],
    "the member still in the group",
  );
  const moved = expectDefined(
    state.blockOnScreen("sticky-b"),
    "sticky-b on screen",
  );
  await doubleClickOnCanvas(state.canvas, moved);
  const view = await editorOf("sticky-b", "text");
  typeText(view, "Inside");
  await pressOn(view, "Escape");
  await state.settled();
  expectTrue(
    state.block("sticky-b")?.text.includes("Inside") === true,
    "the member's text",
  );
  expectTrue(
    state.block("sticky-a")?.text.includes("Inside") !== true,
    "the others untouched",
  );
}

/**
 * Escape steps out of the group and then clears; Enter on the group enters it, its first member
 * selected (#1822).
 */
async function stepOutAndBackIn(
  state: HarnessState,
  id: string,
): Promise<void> {
  state.select(["sticky-b"]);
  await animationFrames(2);
  await pressKey("Escape");
  expectSameList(state.selection(), [id], "Escape selects the group");
  await pressKey("Escape");
  expectSameList(state.selection(), [], "a second Escape clears");
  state.select([id]);
  await animationFrames(2);
  await pressKey("Enter");
  expectSameList(
    state.selection(),
    ["sticky-a"],
    "Enter enters the group at its first member",
  );
}

/**
 * Groups the three stickies, enters the group by a double click to drag and edit one member, then
 * steps out with Escape and back in with Enter.
 */
export async function enterAGroup(): Promise<void> {
  const state = await settledHarness();
  const id = await groupsTheStickies(state, "key");
  await enterAndEditAMember(state, id);
  await stepOutAndBackIn(state, id);
}

/**
 * Groups the three stickies, then Ctrl and a click picks one of them without ungrouping it, and
 * Ctrl and a click on another adds it (#992).
 */
export async function ctrlClickPicksAMember(): Promise<void> {
  // Group, clear, Ctrl-click two members, and check the group is still there.
  const state = await settledHarness();
  const id = await groupsTheStickies(state, "key");
  state.select([]);
  await animationFrames(2);
  const middle = expectDefined(
    state.blockOnScreen("sticky-b"),
    "sticky-b on screen",
  );
  await clickOnCanvas(state.canvas, middle, { ctrlKey: true });
  await waitUntil(
    () => state.selection().join() === "sticky-b",
    "the member alone",
  );
  const other = expectDefined(
    state.blockOnScreen("sticky-c"),
    "sticky-c on screen",
  );
  await clickOnCanvas(state.canvas, other, { ctrlKey: true });
  await waitUntil(() => state.selection().length === 2, "two members");
  expectSameList(
    [...state.selection()].sort(),
    ["sticky-b", "sticky-c"],
    "both members",
  );
  expectSameList(groups(state), [id], "still one group");
}

/**
 * Hovering a member of a group draws the group's box dashed (rule G3, ADR-0417), where a card's
 * hover line is solid; over the empty board it goes.
 */
export async function groupBoxDashedOnHover(): Promise<void> {
  const state = await settledHarness();
  const id = await groupsTheStickies(state, "key");
  // Nothing selected, so the hover is the only outline.
  state.select([]);
  await animationFrames(2);
  const member = expectDefined(
    state.blockOnScreen("sticky-b"),
    "sticky-b on screen",
  );
  await hoverOnCanvas(state.canvas, member);
  await waitUntil(
    () => state.overlay()?.hover?.dashed === true,
    "the group's box dashed",
  );
  const group = expectDefined(state.block(id), "the group");
  const hover = state.overlay()?.hover ?? null;
  expectTrue(hover !== null, "the hover drawn");
  const drawn = hover.rect;
  expectTrue(
    drawn.w >= group.w && drawn.h >= group.h,
    "the dashed box is the group's, not a member's",
  );
  // Off the group, over the empty board, the hover goes.
  const empty = expectDefined(state.emptyPoint(), "room on the board");
  await hoverOnCanvas(state.canvas, empty);
  await waitUntil(() => state.overlay()?.hover === null, "the hover gone");
}

/**
 * A group's menu opens with Ungroup, Select members and Enter group (#1822), and Enter group
 * enters at the first member, the menu closed.
 */
export async function groupMenuHasItsRows(): Promise<void> {
  const state = await settledHarness();
  await groupsTheStickies(state, "key");
  const middle = expectDefined(
    state.blockOnScreen("sticky-b"),
    "sticky-b on screen",
  );
  await rightClickOnCanvas(state.canvas, middle);
  await waitUntil(menuOpen, "the group's menu");
  // The kind rows lead the menu, and Ungroup is not repeated among the together rows.
  expectSameList(
    openMenuLabels().slice(0, 3),
    ["Ungroup", "Select members", "Enter group"],
    "the group's kind rows lead its menu",
  );
  expectSameList(
    openMenuLabels().filter((label) => label === "Ungroup"),
    ["Ungroup"],
    "Ungroup is offered once",
  );
  // Picking Enter group steps in: sticky-a, the first of the three in reading order, is selected.
  const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .find((item) => item.querySelector(".nui-menu__text")?.textContent?.trim() === "Enter group");
  expectDefined(row, "the Enter group row").click();
  await waitUntil(
    () => state.selection().length === 1 && state.selection()[0] === "sticky-a",
    "the first member selected",
  );
  await waitUntil(() => !menuOpen(), "the menu closed");
}
