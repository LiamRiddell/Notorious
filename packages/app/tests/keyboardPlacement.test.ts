/**
 * @module
 * The board controller's placement of a block with no press point (#4086): the room is what the
 * tool rail and the panels leave, the floating parts are walls, the block goes right of the
 * selection or of the last block placed this way, and a block that had to go out of view is
 * followed by the view. A stand-in scene and the real chrome registry stand in for the board.
 */
import { assert, assertEquals } from "@std/assert";
import type { BoardScene, Camera, Point, SceneBlock } from "@notorious/canvas";
import { taskFrames } from "../src/eventFrames.ts";
import { BoardController } from "../src/boardController.ts";
import { Bridge } from "../src/bridge.ts";
import type { BoardSnapshot } from "../src/types.ts";
import { fakeCore } from "./fakeCore.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A note at a place on the board, as the board sends it.
 */
function note(id: string, x = 0, y = 0): SceneBlock {
  return {
    id,
    kind: "note",
    x,
    y,
    w: 320,
    h: 180,
    title: id,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
  };
}

/**
 * A board whose placement the test reads: the controller with the stand-in scene.
 */
class Probe extends BoardController {
  /**
   * Where a note with no press point goes now, and whether the view should follow it.
   */
  placeNote(): { readonly point: Point; readonly follow: boolean } {
    const scene = this.scene;
    assert(scene !== null, "the board is open");
    return this.placedWithoutPoint(scene, "note", {});
  }

  /**
   * Remembers `id` as placed and follows it when asked.
   */
  placed(id: string, follow: boolean): void {
    const scene = this.scene;
    assert(scene !== null, "the board is open");
    this.followPlaced(scene, id, follow);
  }

  /**
   * The middle of the room now.
   */
  middle(): Point {
    const scene = this.scene;
    assert(scene !== null, "the board is open");
    return this.clearMiddle(scene);
  }
}

/**
 * A scene with `blocks` and `selection`, an 800 by 600 screen and a camera at `zoom` over the
 * board's origin, that records the glides.
 */
function fakeScene(
  blocks: readonly SceneBlock[],
  selection: readonly string[],
  zoom: number,
  glides: Camera[],
): BoardScene {
  const scene = new Proxy({}, {
    get: (_target, property) => {
      if (property === "then") return undefined;
      if (property === "chat") return { showDifference: () => false };
      if (property === "selection") return selection;
      if (property === "connectorSelection") return [];
      if (property === "camera") return { x: 0, y: 0, zoom };
      if (property === "viewport") return { width: 800, height: 600 };
      if (property === "busy") return false;
      if (property === "center") return () => ({ x: 400 / zoom, y: 300 / zoom });
      if (property === "blocks") return () => blocks;
      if (property === "block") return (id: string) => blocks.find((block) => block.id === id);
      if (property === "glideTo") return (camera: Camera) => void glides.push(camera);
      return () => undefined;
    },
  });
  if (!isScene(scene)) throw new Error("the stand-in scene answers");
  return scene;
}

/**
 * Whether a stand-in answers the members the placement reads.
 */
function isScene(value: object): value is BoardScene {
  return ["blocks", "glideTo", "center"].every((member) =>
    Reflect.get(value, member) !== undefined
  );
}

/**
 * Runs `run` with the page globals a board reads while it opens, put back after.
 */
