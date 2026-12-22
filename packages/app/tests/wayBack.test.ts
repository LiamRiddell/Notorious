/**
 * @module
 * The way back from a sub board (#418, ADR-0072): opening a board from a link adds the board
 * left, Back takes the last one still in the vault and opens it at its view with the card
 * selected, every other way of opening a board empties it, the list stops at 50, and Alt+Up
 * with nothing selected and the mouse's back button go back while Alt+Up with a selection still
 * duplicates.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  addStep,
  backLabel,
  MAX_WAY_BACK,
  REPEAT_WINDOW_MS,
  repeatsLast,
  returnPlan,
  takeStep,
  usableCamera,
  type WayBackStep,
} from "../src/wayBack.ts";
import { hopOnBoard, openAtBlocks, useBoardStore } from "../src/store/boardStore.ts";
import { openFromLink, useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";
import { keyBoard } from "./keyboardHelpers.ts";
import { recordingPort } from "./recordingPort.ts";
import { paletteRows } from "../src/commandPalette.ts";
import { PAGE_REGISTRY, PageCommands } from "../src/pageCommands/pageCommands.ts";
import { listenToMouseBack } from "../src/boardScreen/boardScreenHooks.tsx";

const entry = (id: string, kind: "project" | "board", name: string, parent: string | null) =>
  ({
    id,
    kind,
    name,
    parent,
    index: 0,
    documentId: kind === "board"
      ? `01JB8Q0000000000000000${id.replace("@", "")}`.slice(0, 26)
      : null,
  }) satisfies TreeEntry;

const PROJECT = entry("1@1", "project", "Japan", null);
const TRIP = entry("2@1", "board", "Trip", "1@1");
const BUDGET = entry("3@1", "board", "Budget", "1@1");
const HOTELS = entry("4@1", "board", "Hotels", "1@1");

/**
 * A step back to `board`.
 */
const step = (board: TreeEntry, block: string | null = "card"): WayBackStep => ({
  entry: board.id,
  camera: { x: 10, y: 20, zoom: 1.5 },
  block,
});

/**
 * Puts the app store on a vault holding `entries`, with `board` shown and nothing to go back to.
 */
function showing(
  board: TreeEntry | null,
  entries: readonly TreeEntry[] = [PROJECT, TRIP, BUDGET, HOTELS],
) {
  const app: AppSnapshot = {
    vault: {
      id: "01JB8Q00000000000000000VLT",
      name: "My vault",
      path: "HOTELS:\\Vaults\\My vault",
    },
    entries: [...entries],
    recent: [],
    defaultLocation: "HOTELS:\\Vaults",
    person: "Sam",
  };
  useAppStore.setState({ app, board, wayBack: [], arrival: null, settings: null });
  useBoardStore.getState().setCamera({ x: 1, y: 2, zoom: 0.5 });
}

Deno.test("way back: a step is added last, and the oldest goes past fifty", () => {
  let way: WayBackStep[] = [];
  way = addStep(way, step(TRIP));
  way = addStep(way, step(BUDGET));
  assertEquals(way.map((item) => item.entry), [TRIP.id, BUDGET.id]);
  // A cycle of boards linking to each other, walked sixty deep, stops at fifty.
  for (let index = 0; index < 60; index++) {
    way = addStep(way, step(index % 2 === 0 ? TRIP : BUDGET));
  }
  assertEquals(way.length, MAX_WAY_BACK);
});

Deno.test("way back: the last step still a board is taken; deleted boards are skipped", () => {
  const way = [step(TRIP), step(BUDGET), step(HOTELS)];
  const taken = takeStep(way, [PROJECT, TRIP, BUDGET, HOTELS]);
  assertEquals([taken?.board.id, taken?.rest.length], [HOTELS.id, 2]);
  // Hotels and Budget were deleted meanwhile: Back goes to TRIP.
  const skipped = takeStep(way, [PROJECT, TRIP]);
  assertEquals([skipped?.board.id, skipped?.rest.length], [TRIP.id, 0]);
  assertEquals(takeStep(way, [PROJECT]), null);
  assertEquals(takeStep([], [TRIP]), null);
  // A step that names a project, or a board with no document, leads nowhere.
  assertEquals(takeStep([step(PROJECT)], [PROJECT]), null);
  assertEquals(takeStep([step(TRIP)], [{ ...TRIP, documentId: null }]), null);
});

