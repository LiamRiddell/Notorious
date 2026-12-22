/**
 * @module
 * The active layer on an open board (#140, ADR-0134): the layer the person's new blocks go on is
 * kept per person and never saved. A click on a layer's row makes it active, unless it is hidden,
 * locked or unknown, which is said; every `board.block.add` naming no layer is sent onto it; a
 * layer edit from anyone that hides, locks or removes it puts the person back on Default; and
 * Move to layer sends one call for the selection.
 */
import { type BoardMessage, messageText } from "../src/boardMessage.ts";
import { assert, assertEquals } from "@std/assert";
import type { BoardScene, SceneBlock } from "@notorious/canvas";
import { DEFAULT_LAYER, DEFAULT_LAYER_ID, type Layer } from "@notorious/protocol";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { taskFrames } from "../src/eventFrames.ts";
import { BoardController } from "../src/boardController.ts";
import { Bridge } from "../src/bridge.ts";
import type { BoardSnapshot } from "../src/types.ts";
import { fakeCore, settle } from "./fakeCore.ts";

const BOARD = "01JB8Q00000000000000000BRD";

const REVIEW: Layer = { id: "layer-review", name: "Review", z: "V", hidden: false, locked: false };

/**
 * A sticky at the origin, as the board sends it.
 */
function sticky(id: string): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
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
 * The board's first event: one sticky, on Default and "Review".
 */
function snapshot(): BoardSnapshot {
  return {
    board: BOARD,
    seq: 1,
    blocks: [sticky("a")],
    connectors: [],
    locks: [],
    presence: [],
    session: "s1",
    results: [],
    layers: [DEFAULT_LAYER, REVIEW],
  };
}

/**
 * A scene that keeps its blocks and selection; every other member does nothing.
 */
function fakeScene(): BoardScene {
  // The blocks and the selection, kept as the real scene keeps them; every other member is a
  // function that does nothing.
  const blocks = new Map<string, SceneBlock>();
  let selection: readonly string[] = [];
  const kept = new Map<string, (values: readonly unknown[]) => unknown>([
    ["load", (values) => {
      const list: unknown = values[0];
      if (!Array.isArray(list)) return;
      for (const block of list) blocks.set(String(Reflect.get(Object(block), "id")), block);
    }],
    ["block", (values) => blocks.get(String(values[0]))],
    ["blocks", () => [...blocks.values()]],
    ["setSelection", (values) => {
      const ids: unknown = values[0];
      selection = Array.isArray(ids) ? ids.map(String) : [];
    }],
  ]);
  // The scene's own state the controller reads as properties, then the members above.
  const scene = new Proxy({}, {
    get: (_target, property) => {
      if (property === "then") return undefined;
      // The chat seams the controller follows: it shows the preview difference and takes it away.
      if (property === "chat") return { showDifference: () => false };
      if (property === "selection") return selection;
      if (property === "connectorSelection") return [];
      if (property === "camera") return { x: 0, y: 0, zoom: 1 };
      if (property === "viewport") return { width: 800, height: 600 };
      if (property === "busy") return false;
      if (property === "lockedCount") return 0;
      const own = typeof property === "string" ? kept.get(property) : undefined;
      return (...values: unknown[]) => own?.(values);
    },
  });
  if (!isScene(scene)) throw new Error("the stand-in scene answers");
  return scene;
}

/**
 * Whether a stand-in answers the scene members the controller calls.
 */
function isScene(value: object): value is BoardScene {
  return ["load", "setSelection"].every((member) => Reflect.get(value, member) !== undefined);
}

/**
 * Runs `run` with the page globals a board reads while it opens, put back after.
 */
async function withPage(run: () => Promise<void>): Promise<void> {
  // The globals a board reads while it opens, saved first and put back as they were after.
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
  // Stand-ins that answer what the controller asks of the page and draw nothing.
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
  const answers = (value: object): value is HTMLElement =>
    ["clientWidth", "getBoundingClientRect", "focus"].every((member) =>
      Reflect.get(value, member) !== undefined
    );
  if (!answers(host)) throw new Error("the stand-in element answers");
  return host;
}

/**
 * The commands of every `board.run` the page sent, as JSON, oldest first.
 */
function runCommands(sent: readonly unknown[]): string[] {
  return sent.map((params) => JSON.stringify(Reflect.get(Object(params), "commands")));
}

/**
 * An open board with Default and "Review", what it said, the layers the chrome heard, and the
 * commands it sent.
 */
