/// <reference lib="dom" />
/**
 * @module
 * Play steps for the selected line's toolbar (`App/Connector toolbar`, #62, ADR-0100, #1901): one
 * line shows Start of line, Reverse direction, End of line, Line type, Add object at the end,
 * Insert into the line, Add text, the color dot and Line style over its middle, then Comment, Lock
 * and More, in the one slot order (ADR-0459); Look and Flow fold into More at the connector bar's
 * width cap, where Line look is reached;
 * two lines read as one, Mixed where they differ, and one choice sets both in one change; a line
 * selected with a block shows none of them; and the end cap set to none, the line reversed and its
 * line style set dashed and 4 wide, each one change, each checked on the connector, with the
 * style popover's presets usable (#1317) and its checked color in view with its ring (#1320).
 */
import type { Point } from "@notorious/canvas";
import type { HarnessState } from "./harnessState.ts";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, clickOnCanvas, pressKey } from "./gestures.ts";
import { closeStylePopover } from "./popoverPlays.ts";
import { expectPresetsUsable } from "./stylePopoverChecks.ts";
import {
  runsSince,
  toolbarAtRest,
  toolbarControl,
  toolbarControls,
  toolbarElement,
  toolbarOnCanvas,
  toolbarShown,
} from "./toolbarPlays.ts";

/**
 * How far in from the canvas's edge the toolbar stays when it cannot be centered (the toolbar's
 * own margin, in pixels).
 */
const EDGE_MARGIN = 8;

/**
 * The selected line's controls, left to right, then More.
 */
const LINE_CONTROLS = Object.freeze([
  "lineCaps.start",
  "lineCaps.reverse",
  "lineCaps.end",
  "lineCaps.shape",
  "lineInsert.end",
  "lineInsert.along",
  "lineText.text",
  "lineColor.color",
  "lineStroke.line",
  "comment.comment",
  "lock.lock",
  "more",
]);

/**
 * Several lines' controls: the same without Comment, which pins to one place.
 */
const LINES_CONTROLS = LINE_CONTROLS.filter((id) => id !== "comment.comment");

/**
 * The middle of a line on the canvas, where a click takes it.
 */
function lineMiddle(state: HarnessState, id: string): Point {
  const path = expectDefined(
    state.connectorPaths().get(id),
    `the path of ${id}`,
  );
  const camera = state.camera();
  return {
    x: ((path.start.x + path.end.x) / 2 - camera.x) * camera.zoom,
    y: ((path.start.y + path.end.y) / 2 - camera.y) * camera.zoom,
  };
}

/**
 * A connector as the board holds it now.
 */
export function line(
  state: HarnessState,
  id: string,
): ReturnType<HarnessState["connectors"]>[number] | undefined {
  return state.connectors().find((each) => each.id === id);
}

/**
 * Selects `ids` by clicking each line, the later ones with Shift, and waits for the toolbar.
 */
export async function selectLines(
  state: HarnessState,
  ids: readonly string[],
): Promise<void> {
  for (const [index, id] of ids.entries()) {
    await clickOnCanvas(state.canvas, lineMiddle(state, id), {
      shiftKey: index > 0,
    });
    await waitUntil(
      () => state.connectorSelection().includes(id),
      `${id} selected`,
    );
  }
  await waitUntil(toolbarShown, "the toolbar over the lines");
  await toolbarAtRest();
}

/**
 * A choice of the open menu by the name a screen reader says (a cap's glyph has no words).
 */
export function menuRow(label: string): HTMLElement {
  const row = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
    .find((each) =>
      (each.getAttribute("aria-label") ?? each.textContent ?? "").trim() ===
        label
    );
  expectTrue(row !== undefined, `the ${label} choice`);
  return row;
}

/**
 * Opens More, where the bar folds Look and Flow at its width cap, and waits for its menu.
 */
async function openMore(): Promise<void> {
  toolbarControl("more").click();
  await waitUntil(
    () => document.querySelector('[role="menu"]') !== null,
    "More's menu",
  );
}

