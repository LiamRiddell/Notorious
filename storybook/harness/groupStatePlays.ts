/// <reference lib="dom" />
/**
 * @module
 * Play steps for the states of a group (#1822, `docs/product/blocks/group.md` section 5): selected,
 * entered, locked, held by a person, held by an agent, and the hover's fade with its reduced
 * form. Each starts from the three stickies grouped by Ctrl+G, as `groupPlays.ts` does, and reads
 * what the overlay draws for them, so a state that stops being drawn fails its story in both
 * themes.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, pressOn, waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  doubleClickOnCanvas,
  hoverOnCanvas,
  pointerStep,
  pressKey,
} from "./gestures.ts";
import { boardStop } from "./headerKeyPlays.ts";
import { groupsTheStickies } from "./groupPlays.ts";
import { withReducedMotion } from "./storyMotion.ts";

/**
 * A group selected shows one line round its members, offset outward, with its four corner
 * handles (the keep-ratio rule).
 */
export async function groupSelectedShowsItsBox(): Promise<void> {
  const state = await settledHarness();
  const id = await groupsTheStickies(state, "key");
  await waitUntil(() => (state.overlay()?.outlines.length ?? 0) > 0, "the group's line");
  const overlay = state.overlay();
  expectTrue(overlay !== null, "the overlay");
  expectEqual(overlay.handles.length, 4, "the group's four corner handles");
  const group = expectDefined(state.block(id), "the group");
  const line = expectDefined(overlay.outlines[0], "the group's line");
  expectTrue(
    line.w >= group.w && line.h >= group.h,
    "the line rounds the group, not a member",
  );
}

/**
 * A member selected inside the group, by a double click, shows the group's box dashed, so a
 * person sees which group they are inside (#189), and Escape takes it away.
 */
export async function groupEnteredShowsADashedBox(): Promise<void> {
  const state = await settledHarness();
  const id = await groupsTheStickies(state, "key");
  const middle = expectDefined(state.blockOnScreen("sticky-b"), "sticky-b on screen");
  await doubleClickOnCanvas(state.canvas, middle);
  await waitUntil(
    () => (state.overlay()?.entered ?? null) !== null,
    "the entered group's dashed box",
  );
  // The double click may have opened the member's text; its own Escape closes that first.
  if (state.edit().phase !== "idle") {
    await pressOn(await editorOf("sticky-b"), "Escape");
    await state.settled();
  }
  state.select(["sticky-b"]);
  await animationFrames(2);
  await pressKey("Escape");
  await waitUntil(() => state.selection().length === 1 && state.selection()[0] === id, "the group");
  await waitUntil(() => (state.overlay()?.entered ?? null) === null, "the box gone on Escape");
}

/**
 * A group locked in place draws its line muted with no handles, and a padlock badge at its box
 * that stays once it is deselected, so a locked group never looks free (#2473).
 */
export async function groupLockedLooksLocked(): Promise<void> {
  const state = await settledHarness();
  const id = await groupsTheStickies(state, "key");
  await pressKey("L", { ctrlKey: true, shiftKey: true });
  await waitUntil(() => state.locked(id), "the group locked");
  await waitUntil(() => state.overlay()?.locked === true, "the line drawn as locked");
  expectEqual(state.overlay()?.handles.length, 0, "a locked group shows no handles");
  state.select([]);
  await waitUntil(() => (state.overlay()?.badges ?? []).length === 1, "the padlock badge");
}

/**
 * A group held by someone else is outlined in their color with their name, and an agent's in the
 * assistant color with its mark.
 */
export async function groupHeldByAPersonAndAnAgent(): Promise<void> {
  const state = await settledHarness();
  const id = await groupsTheStickies(state, "key");
  state.select([]);
  await animationFrames(2);
  state.lockBy(id, "Sam");
  await waitUntil(() => (state.overlay()?.locks ?? []).length > 0, "Sam's hold");
  const person = expectDefined(state.overlay()?.locks[0], "the hold");
  expectSameList([person.name, person.agent === true], ["Sam", false], "a person's hold");
  state.lockBy(id, "Agent 1", "agent");
  await waitUntil(() => state.overlay()?.locks[0]?.agent === true, "the agent's hold");
  const agent = expectDefined(state.overlay()?.locks[0], "the agent's hold");
  expectEqual(agent.name, "Agent 1", "the agent's name");
  expectTrue(agent.color !== person.color, "the agent's color is not a person's");
  state.lockBy(null);
  await waitUntil(() => (state.overlay()?.locks ?? []).length === 0, "the hold released");
}