Deno.test("way back: only a finite camera with a positive zoom is kept", () => {
  assertEquals(usableCamera({ x: 1, y: 2, zoom: 3 }), { x: 1, y: 2, zoom: 3 });
  for (
    const camera of [
      null,
      undefined,
      { x: Number.NaN, y: 0, zoom: 1 },
      { x: 0, y: Infinity, zoom: 1 },
      { x: 0, y: 0, zoom: 0 },
      { x: 0, y: 0, zoom: -2 },
    ]
  ) {
    assertEquals(usableCamera(camera), null);
  }
});

Deno.test("way back: Back's name says where it goes, whatever the parent is called", () => {
  assertEquals(backLabel("Trip"), "Back to Trip (Alt+Up)");
  assertEquals(backLabel("   "), "Back to the board before (Alt+Up)");
  assertEquals(backLabel("<img src=x>"), "Back to <img src=x> (Alt+Up)");
});

Deno.test("way back: a link adds the board left; Back opens it at its view with the card", () => {
  showing(TRIP);
  assert(BUDGET.documentId !== null);
  assert(openFromLink(BUDGET.documentId, "card-1"));
  const opened = useAppStore.getState();
  assertEquals([opened.board?.id, opened.wayBack.length], [BUDGET.id, 1]);
  const { at, ...recorded } = opened.wayBack[0] ?? { entry: "" };
  assertEquals(recorded, {
    entry: TRIP.id,
    camera: { x: 1, y: 2, zoom: 0.5 },
    block: "card-1",
  });
  assert(typeof at === "number", "stamped with the time it was recorded");
  assert(opened.goBack());
  const back = useAppStore.getState();
  assertEquals([back.board?.id, back.wayBack.length], [TRIP.id, 0]);
  assert(TRIP.documentId !== null);
  // The arrival is for Trip only, and taken once.
  assertEquals(back.takeArrival(BUDGET.documentId), null);
  assertEquals(back.takeArrival(TRIP.documentId), {
    document: TRIP.documentId,
    camera: { x: 1, y: 2, zoom: 0.5 },
    block: "card-1",
  });
  assertEquals(useAppStore.getState().takeArrival(TRIP.documentId), null);
  // Nothing left: Back answers false and changes nothing.
  assertEquals(useAppStore.getState().goBack(), false);
  assertEquals(useAppStore.getState().board?.id, TRIP.id);
});

Deno.test("way back: every other way of opening a board, or Home, empties it", () => {
  showing(TRIP);
  assert(BUDGET.documentId !== null && HOTELS.documentId !== null);
  openFromLink(BUDGET.documentId, "card");
  openFromLink(HOTELS.documentId, "card");
  assertEquals(useAppStore.getState().wayBack.length, 2);
  // The switcher, Home, search and Ctrl+Tab all open through openBoard.
  useAppStore.getState().openBoard(TRIP);
  assertEquals(useAppStore.getState().wayBack, []);
  openFromLink(BUDGET.documentId, "card");
  useAppStore.getState().openBoard(null);
  assertEquals([useAppStore.getState().wayBack, useAppStore.getState().board], [[], null]);
});

Deno.test("way back: Back pressed again and again walks back one level each time", () => {
  showing(TRIP);
  assert(BUDGET.documentId !== null && HOTELS.documentId !== null);
  openFromLink(BUDGET.documentId, "to-b");
  openFromLink(HOTELS.documentId, "to-c");
  const store = useAppStore.getState();
  // Pressed while the boards are still opening: each press takes one level, never more.
  assert(store.goBack());
  assert(useAppStore.getState().goBack());
  assertEquals(useAppStore.getState().goBack(), false);
  assertEquals(useAppStore.getState().board?.id, TRIP.id);
});

Deno.test("way back: a parent deleted or moved before Back, and a vault switched mid-chain", () => {
  showing(TRIP);
  assert(BUDGET.documentId !== null && HOTELS.documentId !== null);
  openFromLink(BUDGET.documentId, "to-b");
  openFromLink(HOTELS.documentId, "to-c");
  // Budget is deleted and Trip moved out of its project: Back skips Budget and still finds TRIP.
  const app = useAppStore.getState().app;
  assert(app !== null);
  useAppStore.setState({ app: { ...app, entries: [PROJECT, { ...TRIP, parent: null }, HOTELS] } });
  assert(useAppStore.getState().goBack());
  assertEquals([useAppStore.getState().board?.id, useAppStore.getState().wayBack], [TRIP.id, []]);
  // Another vault opens with none of these boards: Back finds nothing and empties the list.
  showing(HOTELS);
  openFromLink(BUDGET.documentId, "to-b");
  showing(BUDGET, [PROJECT, HOTELS]);
  useAppStore.setState({ wayBack: [step(TRIP)] });
  assertEquals(useAppStore.getState().goBack(), false);
  assertEquals(useAppStore.getState().wayBack, []);
});