/**
 * Opens the Line look rows from More's menu and waits for them.
 */
async function openLookRows(): Promise<void> {
  menuRow("Line look").click();
  await waitUntil(
    () =>
      [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].some((row) =>
        (row.getAttribute("aria-label") ?? row.textContent ?? "").trim() === "Dependency"
      ),
    "the Line look rows",
  );
}

/**
 * Opens control `id`'s menu and waits for it.
 */
export async function openMenu(id: string): Promise<void> {
  toolbarControl(id).click();
  await waitUntil(
    () => document.querySelector('[role="menu"]') !== null,
    `${id}'s menu`,
  );
}

/**
 * Opens the Line style popover (width, type, pattern, opacity and Line jumps) and waits for it.
 */
export async function openLineStyle(): Promise<HTMLElement> {
  toolbarControl("lineStroke.line").click();
  await waitUntil(
    () => toolbarElement().querySelector("[data-toolbar-popup]") !== null,
    "the line style popover",
  );
  await animationFrames(3);
  return expectDefined(
    toolbarElement().querySelector<HTMLElement>("[data-toolbar-popup]") ??
      undefined,
    "the popover",
  );
}

/**
 * One line: its four controls and More, over the line's middle.
 */
export async function oneLineToolbar(): Promise<void> {
  const state = await settledHarness();
  await selectLines(state, ["line-auto"]);
  expectSameList(toolbarControls(), [...LINE_CONTROLS], "the line's controls");
  const bar = toolbarOnCanvas(state);
  const middle = lineMiddle(state, "line-auto");
  // Centered on the middle, unless that would carry it past the margin the canvas edge keeps.
  const left = Math.max(
    EDGE_MARGIN,
    Math.min(
      state.canvas.clientWidth - EDGE_MARGIN - bar.w,
      middle.x - bar.w / 2,
    ),
  );
  const off = Math.abs(bar.x - left);
  expectTrue(
    off <= 2,
    `the bar over the line's middle (${off} px off, ${JSON.stringify(bar)})`,
  );
  expectTrue(bar.y + bar.h < middle.y, "the bar above the line");
  expectEqual(
    toolbarControl("lineCaps.reverse").disabled,
    false,
    "Reverse can run",
  );
}

/**
 * Two lines, one with no end cap: End of line checks no cap, and None sets both in one change.
 */
export async function severalLinesToolbar(): Promise<void> {
  const state = await settledHarness();
  expectTrue(
    state.remote([{
      command: "board.connector.style",
      input: { ids: ["line-sides"], patch: { endCap: "none", color: "red" } },
    }]),
    "the remote style to be taken",
  );
  await waitUntil(
    () => line(state, "line-sides")?.style?.endCap === "none",
    "line-sides bare",
  );
  // With the caps mixed, neither choice shows as checked until None is pressed.
  await selectLines(state, ["line-auto", "line-sides"]);
  expectSameList(toolbarControls(), [...LINES_CONTROLS], "the lines' controls");
  await openMenu("lineCaps.end");
  expectTrue(
    menuRow("None").getAttribute("aria-checked") !== "true",
    "a mixed end checks none",
  );
  expectTrue(
    menuRow("Stealth arrow").getAttribute("aria-checked") !== "true",
    "nor the arrow",
  );
  const from = state.log().length;
  menuRow("None").click();
  await waitUntil(
    () => line(state, "line-auto")?.style?.endCap === "none",
    "line-auto bare",
  );
  expectSameList(
    runsSince(state, from),
    ["board.connector.style"],
    "one change for both",
  );
  await waitUntil(
    () => document.querySelector('[role="menu"]') === null,
    "the menu closed",
  );
  await toolbarAtRest();
}

/**
 * A line selected with a block: no line control, only what both offer.
 */