/**
 * The hover's dashed box fades in over `duration-fast` and never dims while hovered.
 */
export async function groupHoverFadesIn(): Promise<void> {
  const state = await settledHarness();
  await groupsTheStickies(state, "key");
  state.select([]);
  await animationFrames(2);
  const member = expectDefined(state.blockOnScreen("sticky-b"), "sticky-b on screen");
  await hoverOnCanvas(state.canvas, member);
  const alphas: number[] = [];
  for (let frame = 0; frame < 30; frame++) {
    alphas.push(state.overlay()?.hover?.alpha ?? 0);
    await animationFrames(1);
  }
  expectTrue(
    alphas.some((alpha) => alpha > 0 && alpha < 1),
    `the box faded in (${alphas.map((alpha) => alpha.toFixed(2)).join(", ")})`,
  );
  expectTrue(
    alphas.every((alpha, at) => at === 0 || alpha >= (alphas[at - 1] ?? 0)),
    "the box never dims while it is hovered",
  );
  expectEqual(alphas.at(-1), 1, "the box ends fully drawn");
}

/**
 * Under reduced motion the dashed box is drawn at once: every frame it shows is fully opaque.
 */
export async function groupHoverIsInstantUnderReducedMotion(): Promise<void> {
  const state = await settledHarness();
  await groupsTheStickies(state, "key");
  state.select([]);
  await animationFrames(2);
  await withReducedMotion(async () => {
    const member = expectDefined(state.blockOnScreen("sticky-b"), "sticky-b on screen");
    await hoverOnCanvas(state.canvas, member);
    const alphas: number[] = [];
    for (let frame = 0; frame < 10; frame++) {
      const hover = state.overlay()?.hover;
      if (hover !== null && hover !== undefined) alphas.push(hover.alpha ?? 1);
      await animationFrames(1);
    }
    expectTrue(alphas.length > 0, "the dashed box was drawn");
    expectTrue(alphas.every((alpha) => alpha === 1), `no fade (${alphas.join(", ")})`);
  });
}

/**
 * Pressing a member of a group and starting to drag, button still down, has selected the whole group
 * and not the member; let go, one line round the group is drawn (#1822, the Pressed state).
 */
export async function groupPressedSelectsTheWholeGroup(): Promise<void> {
  const state = await settledHarness();
  const id = await groupsTheStickies(state, "key");
  state.select([]);
  await animationFrames(2);
  const member = expectDefined(state.blockOnScreen("sticky-a"), "a member on screen");
  pointerStep(state.canvas, "pointermove", member);
  await animationFrames(2);
  pointerStep(state.canvas, "pointerdown", member);
  // A few pixels of drag start the press: the group, not the member, is what is taken.
  pointerStep(state.canvas, "pointermove", { x: member.x + 12, y: member.y + 6 });
  await animationFrames(6);
  expectTrue(
    state.selection().includes(id),
    `the group selected by the press, the selection reads ${state.selection().join(", ")}`,
  );
  expectSameList(state.selection(), [id], "the group alone, not its member");
  pointerStep(state.canvas, "pointerup", { x: member.x + 12, y: member.y + 6 });
  await animationFrames(2);
  expectSameList(state.selection(), [id], "still the group after the release");
  const group = expectDefined(state.block(id), "the group");
  const line = expectDefined(state.overlay()?.outlines[0], "the group's line once let go");
  expectTrue(line.w >= group.w && line.h >= group.h, "the line rounds the group, not the member");
}

/**
 * From the keyboard alone: a selected group takes Enter to step into it, selecting its first member
 * with the group's dashed box drawn, and Escape steps out to the group selected again (#1822, the
 * Focus state: R10 and R11).
 */
export async function groupEntersAndLeavesByKeyboard(): Promise<void> {
  const state = await settledHarness();
  const id = await groupsTheStickies(state, "key");
  await animationFrames(4);
  boardStop().focus();
  await pressKey("Enter");
  await waitUntil(() => (state.overlay()?.entered ?? null) !== null, "the group's dashed box");
  expectEqual(state.selection().length, 1, "one member selected inside the group");
  expectTrue(state.selection()[0] !== id, "the selected one is a member, not the group");
  await pressKey("Escape");
  await waitUntil(() => state.selection().includes(id), "the group selected again");
  expectEqual(state.overlay()?.entered ?? null, null, "the dashed box taken away");
}
