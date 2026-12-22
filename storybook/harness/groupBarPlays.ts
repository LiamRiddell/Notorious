/// <reference lib="dom" />
/**
 * @module
 * A group's bar is its members' bar (#1822, #1794, fiveStars 59): three stickies grouped show the
 * sticky color control the three share, a color chosen on it runs one `board.block.style` for the
 * three members, and one Ctrl Z takes all three back. The group's own controls (Ungroup, Lock) are
 * beside it.
 */
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import { groupsTheStickies } from "./groupPlays.ts";
import { closeStylePopover } from "./popoverPlays.ts";
import { toolbarControls } from "./toolbarPlays.ts";

/**
 * The sticky color control of the bar.
 */
const COLOR_ITEM = '[data-control="style.fill.sticky.custom.style"]';

/**
 * The three stickies of the colored fixture.
 */
const THREE = Object.freeze(["sticky-a", "sticky-b", "sticky-c"]);

/**
 * The group of the three stickies is selected: its bar offers the members' shared controls beside
 * Ungroup and Lock, and the color chosen on it styles the three in one command and one undo step.
 */
export async function groupBarRestylesItsMembers(): Promise<void> {
  const state = await settledHarness();
  await groupsTheStickies(state, "key");
  await animationFrames(4);
  const controls = toolbarControls();
  for (const own of ["style.fill.sticky.custom.style", "ungroup.ungroup", "lock.lock"]) {
    expectTrue(controls.includes(own), `the group's bar offers ${own}, has ${controls.join(" ")}`);
  }
  const button = document.querySelector(COLOR_ITEM);
  expectTrue(button instanceof HTMLElement, "the Color item on the group's bar");
  if (!(button instanceof HTMLElement)) return;
  button.click();
  await animationFrames(3);
  const popover = document.querySelector('[data-color-popover="sticky"]');
  expectTrue(popover !== null, "the sticky palette open");
  // The runs before the choice, so the choice is seen to add exactly one.
  const runs = state.log().filter((entry) => entry.kind === "run").length;
  const pink = popover?.querySelector('[data-swatch="pink"]');
  expectTrue(pink instanceof HTMLElement, "the Pink swatch");
  if (pink instanceof HTMLElement) pink.click();
  await closeStylePopover();
  await waitUntil(
    () => THREE.every((id) => state.block(id)?.style.fill === "pink"),
    "the three members pink",
  );
  const added = state.log().filter((entry) => entry.kind === "run").slice(runs);
  expectSameList(
    added.map((entry) => JSON.stringify(entry)),
    [JSON.stringify({ kind: "run", commands: ["board.block.style"] })],
    "one board.block.style for the three members",
  );
  expectDefined(state.block(THREE[0] ?? ""), "a member");
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => THREE.every((id) => state.block(id)?.style.fill === undefined),
    "all three back in one undo step",
  );
}