export async function lineAndBlockToolbar(): Promise<void> {
  const state = await settledHarness();
  await selectLines(state, ["line-auto"]);
  const plan = expectDefined(
    state.blockOnScreen("sticky-plan"),
    "Plan on screen",
  );
  await clickOnCanvas(state.canvas, plan, { shiftKey: true });
  await waitUntil(
    () => state.selection().includes("sticky-plan"),
    "Plan selected too",
  );
  await waitUntil(
    () => !toolbarControls().some((id) => id.startsWith("line")),
    "no line control over a line and a block",
  );
  expectTrue(
    state.connectorSelection().includes("line-auto"),
    "the line still selected with the block",
  );
}

/**
 * Moves the popover's Thickness slider to the stop `value`, as a drag moves it, then lets go, the
 * value kept in the popover's session (#1708).
 */
async function dragThickness(popup: HTMLElement, value: string): Promise<void> {
  const part = expectDefined(
    popup.querySelector<HTMLElement>('[data-part="thickness"]') ?? undefined,
    "the Thickness row",
  );
  const thickness = expectDefined(
    part.querySelector("input") ?? undefined,
    "the slider",
  );
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(thickness, value);
  thickness.dispatchEvent(new Event("input", { bubbles: true }));
  await animationFrames(2);
  part.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
}

/**
 * A dashed line with no caps matches no look, so Line look checks none in More.
 */
async function expectNoLookChecked(): Promise<void> {
  await openMore();
  await openLookRows();
  for (const name of ["Arrow", "Dependency", "One to many"]) {
    expectTrue(menuRow(name).getAttribute("aria-checked") !== "true", `${name} not checked`);
  }
  await pressKey("Escape");
}

/**
 * The end cap set to none, the line reversed, then dashed and 4 wide from the line style
 * popover: the cap and the reverse one change each, and each popover choice one change (#1901),
 * each on the connector.
 */
export async function capsReverseAndWidth(): Promise<void> {
  const state = await settledHarness();
  await selectLines(state, ["line-auto"]);
  const from = state.log().length;
  await openMenu("lineCaps.end");
  menuRow("None").click();
  await waitUntil(
    () => line(state, "line-auto")?.style?.endCap === "none",
    "no end cap",
  );
  await waitUntil(
    () => document.querySelector('[role="menu"]') === null,
    "the menu closed",
  );
  toolbarControl("lineCaps.reverse").click();
  await waitUntil(
    () => line(state, "line-auto")?.from === "sticky-book",
    "the line reversed",
  );
  expectEqual(
    line(state, "line-auto")?.to,
    "sticky-plan",
    "its end now on Plan",
  );
  const popup = await openLineStyle();
  // The presets usable beside the field (#1317).
  expectPresetsUsable(popup);
  const dashed = expectDefined(
    popup.querySelector<HTMLElement>('[data-line="dashed"]') ?? undefined,
    "the Dashed choice",
  );
  dashed.click();
  // Moved to 4, the fourth of the slider's stops (#216).
  await dragThickness(popup, "3");
  await closeStylePopover();
  await waitUntil(
    () =>
      line(state, "line-auto")?.style?.stroke === "dashed" &&
      line(state, "line-auto")?.style?.width === 4,
    "dashed and 4 wide",
  );
  const runs = runsSince(state, from);
  expectEqual(runs[0], "board.connector.style", "the cap one change");
  expectEqual(runs[1], "board.connector.reverse", "the reverse one change");
  // The popover sets each choice as one change: the pattern, then the width (#1901).
  expectSameList(
    runs.slice(2),
    ["board.connector.style", "board.connector.style"],
    "the pattern and the width, one change each",
  );
  await waitUntil(
    () => state.connectorPaths().get("line-auto")?.caps.length === 0,
    "the line drawn with no cap at either end",
  );
  await expectNoLookChecked();
  await toolbarAtRest();
}

/**
 * The arrowheads sheet: every cap drawn at both ends at each width; then Many set on the start of
 * the line joining two stickies from the Start of line grid, one change, drawn with a crow's foot.
 */
