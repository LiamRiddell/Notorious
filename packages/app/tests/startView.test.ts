/**
 * The board's start view in the page (#158, ADR-0088): shown on any window it is fitted with no
 * margin and centered, its zoom clamped; Set start view saves the rectangle on screen; Go to
 * start view is offered only while the board has one; and the board's menu offers Set, and
 * Clear while there is one.
 */
import { assert, assertAlmostEquals, assertEquals } from "@std/assert";
import type { CommandCall } from "../src/edits.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { cameraForStartView, visibleRect } from "../src/startView.ts";
import { boardMenu } from "../src/blocks/boardMenu.ts";
import { viewsInOrder } from "../src/blocks/registry.ts";
import { recordingPort } from "./recordingPort.ts";

Deno.test("start view: fitted with no margin and centered, whatever the window", () => {
  const rect = { x: 100, y: 200, w: 1600, h: 900 };
  // The same shape as the window: exactly the rectangle.
  assertEquals(cameraForStartView(rect, { width: 800, height: 450 }), {
    x: 100,
    y: 200,
    zoom: 0.5,
  });
  // A taller window: the width fits and the rectangle sits in the middle.
  const tall = cameraForStartView(rect, { width: 800, height: 800 });
  assert(tall !== null);
  assertEquals(tall.zoom, 0.5);
  assertAlmostEquals(tall.y + 800 / tall.zoom / 2, 200 + 900 / 2, 1e-9);
  assertAlmostEquals(tall.x, 100, 1e-9);
});

Deno.test("start view: the zoom is clamped, and an empty window fits nothing", () => {
  // A tiny rectangle would need more than the closest zoom.
  assertEquals(
    cameraForStartView({ x: 0, y: 0, w: 1, h: 1 }, { width: 800, height: 600 })?.zoom,
    4,
  );
  // A huge one would need less than the furthest.
  const far = cameraForStartView({ x: 0, y: 0, w: 1e6, h: 1e6 }, { width: 800, height: 600 });
  assertEquals(far?.zoom, 0.01);
  assertEquals(cameraForStartView({ x: 0, y: 0, w: 10, h: 10 }, { width: 0, height: 600 }), null);
});

Deno.test("start view: the rectangle on screen, and back to the same camera", () => {
  const camera = { x: -40, y: 75, zoom: 2 };
  const viewport = { width: 1200, height: 800 };
  const rect = visibleRect(camera, viewport);
  assertEquals(rect, { x: -40, y: 75, w: 600, h: 400 });
  assert(rect !== null);
  assertEquals(cameraForStartView(rect, viewport), camera);
  // Kept inside what a start view may be.
  assertEquals(visibleRect({ x: 2e9, y: -2e9, zoom: 4 }, viewport)?.x, 1e9);
  assertEquals(visibleRect({ x: 0, y: 0, zoom: 1e-9 }, viewport)?.w, 1e6);
  assertEquals(visibleRect({ x: 0, y: 0, zoom: 4 }, { width: 1, height: 1 })?.w, 1);
  // Nothing to save for a camera that is not finite, or an empty window.
  assertEquals(visibleRect({ x: Number.NaN, y: 0, zoom: 1 }, viewport), null);
  assertEquals(visibleRect({ x: 0, y: 0, zoom: 0 }, viewport), null);
  assertEquals(visibleRect(camera, { width: 0, height: 0 }), null);
});

Deno.test("start view: Go to start view waits for one, Set start view saves the view on screen", () => {
  const none = new PageCommands(recordingPort().port);
  assertEquals(none.available("app.view.home", {}), false);
  const { port, log } = recordingPort({ startView: true });
  const runs: CommandCall[][] = [];
  // The port as the board gives it, recording each edit's input.
  const recording = Object.assign(Object.create(port), {
    run: (calls: CommandCall[]) => runs.push(calls),
  });
  const commands = new PageCommands(recording);
  assertEquals(commands.available("app.view.home", {}), true);
  commands.run("app.view.home", {});
  assertEquals(log, ["start view"]);
  // From the page, no rectangle means the one on screen; one given is kept.
  commands.run("board.startview.set", {});
  commands.run("board.startview.set", { rect: { x: 1, y: 2, w: 3, h: 4 } });
  commands.run("board.startview.clear", {});
  assertEquals(runs.map((calls) => calls.map((call) => [call.command, call.input])), [
    [["board.startview.set", { rect: { x: 10, y: 20, w: 1000, h: 500 } }]],
    [["board.startview.set", { rect: { x: 1, y: 2, w: 3, h: 4 } }]],
    [["board.startview.clear", {}]],
  ]);
});

Deno.test("start view: the board's menu offers Set, and Clear while there is one", () => {
  const view = { x: 0, y: 0, w: 800, h: 600 };
  const rows = (state: { view?: typeof view | null; startView?: boolean }) =>
    boardMenu(viewsInOrder(), {
      at: { x: 0, y: 0 },
      blocks: 2,
      locked: 0,
      ...state,
    })
      .flat();
  const set = rows({ view }).find((row) => row.id === "start-view-set");
  assertEquals(set?.label, "Set start view");
  assertEquals(set?.does, { command: "board.startview.set", input: { rect: view } });
  assertEquals(rows({ view }).some((row) => row.id === "start-view-clear"), false);
  const clear = rows({ view, startView: true }).find((row) => row.id === "start-view-clear");
  assertEquals(clear?.does, { command: "board.startview.clear", input: {} });
  // Before the board is drawn there is no view to save.
  assertEquals(rows({ view: null }).some((row) => row.id === "start-view-set"), false);
  // Both sit in the view group, after Zoom to 100%.
  const group = boardMenu(viewsInOrder(), {
    at: { x: 0, y: 0 },
    blocks: 2,
    locked: 0,
    view,
    startView: true,
  }).find((section) => section.some((row) => row.id === "fit"));
  assertEquals(group?.map((row) => row.id), [
    "fit",
    "zoom-100",
    "start-view-set",
    "start-view-clear",
  ]);
});
