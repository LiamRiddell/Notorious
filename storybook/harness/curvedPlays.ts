/// <reference lib="dom" />
/**
 * @module
 * Play steps for curved connectors (`Canvas/Board/Curved connectors`, #85, ADR-0197): every line
 * of the sheet is a curve that leaves and arrives straight out of the side it names; then a
 * straight line is switched to curved from the line toolbar, and a click on the curve's middle
 * (not the chord between its ends) selects it.
 */
import { boardToScreen, type ConnectorPath, type Point, pointAlong } from "@notorious/canvas";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { clickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { toolbarAtRest, toolbarControl, toolbarShown } from "./toolbarPlays.ts";

/**
 * The way out of each side of an upright block.
 */
const WAYS = Object.freeze(
  {
    top: { x: 0, y: -1 },
    right: { x: 1, y: 0 },
    bottom: { x: 0, y: 1 },
    left: { x: -1, y: 0 },
  } as const,
);

/**
 * The points of a path from its start to its end, through its curve.
 */
function walk(path: ConnectorPath): readonly Point[] {
  return [path.start, ...path.line.slice(1, -1), path.end];
}

/**
 * The way out of the side a sheet line's id names in the given position (`line-<from>-<to>`).
 */
function wayOf(
  id: string,
  position: 0 | 1,
): { readonly x: number; readonly y: number } | undefined {
  const name = id.replace("line-", "").split("-")[position];
  return Object.entries(WAYS).find(([side]) => side === name)?.[1];
}

/**
 * Checks a control point lies straight out of an end along `way`: the offset crossed with the way
 * is nothing.
 */
function expectStraightOut(
  end: Point,
  control: Point,
  way: { readonly x: number; readonly y: number } | undefined,
  name: string,
): void {
  const side = expectDefined(way, `${name}'s side`);
  const across = (control.x - end.x) * side.y - (control.y - end.y) * side.x;
  expectTrue(Math.abs(across) < 1e-6, name);
}

/**
 * Every line of the sheet is a curve out of the side it names and into the side of the other
 * block, its control points straight out of each.
 */
export async function curvedSheet(): Promise<void> {
  const state = await settledHarness();
  const paths = state.connectorPaths();
  for (const connector of state.connectors()) {
    if (
      !connector.id.startsWith("line-") || connector.id === "line-switch" ||
      connector.id === "line-moving"
    ) continue;
    const path = expectDefined(
      paths.get(connector.id),
      `${connector.id} drawn`,
    );
    const controls = expectDefined(path.controls, `${connector.id} is a curve`);
    expectTrue(path.line.length > 3, `${connector.id} is drawn in pieces`);
    // Out of the first block's side, and into the second's.
    const out = `${connector.id} leaves straight out of its side`;
    expectStraightOut(path.start, controls[0], wayOf(connector.id, 0), out);
    const back = `${connector.id} arrives straight into its side`;
    expectStraightOut(path.end, controls[1], wayOf(connector.id, 1), back);
  }
}

/**
 * Where a point of the board is on the canvas.
 */
function onScreen(state: HarnessState, point: Point): Point {
  return boardToScreen(state.camera(), point);
}

/**
 * A choice of the open menu by the name a screen reader says.
 */
function menuRow(label: string): HTMLElement {
  const row = [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
    .find((each) =>
      (each.getAttribute("aria-label") ?? each.textContent ?? "").trim() ===
        label
    );
  return expectDefined(row, `the ${label} choice`);
}

/**
 * A straight line is selected at its middle, switched to curved from Line type, and then selected
 * again by clicking the middle of the curve, which is off the chord between its ends.
 */
export async function switchToCurved(): Promise<void> {
  const state = await settledHarness();
  const straight = expectDefined(
    state.connectorPaths().get("line-switch"),
    "the straight line",
  );
  expectEqual(straight.controls, undefined, "it starts straight");
  await clickOnCanvas(
    state.canvas,
    onScreen(state, pointAlong(walk(straight), 0.5) ?? straight.start),
  );
  await waitUntil(
    () => state.connectorSelection().includes("line-switch"),
    "the line selected",
  );
  await waitUntil(toolbarShown, "the toolbar over the line");
  await toolbarAtRest();
  toolbarControl("lineCaps.shape").click();
  await waitUntil(
    () => document.querySelector('[role="menu"]') !== null,
    "the Line type menu",
  );
  menuRow("Curved line").click();
  await waitUntil(
    () =>
      state.connectors().find((each) => each.id === "line-switch")?.style
        ?.shape === "curved",
    "the line curved",
  );
  await waitUntil(
    () => state.connectorPaths().get("line-switch")?.controls !== undefined,
    "the curve drawn",
  );
  const curve = expectDefined(
    state.connectorPaths().get("line-switch"),
    "the curve",
  );
  const found = expectDefined(
    pointAlong(walk(curve), 0.5) ?? undefined,
    "the curve's middle",
  );
  const middle = { x: found.x, y: found.y };
  // Click on bare canvas to clear the selection (the harness's select clears blocks only), then
  // at the curve's middle.
  await clickOnCanvas(state.canvas, { x: 4, y: 4 });
  await waitUntil(
    () => state.connectorSelection().length === 0,
    "the selection cleared",
  );
  await clickOnCanvas(state.canvas, onScreen(state, middle));
  await waitUntil(
    () => state.connectorSelection().includes("line-switch"),
    "the curve selected",
  );
}