export async function arrowheadsSheet(): Promise<void> {
  const state = await settledHarness();
  // Every line of the sheet drawn with a cap at both ends, none for none.
  const paths = state.connectorPaths();
  for (const connector of state.connectors()) {
    if (!connector.id.startsWith("cap-")) continue;
    const path = expectDefined(
      paths.get(connector.id),
      `${connector.id} drawn`,
    );
    const caps = connector.style?.startCap === "none" ? 0 : 2;
    expectEqual(path.caps.length, caps, `${connector.id}'s caps`);
  }
  // Many chosen from the start's grid, one change, drawn as a crow's foot.
  await selectLines(state, ["line-joined"]);
  await openMenu("lineCaps.start");
  const grid = expectDefined(
    document.querySelector<HTMLElement>("[data-choice-grid]") ?? undefined,
    "the caps grid",
  );
  expectEqual(
    grid.querySelectorAll('[role="menuitemradio"]').length,
    16,
    "every cap offered",
  );
  expectEqual(
    menuRow("None").getAttribute("aria-checked"),
    "true",
    "no start cap checked",
  );
  const from = state.log().length;
  menuRow("Many").click();
  await waitUntil(
    () => line(state, "line-joined")?.style?.startCap === "erd_many",
    "Many set",
  );
  expectSameList(
    runsSince(state, from),
    ["board.connector.style"],
    "one change",
  );
  await waitUntil(
    () =>
      (state.connectorPaths().get("line-joined")?.caps[0]?.strokes.length ??
        0) === 2,
    "the start drawn with a crow's foot",
  );
  await waitUntil(
    () => document.querySelector("[data-choice-grid]") === null,
    "the grid closed",
  );
  await toolbarAtRest();
}

/**
 * The line styles sheet: each dashed and dotted line drawn as runs, a solid one as one; then the
 * line joining two stickies set dotted and 8 wide from the line style popover, each one change.
 */
export async function lineStylesSheet(): Promise<void> {
  const state = await settledHarness();
  // Every line of the sheet drawn in its stroke: one run solid, many dashed or dotted.
  const paths = state.connectorPaths();
  for (const connector of state.connectors()) {
    if (!connector.id.startsWith("style-")) continue;
    const path = expectDefined(
      paths.get(connector.id),
      `${connector.id} drawn`,
    );
    const solid = connector.style?.stroke === "solid";
    // A solid line drawn whole; a dashed or dotted one four numbers a run.
    const runs = path.runs?.length ?? 0;
    expectTrue(solid ? path.runs === null : runs > 4, `${connector.id}'s runs`);
  }
  // Dotted, then 8 wide, from the popover: one change for each choice (#1901).
  await selectLines(state, ["line-joined"]);
  const popup = await openLineStyle();
  const from = state.log().length;
  const dotted = expectDefined(
    popup.querySelector<HTMLElement>('[data-line="dotted"]') ?? undefined,
    "the Dotted choice",
  );
  dotted.click();
  // 8, the sixth of the slider's stops (#216).
  await dragThickness(popup, "5");
  await closeStylePopover();
  await waitUntil(
    () =>
      line(state, "line-joined")?.style?.stroke === "dotted" &&
      line(state, "line-joined")?.style?.width === 8,
    "dotted and 8 wide",
  );
  expectSameList(
    runsSince(state, from),
    ["board.connector.style", "board.connector.style"],
    "one change for each choice",
  );
  await waitUntil(
    () => (state.connectorPaths().get("line-joined")?.runs?.length ?? 0) > 4,
    "the line drawn dotted",
  );
  await toolbarAtRest();
}

/**
 * Insert into the line (#45): Sticky note puts a sticky in the middle of the line, which now
 * runs to it, and a second line runs from it to where the first ended, in one change.
 */