async function withPage(run: () => Promise<void>): Promise<void> {
  // The names a board reads while it opens; each is put back as it was, or removed, after.
  const names = [
    "document",
    "getComputedStyle",
    "matchMedia",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ];
  const saved = names.map((name) =>
    [name, Object.hasOwn(globalThis, name), Reflect.get(globalThis, name)] as const
  );
  const set = (name: string, value: unknown) => Reflect.set(globalThis, name, value);
  // A page with no layout: the board only asks for its styles and its media queries.
  set("document", { documentElement: {} });
  set("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  set("matchMedia", () => ({ addEventListener: () => {}, removeEventListener: () => {} }));
  set("requestAnimationFrame", () => 0);
  set("cancelAnimationFrame", () => {});
  try {
    await run();
  } finally {
    for (const [name, had, value] of saved) {
      if (had) set(name, value);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

/**
 * A stand-in for the board's element, 800 by 600.
 */
function hostElement(): HTMLElement {
  const box = { x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 };
  const host = {
    clientWidth: 800,
    clientHeight: 600,
    getBoundingClientRect: () => ({ ...box, toJSON: () => box }),
    focus: () => {},
  };
  const members = ["clientWidth", "getBoundingClientRect", "focus"];
  const answers = (value: object): value is HTMLElement =>
    members.every((member) => Reflect.get(value, member) !== undefined);
  if (!answers(host)) throw new Error("the stand-in element answers");
  return host;
}

/**
 * An open board holding `blocks` with `selection` at `zoom`, the tool rail down its start edge
 * and the zoom card at its bottom end corner registered with its chrome.
 */
async function openBoard(blocks: readonly SceneBlock[], selection: readonly string[], zoom = 1) {
  const glides: Camera[] = [];
  // The core answers the board's subscribe with its first event: the blocks as given.
  const snapshot: BoardSnapshot = {
    board: BOARD,
    seq: 1,
    blocks,
    connectors: [],
    locks: [],
    presence: [],
    session: "s1",
    results: [],
  };
  const core = fakeCore({
    snapshot: () => Promise.resolve({ name: "board.snapshot", data: snapshot }),
  });
  const bridge = new Bridge(core.bindings);
  // The page's chrome hears nothing in these tests; only the scene and the registry matter.
  const chrome = {
    tool: () => {},
    camera: () => {},
    selection: () => {},
    menu: () => {},
    message: () => {},
    peers: () => {},
  };
  const scene = fakeScene(blocks, selection, zoom, glides);
  const controller = new Probe(
    BOARD,
    bridge,
    chrome,
    null,
    () => Promise.resolve(scene),
    taskFrames(),
  );
  await controller.open(hostElement());
  // The chrome over the 800 by 600 canvas: the rail leaves 72 pixels, the zoom card a corner.
  controller.insets.register("tool-rail", { rect: { x: 8, y: 8, w: 64, h: 584 }, edge: "left" });
  controller.insets.register("zoom", { rect: { x: 560, y: 380, w: 232, h: 212 }, edge: "none" });
  return {
    controller,
    glides,
    done: () => {
      controller.close();
      bridge.stop();
    },
  };
}

/**
 * Whether a note placed at `point` (its middle, as `addBlock` centers it) is whole in the room
 * the rail and the zoom card leave.
 */
function clear(point: Point, zoom = 1): boolean {
  const box = { x: point.x - 160, y: point.y - 90, w: 320, h: 180 };
  const screen = {
    left: box.x * zoom,
    top: box.y * zoom,
    right: (box.x + box.w) * zoom,
    bottom: (box.y + box.h) * zoom,
  };
  const underCard = screen.right > 560 && screen.bottom > 380;
  return screen.left >= 72 && screen.top >= 0 && screen.right <= 800 && screen.bottom <= 600 &&
    !underCard;
}

Deno.test("keyboard placement: the first goes to the middle of the room the rail leaves", async () => {
  await withPage(async () => {
    const board = await openBoard([], []);
    const placed = board.controller.placeNote();
    assertEquals(placed.follow, false);
    assert(clear(placed.point), JSON.stringify(placed.point));
    // The middle of the canvas (400) is moved right by the rail's width, not left under it.
    assert(board.controller.middle().x > 400);
    board.done();
  });
});

Deno.test("keyboard placement: with a block selected the next goes right of it, level with it", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a", 80, 40)], ["a"]);
    const placed = board.controller.placeNote();
    assertEquals(placed.point, { x: 80 + 320 + 24 + 160, y: 40 + 90 });
    board.done();
  });
});

Deno.test("keyboard placement: with nothing selected the next goes right of the last one placed", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a", 80, 40)], []);
    board.controller.placed("a", false);
    const placed = board.controller.placeNote();
    assertEquals(placed.point, { x: 80 + 320 + 24 + 160, y: 40 + 90 });
    // A last block that has gone from the board is no anchor: the middle of the room.
    board.controller.placed("gone", false);
    const middle = board.controller.placeNote();
    assert(clear(middle.point));
    board.done();
  });
});

Deno.test("keyboard placement: never under the rail or the zoom card, however full the room", async () => {
  await withPage(async () => {
    const blocks: SceneBlock[] = [];
    const board = await openBoard(blocks, []);
    for (let index = 0; index < 8; index++) {
      const placed = board.controller.placeNote();
      if (!placed.follow) assert(clear(placed.point), `${index}: ${JSON.stringify(placed.point)}`);
      blocks.push(note(`n${index}`, placed.point.x - 160, placed.point.y - 90));
      board.controller.placed(`n${index}`, false);
    }
    board.done();
  });
});

Deno.test("keyboard placement: a block placed out of view glides the view to it, once, at the same zoom", async () => {
  await withPage(async () => {
    const far = note("far", 9_000, 9_000);
    const board = await openBoard([far], []);
    board.controller.placed("far", true);
    assertEquals(board.glides.length, 1);
    const [camera] = board.glides;
    assert(camera !== undefined);
    assertEquals(camera.zoom, 1);
    // The room's middle (screen x 436, y 300) holds the block's middle.
    assertEquals(camera.x + 436, 9_000 + 160);
    assertEquals(camera.y + 300, 9_000 + 90);
    // One placed in view, or one that is not there, glides nowhere.
    board.controller.placed("far", false);
    board.controller.placed("missing", true);
    assertEquals(board.glides.length, 1);
    board.done();
  });
});

Deno.test("keyboard placement: zoomed out the same room holds more in board units", async () => {
  await withPage(async () => {
    const board = await openBoard([], [], 0.5);
    const placed = board.controller.placeNote();
    assertEquals(placed.follow, false);
    assert(clear(placed.point, 0.5));
    board.done();
  });
});
