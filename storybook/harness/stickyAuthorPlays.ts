/// <reference lib="dom" />
/**
 * @module
 * Play steps for a sticky's author line (#206, ADR-0185): the stickies that show their author
 * draw its name at their foot, as text, in the right words (a person's name, `Agent: <name>` for an
 * agent, a long name ending in an ellipsis, direction overrides dropped); the Show author toggle
 * (folded into More over two stickies, at the sticky bar's width cap, #1794) reads off over two
 * stickies that show none, turns the name on for both in one change, reads on, and turns it off
 * again in one change; and one Ctrl Z brings the line back.
 */
import { expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";
import {
  pressOnBarOrInMore,
  runsSince,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * The sticky bar's Show author toggle.
 */
const AUTHOR = "sticky.author.author";

/**
 * Every author line on the page, by the text it shows.
 */
function lines(): string[] {
  return [...document.querySelectorAll<HTMLElement>("[data-sticky-author]")]
    .map((line) => line.textContent ?? "")
    .toSorted();
}

/**
 * The stickies that show their author draw it as plain text, in the words each kind of writer is
 * named in: a person's name, `Agent: Scout`, a name cut with an ellipsis, and a name whose
 * direction overrides are dropped. Two stickies show none.
 */
export async function authorLinesAreDrawn(): Promise<void> {
  await settledHarness();
  await animationFrames(3);
  await waitUntil(() => lines().length === 4, "four author lines");
  const shown = lines();
  expectTrue(shown.includes("Ana"), "a person's name");
  expectTrue(shown.includes("Agent: Scout"), "an agent as Agent: Scout");
  expectTrue(
    shown.includes("evil Eve"),
    "direction overrides dropped, the words kept",
  );
  const cut = shown.find((line) => line.startsWith("Bartholomew"));
  expectTrue(
    cut !== undefined && cut.endsWith("…") && cut.length <= 60,
    "a long name cut",
  );
  // Each line is a text node in its own bidi isolate, so a name cannot reorder its neighbors.
  for (
    const line of document.querySelectorAll<HTMLElement>("[data-sticky-author]")
  ) {
    expectEqual(line.children.length, 0, "the name is text, never markup");
    expectEqual(
      getComputedStyle(line).unicodeBidi,
      "isolate",
      "isolated from its neighbors",
    );
  }
}

/**
 * The row of More's menu that is the Show author toggle, once the menu is open.
 */
function authorRow(): HTMLElement | undefined {
  return [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(
    (row) =>
      (row.querySelector(".nui-menu__text")?.textContent ?? row.textContent ??
        "").trim() ===
        "Show author",
  );
}

/**
 * Whether the Show author toggle reads on over the selection. Two selected stickies make the bar
 * wider than a sticky's width cap (#1794), so the toggle is folded into More, where it is a row
 * checked while it is on; the menu is opened to read it and closed again.
 */
async function authorReadsOn(): Promise<boolean> {
  await waitUntil(
    () => document.querySelector('[role="menu"]') === null,
    "the last menu gone",
  );
  toolbarControl("more").click();
  await waitUntil(() => authorRow() !== undefined, "a Show author row in More");
  const on = authorRow()?.getAttribute("aria-checked") === "true";
  await pressKey("Escape");
  await waitUntil(
    () => document.querySelector('[role="menu"]') === null,
    "More closed",
  );
  return on;
}

/**
 * Two stickies that show no author selected: the Show author toggle, folded into More at the
 * sticky bar's width cap with two blocks selected, reads off; a press turns the name on for both in
 * one `board.block.style`; it reads on; a second press turns it off in one change; and Ctrl Z
 * brings the two lines back.
 */
export async function authorToggledOnTwo(): Promise<void> {
  const state = await settledHarness();
  const two = ["sticky-hidden", "sticky-quiet"];
  state.select(two);
  await waitUntil(toolbarShown, "the toolbar");
  await toolbarAtRest();
  // The bar holds the toggle or, folded at the width cap, More does: either way it is a command.
  expectTrue(
    toolbarControls().includes(AUTHOR) || toolbarControls().includes("more"),
    "the toggle on the bar or in More",
  );
  expectEqual(await authorReadsOn(), false, "off");
  const before = lines().length;
  const from = state.log().length;
  await pressOnBarOrInMore(AUTHOR, "Show author");
  await waitUntil(
    () => two.every((id) => state.block(id)?.style.showAuthor === true),
    "both showing their author",
  );
  expectSameList(runsSince(state, from), ["board.block.style"], "one change");
  await waitUntil(() => lines().length === before + 2, "two more author lines");
  expectTrue(
    lines().includes("Agent: Scout"),
    "the agent's sticky names Scout",
  );
  await waitUntil(
    () => state.block(two[0] ?? "")?.style.showAuthor === true,
    "on",
  );
  expectEqual(await authorReadsOn(), true, "on");
  // A second press turns both off in one change.
  const off = state.log().length;
  await pressOnBarOrInMore(AUTHOR, "Show author");
  await waitUntil(
    () => two.every((id) => state.block(id)?.style.showAuthor === false),
    "both hidden",
  );
  expectSameList(runsSince(state, off), ["board.block.style"], "one change");
  await waitUntil(() => lines().length === before, "the lines gone");
  // One Ctrl Z brings both back.
  if (document.activeElement instanceof HTMLElement) {
    document.activeElement.blur();
  }
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => lines().length === before + 2, "the lines back");
  // The undo rings the blocks it brought back, and the ring fades; the picture is taken after it.
  await waitUntil(() => (state.overlay()?.flashes?.length ?? 0) === 0, "the undo's ring gone");
}