async function openBoard() {
  const said: string[] = [];
  const heard: string[] = [];
  const runs: unknown[] = [];
  const core = fakeCore({
    snapshot: () => Promise.resolve({ name: "board.snapshot", data: snapshot() }),
    answer: (method, params) => {
      if (method === "board.run") runs.push(params);
      return Promise.resolve({ ok: true, seq: 2 });
    },
  });
  const bridge = new Bridge(core.bindings);
  const chrome = {
    tool: () => {},
    camera: () => {},
    selection: () => {},
    menu: () => {},
    message: (text: BoardMessage | null) =>
      void (text === null ? null : said.push(messageText(text))),
    peers: () => {},
    layers: (layers: readonly Layer[], active: string) =>
      void heard.push(`${layers.map((layer) => layer.name).join(" ")} / ${active}`),
  };
  const controller = new BoardController(
    BOARD,
    bridge,
    chrome,
    null,
    () => Promise.resolve(fakeScene()),
    taskFrames(),
  );
  await controller.open(hostElement());
  await settle(10);
  // Each layer edit arrives as a patch from the board, numbered after the last.
  let seq = 1;
  const push = (layers: readonly Layer[]) =>
    core.push(`board/${BOARD}`, "board.patch", {
      board: BOARD,
      seq: ++seq,
      blocks: [],
      removed: [],
      connectors: [],
      disconnected: [],
      layers,
    });
  const done = () => {
    controller.close();
    bridge.stop();
  };
  return { controller, said, heard, runs, push, done };
}

const ADD = { command: "board.block.add", input: { block: { kind: "sticky", x: 0, y: 0 } } };

Deno.test("active layer: Default at first, and a click on a row makes the layer active", async () => {
  await withPage(async () => {
    const board = await openBoard();
    assertEquals(board.controller.activeLayer, DEFAULT_LAYER_ID);
    assertEquals(board.heard, ["Default Review / default"]);
    // Any case or look-alike of the name finds the layer.
    board.controller.setActiveLayer("REVIEW");
    assertEquals(board.controller.activeLayer, REVIEW.id);
    assertEquals(board.heard.at(-1), "Default Review / layer-review");
    board.done();
  });
});

Deno.test("active layer: a new block goes on it, one naming its layer keeps it", async () => {
  await withPage(async () => {
    const board = await openBoard();
    // On Default, the add is sent as it is.
    await board.controller.run([ADD]);
    board.controller.setActiveLayer("Review");
    await board.controller.run([ADD]);
    const named = { ...ADD, input: { block: { ...ADD.input.block, layer: "Default" } } };
    await board.controller.run([named]);
    const sent = runCommands(board.runs);
    assertEquals(sent.length, 3);
    assert(!(sent[0] ?? "").includes('"layer"'), sent[0]);
    assert((sent[1] ?? "").includes('"layer":"Review"'), sent[1]);
    assert((sent[2] ?? "").includes('"layer":"Default"'), sent[2]);
    board.done();
  });
});

Deno.test("active layer: an unknown, hidden or locked layer is refused in words", async () => {
  await withPage(async () => {
    const board = await openBoard();
    board.controller.setActiveLayer("Nowhere");
    board.push([DEFAULT_LAYER, { ...REVIEW, hidden: true }]);
    await settle(20);
    board.controller.setActiveLayer("Review");
    board.push([DEFAULT_LAYER, { ...REVIEW, locked: true }]);
    await settle(20);
    board.controller.setActiveLayer("Review");
    assertEquals(board.controller.activeLayer, DEFAULT_LAYER_ID);
    assertEquals(board.said, [
      "No layer is named Nowhere",
      "Show and unlock Review to add blocks to it",
      "Show and unlock Review to add blocks to it",
    ]);
    board.done();
  });
});

Deno.test("active layer: hidden, locked or removed by anyone, the person is on Default again", async () => {
  await withPage(async () => {
    const board = await openBoard();
    for (const change of [{ hidden: true }, { locked: true }, null]) {
      board.push([DEFAULT_LAYER, REVIEW]);
      await settle(20);
      board.controller.setActiveLayer("Review");
      assertEquals(board.controller.activeLayer, REVIEW.id);
      board.push(change === null ? [DEFAULT_LAYER] : [DEFAULT_LAYER, { ...REVIEW, ...change }]);
      await settle(20);
      assertEquals(board.controller.activeLayer, DEFAULT_LAYER_ID, JSON.stringify(change));
    }
    // A rename keeps it: the layer is the same one.
    board.push([DEFAULT_LAYER, REVIEW]);
    await settle(20);
    board.controller.setActiveLayer("Review");
    board.push([DEFAULT_LAYER, { ...REVIEW, name: "Checked" }]);
    await settle(20);
    assertEquals(board.controller.activeLayer, REVIEW.id);
    board.done();
  });
});

Deno.test("active layer: Move to layer sends one call for the selection, none for nothing", async () => {
  await withPage(async () => {
    const board = await openBoard();
    await board.controller.moveToLayer("Review");
    assertEquals(board.runs.length, 0, "nothing selected, nothing sent");
    board.controller.select(["a"]);
    await board.controller.moveToLayer("Review");
    assertEquals(runCommands(board.runs), [
      JSON.stringify([
        { command: "board.block.move_to_layer", input: { ids: ["a"], layer: "Review" } },
      ]),
    ]);
    board.done();
  });
});

Deno.test("active layer: prototype names are names no layer has", async () => {
  await withPage(async () => {
    const board = await openBoard();
    await expectPrototypeUntouched(() => {
      for (const word of PROTOTYPE_WORDS) board.controller.setActiveLayer(word);
    });
    assertEquals(board.controller.activeLayer, DEFAULT_LAYER_ID);
    assertEquals(board.said.length, PROTOTYPE_WORDS.length);
    board.done();
  });
});
