/// <reference lib="dom" />
/**
 * @module
 * Play steps for BPMN's common set in the shape library (`Blocks/Shape`, #1251): the BPMN category
 * lists its 50 symbols, events with their triggers, task types and markers among them; a search
 * for "timer" finds the two timer events; and picking one adds a timer start event where the
 * board is clicked, drawn as its own outline.
 */
import { SHAPE, shapeTypeOf } from "@notorious/plugin-shapes/model";
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { clickOnCanvas, pressKey } from "./gestures.ts";
import { newBlockInView } from "./placementChecks.ts";
import {
  categoryLabels,
  flyoutLabels,
  libraryFromRail,
  openLibrary,
  pickCategory,
} from "./shapePlays.ts";

/**
 * How many outlines the BPMN category lists: the twelve basics (#1030) and the 38 of the rest of
 * the common set (#1251).
 */
const BPMN_OUTLINES = 50;

/**
 * Symbols of each family the category must list, by the names a person reads on the tiles.
 */
const LISTED = [
  "Message start event",
  "Link intermediate event",
  "Terminate end event",
  "User task",
  "Business rule task",
  "Parallel multi-instance task",
  "Call activity",
  "Event-based gateway",
  "Complex gateway",
  "Data output",
];

/**
 * Picks BPMN in the library's picker and checks its 50 tiles, then searches "timer", picks the
 * timer start event and clicks the empty board, which adds one there.
 */
export async function timerStartFromBpmn(): Promise<void> {
  const state = await settledHarness();
  const before = new Set(state.blocks().map((block) => block.id));
  const library = await libraryFromRail();
  await pickCategory(library, "BPMN", "User task");
  const labels = categoryLabels(library);
  expectEqual(labels.length, BPMN_OUTLINES, "the BPMN category's outlines");
  for (const name of LISTED) expectTrue(labels.includes(name), `the ${name} tile`);
  expectTrue(!labels.includes("Decision"), "no flowchart tile");

  // A search looks across every category and finds the two timer events.
  const search = library.querySelector("input[type='search']");
  expectTrue(search instanceof HTMLInputElement, "the search field");
  typeInto(search, "timer");
  await waitUntil(() => flyoutLabels(library).length === 2, "two timer events found");
  expectSameList(
    flyoutLabels(library),
    ["Timer start event", "Timer intermediate event"],
    "what timer finds",
  );

  // Picking the tile closes the library; a click on the empty board drops the event there.
  const tile = [...library.querySelectorAll<HTMLElement>("[data-flyout-item]")][0];
  expectDefined(tile, "the Timer start event tile").click();
  await waitUntil(() => openLibrary() === null, "the library closed");
  const at = expectDefined(state.emptyPoint(), "a point on the empty board");
  await clickOnCanvas(state.canvas, at);
  await waitUntil(() => state.blocks().length === before.size + 1, "the event added");
  const added = newBlockInView(state, before, "the timer start event");
  expectSameList(
    [added.kind, shapeTypeOf(added)],
    [SHAPE.kind, "bpmn_start_event_timer"],
    "what was added",
  );
  await waitUntil(
    () => document.querySelector(`[data-shape="bpmn_start_event_timer"]`) !== null,
    "the event drawn as its own outline",
  );
  await pressKey("Escape");
}
