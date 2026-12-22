/// <reference lib="dom" />
/**
 * @module
 * Delete and reconnect from the right-click menu (#502), on the sticky colors board: a joined to
 * b and b to c, a right-click on b offers Delete and reconnect right after Delete, and choosing
 * it removes b and joins a to c as one change, drawn as the connector that arrived at b.
 */
import { expectDefined, expectSameList } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { rightClickOnCanvas } from "./gestures.ts";
import { menuOpen } from "./menuPlays.ts";
import { runsSince } from "./toolbarPlays.ts";

/**
 * The labels of the open menu's rows, in order.
 */
function menuLabels(): string[] {
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((
    element,
  ) => element.querySelector(".nui-menu__text")?.textContent?.trim() ?? "");
}

/**
 * Removes b from the flow a to b to c with Delete and reconnect, leaving a joined to c.
 */
export async function deleteAndReconnect(): Promise<void> {
  const state = await settledHarness();
  state.run("board.connector.add", {
    id: "flow-ab",
    from: "sticky-a",
    to: "sticky-b",
    style: { stroke: "dashed" },
  });
  state.run("board.connector.add", {
    id: "flow-bc",
    from: "sticky-b",
    to: "sticky-c",
  });
  await waitUntil(() => state.connectors().length === 2, "the two connectors");
  const middle = expectDefined(
    state.blockOnScreen("sticky-b"),
    "sticky-b on screen",
  );
  await rightClickOnCanvas(state.canvas, middle);
  await waitUntil(menuOpen, "the menu of sticky-b");
  const labels = menuLabels();
  // Offered right after Delete, since a flow runs through b.
  expectSameList(
    labels.slice(labels.indexOf("Delete"), labels.indexOf("Delete") + 2),
    ["Delete", "Delete and reconnect"],
    "the rows after Delete",
  );
  const from = state.log().length;
  const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .find((element) =>
      element.querySelector(".nui-menu__text")?.textContent?.trim() ===
        "Delete and reconnect"
    );
  expectDefined(row, "the Delete and reconnect row").click();
  await waitUntil(
    () => state.block("sticky-b") === undefined,
    "sticky-b removed",
  );
  const joined = state.connectors().map((line) =>
    `${String(line.from)}>${String(line.to)} ${line.style?.stroke ?? "solid"}`
  );
  expectSameList(
    joined,
    ["sticky-a>sticky-c dashed"],
    "a joined to c, drawn as a to b was",
  );
  expectSameList(runsSince(state, from), ["board.block.remove"], "one change");
  await waitUntil(() => !menuOpen(), "the menu closed");
}

/**
 * Selects sticky-a, sticky-b and sticky-c, right-clicks sticky-b and chooses Connect (#525):
 * sticky-b and sticky-c are each joined to sticky-a, the first selected, as one change.
 */
export async function connectTheSelection(): Promise<void> {
  // Three stickies selected through the selection command, as a key and an agent do.
  const state = await settledHarness();
  const before = state.connectors().length;
  state.run("board.selection.set", {
    ids: ["sticky-a", "sticky-b", "sticky-c"],
  });
  await waitUntil(
    () => state.selection().length === 3,
    "the three stickies selected",
  );
  const middle = expectDefined(
    state.blockOnScreen("sticky-b"),
    "sticky-b on screen",
  );
  await rightClickOnCanvas(state.canvas, middle);
  await waitUntil(menuOpen, "the selection's menu");
  const from = state.log().length;
  const row = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
    .find((element) =>
      element.querySelector(".nui-menu__text")?.textContent?.trim() ===
        "Connect"
    );
  expectDefined(row, "the Connect row").click();
  await waitUntil(
    () => state.connectors().length === before + 2,
    "two new connectors",
  );
  const joined = state.connectors().slice(before).map((line) =>
    `${String(line.from)}>${String(line.to)}`
  );
  expectSameList(
    joined,
    ["sticky-b>sticky-a", "sticky-c>sticky-a"],
    "each joined to the first",
  );
  expectSameList(
    runsSince(state, from),
    ["board.connector.add_many"],
    "one change",
  );
  await waitUntil(() => !menuOpen(), "the menu closed");
}
