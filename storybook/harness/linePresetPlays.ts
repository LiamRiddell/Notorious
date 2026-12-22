/// <reference lib="dom" />
/**
 * @module
 * The line tool's presets (#73): a Divider drawn on the empty board with Shift held runs level,
 * 2 units thick with no caps, and an Elbow arrow drawn from Plan to Book runs elbowed with an
 * arrow at its end; L afterwards draws as before, with no preset.
 */
import type { Rect } from "@notorious/canvas";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { dragOnCanvas, pressKey } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * Draws a Divider with Shift held, as the first of the plays' lines after `before`, and checks it
 * runs level with no caps.
 */
async function drawDivider(state: HarnessState, before: number): Promise<void> {
  state.run("app.tool.set", { tool: "connect", variant: "divider" });
  await waitUntil(
    () => state.tool() === "connect",
    "the line tool with Divider",
  );
  // Dragged 30 degrees down with Shift: a divider holds level.
  await dragOnCanvas(state.canvas, { x: 1000, y: 150 }, { x: 1170, y: 250 }, {
    steps: 10,
    shiftKey: true,
  });
  await waitUntil(
    () => state.connectors().length === before + 1,
    "a divider drawn",
  );
  const divider = expectDefined(state.connectors().at(-1), "the divider");
  expectTrue(
    typeof divider.from !== "string" && typeof divider.to !== "string",
    "both ends free",
  );
  if (typeof divider.from !== "string" && typeof divider.to !== "string") {
    expectEqual(divider.from.y, divider.to.y, "held level by Shift");
  }
  expectEqual(divider.style?.endCap, "none", "no caps");
  expectEqual(divider.style?.width, 2, "2 units thick");
  expectEqual(divider.style?.shape ?? "straight", "straight", "straight");
}

/**
 * Draws an Elbow arrow from Plan to Book as the second line after `before`, and checks it is
 * elbowed with an arrow at its end.
 */
async function drawElbowArrow(state: HarnessState, before: number): Promise<void> {
  state.run("app.tool.set", { tool: "connect", variant: "elbow" });
  await waitUntil(
    () => state.tool() === "connect",
    "the line tool with Elbow arrow",
  );
  // Drag from the middle of Plan to the middle of Book so both ends attach.
  const plan = expectDefined(state.blockBounds("sticky-plan"), "Plan's bounds");
  const book = expectDefined(state.blockBounds("sticky-book"), "Book's bounds");
  const middle = (rect: Rect) => ({
    x: rect.x + rect.w / 2,
    y: rect.y + rect.h / 2,
  });
  await dragOnCanvas(state.canvas, middle(plan), middle(book), { steps: 12 });
  await waitUntil(
    () => state.connectors().length === before + 2,
    "an elbow arrow drawn",
  );
  const elbow = expectDefined(state.connectors().at(-1), "the elbow arrow");
  expectSameList(
    [elbow.from, elbow.to],
    ["sticky-plan", "sticky-book"],
    "from Plan to Book",
  );
  expectEqual(elbow.style?.shape, "elbowed", "elbowed");
  expectEqual(
    elbow.style?.endCap ?? "stealth",
    "stealth",
    "an arrow at its end",
  );
}

/**
 * A Divider with Shift held, then an Elbow arrow between two stickies, each in its preset's style.
 */
export async function drawWithLinePresets(): Promise<void> {
  const state = await settledHarness();
  const before = state.connectors().length;
  await drawDivider(state, before);
  await drawElbowArrow(state, before);
  // L picks the tool with no preset, which draws as before.
  await pressKey("l");
  await waitUntil(
    () => state.tool() === "connect",
    "the line tool picked by L",
  );
  await dragOnCanvas(state.canvas, { x: 1000, y: 400 }, { x: 1150, y: 450 }, {
    steps: 10,
  });
  await waitUntil(
    () => state.connectors().length === before + 3,
    "a plain line drawn",
  );
  const plain = expectDefined(state.connectors().at(-1), "the plain line");
  expectEqual(plain.style?.width, undefined, "the board's own width");
}
