/**
 * @module
 * Tests for the grid's style (#149): the board store's style and G's switch between hidden and
 * the last style shown (../src/store/boardStore.ts), `app.view.grid` with a style through the page's
 * commands (../src/pageCommands/pageCommands.ts), and the `grid` preference kept in step both ways
 * (../src/gridPreference.ts), read with dots for anything that is not a style.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { applyGridPreference, followGrid, keptGridStyle } from "../src/gridPreference.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { shownGrid, useBoardStore } from "../src/store/boardStore.ts";
import { recordingPort } from "./recordingPort.ts";

/**
 * Starts each test with the grid's dots showing.
 */
function freshGrid(): void {
  useBoardStore.setState({ gridVisible: true, gridStyle: "dots" });
}

Deno.test("grid style: hiding keeps the style shown last, which showing brings back", () => {
  freshGrid();
  const store = useBoardStore.getState();
  store.setGridStyle("lines");
  assertEquals(shownGrid(useBoardStore.getState()), "lines");
  store.setGridStyle("none");
  assertEquals(shownGrid(useBoardStore.getState()), "none");
  // G shows the grid again in the style it had: lines.
  useBoardStore.getState().setGridVisible(true);
  assertEquals(shownGrid(useBoardStore.getState()), "lines");
  useBoardStore.getState().setGridVisible(false);
  useBoardStore.getState().setGridStyle("dots");
  assertEquals(shownGrid(useBoardStore.getState()), "dots", "a style shows the grid");
});

Deno.test("grid style: app.view.grid takes a style, shown or hidden, or switches", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  commands.run("app.view.grid", { style: "lines" });
  commands.run("app.view.grid", { style: "none" });
  commands.run("app.view.grid", { visible: true });
  commands.run("app.view.grid", {});
  assertEquals(log.filter((line) => line.startsWith("grid")), [
    "grid style lines",
    "grid style none",
    "grid true",
    "grid false",
  ]);
  // A style that is not one of the three is a validation error, never a grid half drawn.
  for (const style of ["Lines", "dot", "", "__proto__", 3, null]) {
    assertThrows(() => commands.run("app.view.grid", { style }), Error, "", String(style));
  }
});

Deno.test("grid preference: a kept style is shown, anything else reads as dots", () => {
  freshGrid();
  applyGridPreference("lines");
  assertEquals(shownGrid(useBoardStore.getState()), "lines");
  applyGridPreference("none");
  assertEquals(shownGrid(useBoardStore.getState()), "none");
  applyGridPreference(undefined);
  assertEquals(shownGrid(useBoardStore.getState()), "none", "nothing kept yet changes nothing");
  for (const [index, value] of [...VALUE_EDGES, ...PROTOTYPE_WORDS, "Lines"].entries()) {
    if (value === undefined) continue;
    assertEquals(keptGridStyle(value), "dots", `edge ${index}`);
  }
});

Deno.test("grid preference: a change on the board is kept, an echo of the preference is not", () => {
  freshGrid();
  let kept: unknown = "dots";
  const written: string[] = [];
  const stop = followGrid(() => kept, (value) => {
    written.push(value);
    kept = value;
  });
  try {
    useBoardStore.getState().setGridStyle("lines");
    useBoardStore.getState().setGridVisible(false);
    // The preference changing in another window, then shown here, writes nothing back.
    kept = "dots";
    applyGridPreference(kept);
    assertEquals(written, ["lines", "none"]);
  } finally {
    stop();
  }
});
