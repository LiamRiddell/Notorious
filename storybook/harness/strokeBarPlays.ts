/// <reference lib="dom" />
/**
 * @module
 * A drawing's bar and a turned one (#1899), in both themes: a selected drawing's bar holds its ink,
 * React, Comment, Lock and More, and Tool and Opacity wait in More at the bar's width
 * (docs/product/blocks/drawing.md, section 1); Highlighter in More's Tool makes it a highlighter in
 * one `board.block.style` change; More's Opacity sets 25 percent in one change, the card drawn at
 * that opacity; and a drawing turned 30 degrees and flipped is drawn as a card with its own outline.
 */
import { expectDefined, expectEqual, expectSameList } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import {
  runsSince,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * The bar's first control, the ink, and the rows More holds for Tool and Opacity.
 */
const INK = "style.border.board.custom.borderWidth.style";
const TOOL = "Tool";
const OPACITY = "Opacity";

/**
 * The words of a menu row, apart from the shortcut or mark drawn beside them.
 */
function nameOf(row: HTMLElement): string {
  return (row.querySelector(".nui-menu__text")?.textContent ?? row.textContent ?? "").trim();
}

/**
 * The rows of the menu panel at `depth` (0 is More's own, 1 the submenu), by name.
 */
function rowsAt(depth: number): HTMLElement[] {
  const panel = document.querySelectorAll<HTMLElement>('[role="menu"]')[depth];
  return [...(panel?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])];
}

/**
 * Opens More, opens its `group` row's submenu and picks the submenu's row named `row`.
 */
async function pickInMore(group: string, row: string): Promise<void> {
  // A menu left by the last press is still leaving with its exit motion; it is waited out.
  await waitUntil(() => document.querySelector('[role="menu"]') === null, "the last menu gone");
  toolbarControl("more").click();
  await waitUntil(() => rowsAt(0).length > 0, "More's menu");
  expectDefined(rowsAt(0).find((each) => nameOf(each) === group), `the ${group} row in More`)
    .click();
  await waitUntil(() => rowsAt(1).length > 0, `the ${group} submenu`);
  expectDefined(rowsAt(1).find((each) => nameOf(each) === row), `the ${row} row`).click();
}

/**
 * The selected drawing's bar starts with its ink, and Tool and Opacity in More run one change
 * each.
 */
export async function barSwitchesToolAndOpacity(): Promise<void> {
  const state = await settledHarness();
  state.select(["stroke-wave"]);
  await waitUntil(toolbarShown, "the toolbar");
  await toolbarAtRest();
  expectEqual(toolbarControls()[0], INK, "the ink first");
  expectEqual(toolbarControls().includes("more"), true, "More on the bar");
  const from = state.log().length;
  await pickInMore(TOOL, "Highlighter");
  await waitUntil(() => state.block("stroke-wave")?.style.pen === "highlighter", "a highlighter");
  expectSameList(runsSince(state, from), ["board.block.style"], "one change for the tool");
  await toolbarAtRest();
  const next = state.log().length;
  await pickInMore(OPACITY, "25%");
  await waitUntil(() => state.block("stroke-wave")?.style.strokeOpacity === 0.25, "25 percent");
  expectSameList(runsSince(state, next), ["board.block.style"], "one change for the opacity");
  await waitUntil(
    () =>
      document.querySelector('[data-block="stroke-wave"] [data-stroke-card] path')
        ?.getAttribute("fill-opacity") === "0.25",
    "the card drawn at 25 percent",
  );
}

/**
 * A faded drawing is drawn at its own opacity and a turned, flipped one keeps its rotation.
 */
export async function fadedAndTurnedDrawn(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(
    () =>
      document.querySelector('[data-block="stroke-faded"] [data-stroke-card] path')
        ?.getAttribute("fill-opacity") === "0.5",
    "the faded drawing at half",
  );
  expectEqual(state.block("stroke-turned")?.rotation, 30, "turned 30 degrees");
  expectEqual(state.block("stroke-turned")?.flipX, true, "flipped");
  await waitUntil(
    () =>
      (document.querySelector('[data-block="stroke-turned"] [data-stroke-card] path')
        ?.getAttribute("d") ?? "").length > 0,
    "the turned drawing's outline",
  );
}