Deno.test("way back: a link to no board, to the board shown, or from Home opens nothing", async () => {
  showing(TRIP);
  assertEquals(openFromLink("01JB8Q000000000000000NONE", "card"), false);
  assert(TRIP.documentId !== null && BUDGET.documentId !== null);
  assertEquals(openFromLink(TRIP.documentId, "card"), false);
  for (const word of PROTOTYPE_WORDS) {
    await expectPrototypeUntouched(() => assertEquals(openFromLink(word, word), false));
  }
  showing(null);
  assertEquals(openFromLink(BUDGET.documentId, "card"), false);
  assertEquals(useAppStore.getState().wayBack, []);
});

Deno.test("back keys: Alt+Up goes back with nothing selected and duplicates with a selection", () => {
  const empty = keyBoard({ selection: [], canGoBack: true });
  empty.press("ArrowUp", { altKey: true, code: "ArrowUp" });
  assertEquals(empty.log, ["back"]);
  const selected = keyBoard({ selection: ["s1"], canGoBack: true });
  selected.press("ArrowUp", { altKey: true, code: "ArrowUp" });
  assertEquals(selected.log, ["duplicate up"]);
  // While typing, Alt+Up is the editor's; and with nowhere to go back, nothing runs.
  const editing = keyBoard({ selection: [], editing: true, canGoBack: true });
  editing.press("ArrowUp", { altKey: true, code: "ArrowUp" });
  assertEquals(editing.log, []);
  const nowhere = keyBoard({ selection: [], canGoBack: false });
  nowhere.press("ArrowUp", { altKey: true, code: "ArrowUp" });
  assertEquals(nowhere.log, []);
});

Deno.test("back keys: the mouse's back button goes back only when there is a way back", () => {
  const ran: string[] = [];
  const stop = listenToMouseBack({ run: (command) => void ran.push(String(command)) });
  const press = (button: number) => {
    const event = new Event("mouseup", { cancelable: true });
    Object.defineProperty(event, "button", { value: button });
    dispatchEvent(event);
    return event.defaultPrevented;
  };
  try {
    showing(TRIP);
    // Nowhere to go back: the button is left alone.
    assertEquals([press(3), ran], [false, []]);
    useAppStore.setState({ wayBack: [step(BUDGET)] });
    assertEquals([press(0), press(1), press(4)], [false, false, false]);
    assertEquals([press(3), ran], [true, ["app.board.back"]]);
  } finally {
    stop();
  }
  press(3);
  assertEquals(ran, ["app.board.back"], "nothing after it stops listening");
});

Deno.test("way back: a hop on the board shown is a step to its own view, and Back returns to it", () => {
  showing(TRIP);
  assert(hopOnBoard("shape-1"));
  const hopped = useAppStore.getState();
  assertEquals([hopped.board?.id, hopped.wayBack.length], [TRIP.id, 1]);
  assertEquals(hopped.wayBack[0]?.entry, TRIP.id);
  assertEquals(hopped.wayBack[0]?.block, "shape-1");
  // Back does not open the board again: it asks the board shown to return to the view.
  assert(hopped.goBack());
  const back = useAppStore.getState();
  assertEquals([back.board?.id, back.wayBack.length, back.arrival], [TRIP.id, 0, null]);
  const view = back.takeViewReturn();
  assertEquals(view?.camera, { x: 1, y: 2, zoom: 0.5 });
  assertEquals(view?.block, "shape-1");
  assertEquals(useAppStore.getState().takeViewReturn(), null, "taken once");
  assertEquals(useAppStore.getState().goBack(), false);
  // With no board shown, there is no view to leave.
  showing(null);
  assertEquals(hopOnBoard("shape-1"), false);
  assertEquals(useAppStore.getState().wayBack, []);
});