export async function insertIntoALine(): Promise<void> {
  const state = await settledHarness();
  const before = {
    blocks: state.blocks().length,
    lines: state.connectors().length,
  };
  // Insert block splits the line in two around the new sticky, in one change.
  const was = expectDefined(line(state, "line-auto"), "the line");
  await selectLines(state, ["line-auto"]);
  const from = state.log().length;
  await openMenu("lineInsert.along");
  menuRow("Sticky note").click();
  await waitUntil(
    () => state.connectors().length === before.lines + 1,
    "the line split",
  );
  expectEqual(state.blocks().length, before.blocks + 1, "one sticky added");
  expectSameList(
    runsSince(state, from),
    ["board.connector.insert_block"],
    "one change",
  );
  const added = expectDefined(state.blocks().at(-1), "the sticky");
  expectEqual(added.kind, "sticky", "a sticky");
  const first = expectDefined(line(state, "line-auto"), "the first half");
  expectEqual(first.from, was.from, "the first half keeps its start");
  expectEqual(first.to, added.id, "and runs to the sticky");
  const second = expectDefined(state.connectors().at(-1), "the second half");
  expectEqual(second.from, added.id, "the second half runs from the sticky");
  expectEqual(second.to, was.to, "to where the line ended");
}

/**
 * The line jumps board (#165): the one line with jumps on draws one arc where it crosses the line
 * below it, and the pair with jumps off draws none.
 */
export async function lineJumps(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(() => state.connectorJumps() === 1, "one arc drawn");
}

/**
 * The go-around board (#522): the line that sets avoid bends round the sticky between its ends,
 * the one that does not runs straight through it.
 */
export async function lineAvoid(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(
    () =>
      state.connectorPaths().has("avoid-line") &&
      state.connectorPaths().has("plain-line"),
    "both lines drawn",
  );
  const around = expectDefined(
    state.connectorPaths().get("avoid-line"),
    "the avoiding line",
  );
  const through = expectDefined(
    state.connectorPaths().get("plain-line"),
    "the plain line",
  );
  expectTrue(
    around.via.length > through.via.length,
    `the avoiding line bends round the sticky (${around.via.length} corners, ${through.via.length} without)`,
  );
}

/**
 * The flowing lines board: the three lines that set a flow move, the one that sets none stays
 * still, and the canvas the light is drawn on sits over the connectors.
 */
export async function flowingLines(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(
    () => state.connectorFlow().shown === 3,
    "three lines flowing",
  );
  expectTrue(
    state.connectorFlow().refused === 0,
    "none left still for the cap",
  );
  expectTrue(
    document.querySelector('canvas[data-layer="connector-flow"]') !== null,
    "the flow canvas",
  );
}

/**
 * Line look (#516, ADR-0210): a plain line reads as Arrow; Dependency from the Line look rows in
 * More (the bar folds Look at its width cap) makes it dashed with an arrowhead in one
 * `board.connector.look`, and the rows then check Dependency; One to many gives it entity
 * relationship caps. Its color stays as it was.
 */
export async function lineLookFromTheToolbar(): Promise<void> {
  const state = await settledHarness();
  await selectLines(state, ["line-auto"]);
  const color = line(state, "line-auto")?.style?.color;
  const from = state.log().length;
  // Dependency from More's Line look rows, then the rows again show it checked; then One to many.
  await openMore();
  await openLookRows();
  expectEqual(
    menuRow("Arrow").getAttribute("aria-checked"),
    "true",
    "a plain line reads as Arrow",
  );
  menuRow("Dependency").click();
  await waitUntil(
    () => line(state, "line-auto")?.style?.stroke === "dashed",
    "the line dashed as a dependency",
  );
  expectEqual(
    line(state, "line-auto")?.style?.endCap,
    "arrow",
    "an arrowhead at its end",
  );
  expectSameList(
    runsSince(state, from),
    ["board.connector.look"],
    "one change",
  );
  await waitUntil(
    () => document.querySelector('[role="menu"]') === null,
    "the menu closed",
  );
  await openMore();
  await openLookRows();
  expectEqual(
    menuRow("Dependency").getAttribute("aria-checked"),
    "true",
    "Dependency checked",
  );
  menuRow("One to many").click();
  await waitUntil(
    () => line(state, "line-auto")?.style?.endCap === "erd_many",
    "a crow's foot at its end",
  );
  expectEqual(
    line(state, "line-auto")?.style?.startCap,
    "erd_one",
    "one at its start",
  );
  expectEqual(
    line(state, "line-auto")?.style?.color,
    color,
    "its color as it was",
  );
  await toolbarAtRest();
}
