/**
 * @module
 * The frames plugin's view commands on the board's port (#104, ADR-0396): the Frames panel opens
 * and closes and shows a list or thumbnails, a frame is shown, stepped through and added after,
 * the selection is framed, unwrapped and folded, each only with something selected where it needs
 * it. Hostile input (ids that are not ids, views that are none, prototype words) is refused by
 * name and runs nothing.
 */
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { InputError } from "@notorious/commands";
import { pluginPortStandIn } from "#plugin-port";
import { FRAME_VIEW_COMMANDS } from "../src/frameViewCommands.ts";
import { FRAME_VIEW_HANDLERS } from "../src/frameViewHandlers.ts";

/**
 * A board port over frames `frames` and a selection, logging what each command asks of it.
 */
function framesPort(frames: readonly string[], selection: readonly string[] = []) {
  const log: string[] = [];
  let open = false;
  const port = pluginPortStandIn({
    selection,
    say: (message) => void log.push(`say ${message}`),
    unwrapSelection: () => void log.push("unwrap"),
    frameSelection: () => void log.push("frame selection"),
    collapseInFrame: () => void log.push("collapse in frame"),
    get framesOpen() {
      return open;
    },
    setFramesOpen: (next) => {
      open = next;
      log.push(`frames ${next ? "open" : "closed"}`);
    },
    setFramesView: (view) => void log.push(`frames as ${view}`),
    showFrame: (id) => {
      const known = frames.includes(id);
      log.push(`show frame ${id}${known ? "" : " refused"}`);
      return known;
    },
    stepFrame: (step) => void log.push(`frame ${step === 1 ? "next" : "previous"}`),
    addFrameAfter: (id) => void log.push(`add frame after ${id}`),
  });
  /**
   * Runs `name` as the page does: its input read against its schema, then its handler.
   */
  const run = (name: string, input: unknown) => {
    const command = FRAME_VIEW_COMMANDS.find((each) => each.name === name);
    const handler = FRAME_VIEW_HANDLERS[name];
    assert(command !== undefined && handler !== undefined, name);
    handler.run(command.input.read(input, "input"), port);
  };
  const available = (name: string) => FRAME_VIEW_HANDLERS[name]?.available?.({}, port) ?? true;
  return { log, run, available };
}

Deno.test("frame view commands: each has its handler, and its keys go with it", () => {
  assertEquals(
    Object.keys(FRAME_VIEW_HANDLERS),
    FRAME_VIEW_COMMANDS.map((command) => command.name),
  );
  const keys = (name: string) =>
    FRAME_VIEW_COMMANDS.find((command) => command.name === name)?.keys?.map((key) => key.keys);
  assertEquals(keys("app.selection.frame"), ["F"]);
  // Ctrl+Backspace is Clear content, as in the reference whiteboard (ADR-0417): the row keeps no
  // key.
  assertEquals(keys("app.selection.unwrap"), undefined);
  assertEquals(keys("app.frames.toggle"), ["Ctrl+Shift+F"]);
});

Deno.test("frame view commands: the panel opens and closes, a frame is shown, stepped and added", () => {
  const board = framesPort(["f1"]);
  board.run("app.frames.toggle", {});
  board.run("app.frames.toggle", {});
  board.run("app.frames.toggle", { visible: true });
  board.run("app.frame.show", { frame: "f1" });
  board.run("app.frame.show", { frame: "f2" });
  board.run("app.frame.next", {});
  board.run("app.frame.previous", {});
  board.run("app.frame.add_after", { frame: "f1" });
  assertEquals(board.log.filter((line) => !line.startsWith("say")), [
    "frames open",
    "frames closed",
    "frames open",
    "show frame f1",
    "show frame f2 refused",
    "frame next",
    "frame previous",
    "add frame after f1",
  ]);
  assert(board.log.some((line) => line.includes("no such frame")), "a missing frame is said");
});

Deno.test("frame view commands: the panel shows its frames as a list or as thumbnails", () => {
  const board = framesPort([]);
  board.run("app.frames.view", { view: "thumbnails" });
  board.run("app.frames.view", { view: "list" });
  assertEquals(board.log, ["frames as thumbnails", "frames as list"]);
});

Deno.test("frame view commands: framing, unwrapping and folding wait for a selection", () => {
  const none = framesPort(["f1"]);
  for (
    const name of ["app.selection.frame", "app.selection.unwrap", "app.selection.collapse_in_frame"]
  ) {
    assertEquals(none.available(name), false, name);
  }
  const some = framesPort(["f1"], ["f1"]);
  some.run("app.selection.frame", {});
  some.run("app.selection.unwrap", {});
  some.run("app.selection.collapse_in_frame", {});
  assertEquals(some.log, ["frame selection", "unwrap", "collapse in frame"]);
});

Deno.test("frame view commands: hostile ids and views are refused by name and run nothing", () => {
  const board = framesPort(["f1"]);
  const frames: unknown[] = [
    {},
    { frame: "" },
    { frame: 7 },
    { frame: "a b" },
    { frame: "x".repeat(65) },
    ...PROTOTYPE_WORDS.map((word) => ({ frame: `${word}!` })),
  ];
  for (const bad of frames) {
    assertThrows(() => board.run("app.frame.show", bad), InputError);
    assertThrows(() => board.run("app.frame.add_after", bad), InputError);
  }
  for (const bad of [{}, { view: "grid" }, { view: "" }, { view: "__proto__" }, { view: 1 }]) {
    assertThrows(() => board.run("app.frames.view", bad), InputError);
  }
  assertEquals(board.log, []);
});