Deno.test("way back: board links and block links share one list across several hops", () => {
  showing(TRIP);
  assert(BUDGET.documentId !== null && HOTELS.documentId !== null);
  // Trip, a board link to Budget, a block link within Budget, a block link to Hotels.
  assert(openFromLink(BUDGET.documentId, "card"));
  useBoardStore.getState().setCamera({ x: 5, y: 6, zoom: 2 });
  assert(hopOnBoard("button-1"));
  useBoardStore.getState().setCamera({ x: 7, y: 8, zoom: 1 });
  assert(openAtBlocks(HOTELS.documentId, ["h1"], "button-2"));
  assertEquals(useAppStore.getState().board?.id, HOTELS.id);
  assertEquals(
    useAppStore.getState().wayBack.map((one) => one.entry),
    [TRIP.id, BUDGET.id, BUDGET.id],
  );
  // Hotels back to Budget at the view and the button it was left from.
  assert(useAppStore.getState().goBack());
  assertEquals(useAppStore.getState().board?.id, BUDGET.id);
  assertEquals(useAppStore.getState().arrival, {
    document: BUDGET.documentId,
    camera: { x: 7, y: 8, zoom: 1 },
    block: "button-2",
  });
  // Budget back to its earlier view, on the same board.
  useAppStore.getState().takeArrival(BUDGET.documentId);
  assert(useAppStore.getState().goBack());
  assertEquals(useAppStore.getState().board?.id, BUDGET.id);
  assertEquals(useAppStore.getState().takeViewReturn()?.camera, { x: 5, y: 6, zoom: 2 });
  // Budget back to Trip, where the board link was, with its card selected.
  assert(useAppStore.getState().goBack());
  assertEquals(useAppStore.getState().board?.id, TRIP.id);
  assertEquals(useAppStore.getState().arrival?.block, "card");
  assertEquals(useAppStore.getState().goBack(), false);
});

Deno.test("way back: a board deleted meanwhile is skipped in a list that mixes both kinds", () => {
  showing(TRIP);
  assert(BUDGET.documentId !== null && HOTELS.documentId !== null);
  openFromLink(BUDGET.documentId, "card");
  hopOnBoard("button-1");
  openAtBlocks(HOTELS.documentId, ["h1"], "button-2");
  // Budget (both its steps) is deleted while Hotels is shown: Back goes straight to Trip.
  const app = useAppStore.getState().app;
  assert(app !== null);
  useAppStore.setState({ app: { ...app, entries: [PROJECT, TRIP, HOTELS] } });
  assert(useAppStore.getState().goBack());
  assertEquals([useAppStore.getState().board?.id, useAppStore.getState().wayBack], [TRIP.id, []]);
  // The board shown is deleted: Back finds no board at all and empties the list.
  showing(TRIP);
  hopOnBoard("button-1");
  const shown = useAppStore.getState().app;
  assert(shown !== null);
  useAppStore.setState({ app: { ...shown, entries: [PROJECT] } });
  assertEquals(useAppStore.getState().goBack(), false);
  assertEquals(useAppStore.getState().wayBack, []);
});

Deno.test("way back: the same link pressed twice in a moment is one step, a later one a new step", () => {
  const press = (at: number, block: string | null = "button") => ({ ...step(TRIP, block), at });
  let way = addStep([], press(1000));
  assert(repeatsLast(way, press(1000 + REPEAT_WINDOW_MS - 1)));
  way = addStep(way, press(1000 + REPEAT_WINDOW_MS - 1));
  assertEquals(way.length, 1);
  way = addStep(way, press(1000 + REPEAT_WINDOW_MS));
  assertEquals(way.length, 2, "past the window is a new hop");
  const later = 1000 + REPEAT_WINDOW_MS + 1;
  // Another block, another board, no block, or no time are never repeats.
  assertEquals(repeatsLast(way, press(later, "other")), false);
  assertEquals(repeatsLast(way, { ...step(BUDGET, "button"), at: later }), false);
  assertEquals(repeatsLast(way, press(later, null)), false);
  assertEquals(repeatsLast(way, step(TRIP, "button")), false);
  assertEquals(repeatsLast([step(TRIP, "button")], press(1)), false);
  // A clock that went backwards or is no number never hides a hop.
  assertEquals(repeatsLast(way, press(10)), false);
  assertEquals(repeatsLast(way, press(Number.NaN)), false);
  assertEquals(repeatsLast([], press(1)), false);
});

Deno.test("way back: rapid presses of one link on the board record one step", () => {
  showing(TRIP);
  assert(hopOnBoard("button"));
  assert(hopOnBoard("button"));
  assert(hopOnBoard("button"));
  assertEquals(useAppStore.getState().wayBack.length, 1);
  assert(hopOnBoard("other-button"));
  assertEquals(useAppStore.getState().wayBack.length, 2);
});

Deno.test("way back: a hop's block deleted, or its creation undone, still returns the view", () => {
  // The block the link was on is gone when Back arrives: the camera returns, nothing is selected.
  const camera = { x: 1, y: 2, zoom: 3 };
  assertEquals(returnPlan({ camera, block: "button" }, () => false), { camera, select: null });
  assertEquals(returnPlan({ camera, block: "button" }, (id) => id === "button").select, "button");
  // A camera that cannot be shown is dropped; a step with no block selects nothing.
  assertEquals(returnPlan({ camera: { x: Number.NaN, y: 0, zoom: 1 }, block: null }, () => true), {
    camera: null,
    select: null,
  });
  // The store hands the view over whatever happened to the block, and only once.
  showing(TRIP);
  hopOnBoard("button");
  assert(useAppStore.getState().goBack());
  assertEquals(useAppStore.getState().takeViewReturn()?.block, "button");
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(returnPlan({ camera: null, block: word }, () => false).select, null, word);
  }
});

Deno.test("way back: opening a board any other way forgets a return waiting to be taken", () => {
  showing(TRIP);
  hopOnBoard("button");
  useAppStore.getState().goBack();
  assert(useAppStore.getState().viewReturn !== null);
  useAppStore.getState().openBoard(BUDGET);
  assertEquals(useAppStore.getState().viewReturn, null);
});

Deno.test("back keys: Alt+Backspace goes back with a selection too, the link's blocks being selected", () => {
  const selected = keyBoard({ selection: ["s1"], canGoBack: true });
  selected.press("Backspace", { altKey: true, code: "Backspace" });
  assertEquals(selected.log, ["back"]);
  const empty = keyBoard({ selection: [], canGoBack: true });
  empty.press("Backspace", { altKey: true, code: "Backspace" });
  assertEquals(empty.log, ["back"]);
  // With nowhere to go back, or while typing, it does nothing; plain Backspace still deletes.
  const nowhere = keyBoard({ selection: ["s1"], canGoBack: false });
  nowhere.press("Backspace", { altKey: true, code: "Backspace" });
  assertEquals(nowhere.log, []);
  const editing = keyBoard({ selection: ["s1"], editing: true, canGoBack: true });
  editing.press("Backspace", { altKey: true, code: "Backspace" });
  assertEquals(editing.log, []);
  const deleting = keyBoard({ selection: ["s1"], canGoBack: true });
  deleting.press("Backspace", { code: "Backspace" });
  assert(!deleting.log.includes("back"));
});

Deno.test("link keys: Ctrl+Shift+Enter follows the link of the selected block", () => {
  const selected = keyBoard({ selection: ["s1"] });
  selected.press("Enter", { ctrlKey: true, shiftKey: true, code: "Enter" });
  assertEquals(selected.log, ["follow s1"]);
  const none = keyBoard({ selection: [] });
  none.press("Enter", { ctrlKey: true, shiftKey: true, code: "Enter" });
  assertEquals(none.log, []);
  const editing = keyBoard({ selection: ["s1"], editing: true });
  editing.press("Enter", { ctrlKey: true, shiftKey: true, code: "Enter" });
  assertEquals(editing.log, []);
});

Deno.test("go back: listed in the palette once there is a way back, and no agent is offered it", () => {
  const names = (back: boolean) =>
    paletteRows(PAGE_REGISTRY, (name) => name !== "app.board.back" || back, "windows").map((row) =>
      row.title
    );
  assert(names(true).includes("Go back"));
  assertFalse(names(false).includes("Go back"));
  assertEquals(PAGE_REGISTRY.get("app.board.back")?.kind, "view");
  assertEquals(PAGE_REGISTRY.get("app.link.follow")?.kind, "view");
  // The port says whether there is a way back, as the command's availability reads it.
  const port = recordingPort({ canGoBack: true });
  assert(new PageCommands(port.port).available("app.board.back", {}));
  assertFalse(
    new PageCommands(recordingPort({ canGoBack: false }).port).available("app.board.back", {}),
  );
});
