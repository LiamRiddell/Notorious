/**
 * @module
 * A press on a connection dot of a stored mind map node while mind maps are held back (ADR-0549):
 * the controller sends the ordinary `board.block.add_connected`, never `board.mindmap.child`, so a
 * held map has no control that does nothing; with the hold off the same press adds a map child.
 * Hostile: prototype words as ids.
 */
import { type BoardMessage, messageText } from "../src/boardMessage.ts";
import { assertEquals } from "@std/assert";
import {
  type BoardScene,
  mapNodesAreDrawn,
  type SceneBlock,
  type SceneEvents,
} from "@notorious/canvas";
import { FEATURES, PLUGIN_IDS } from "@notorious/plugins";
import { applyPagePlugins } from "../src/pagePlugins.ts";
import { taskFrames } from "../src/eventFrames.ts";
import { BoardController } from "../src/boardController.ts";
import { Bridge } from "../src/bridge.ts";
import type { BoardSnapshot } from "../src/types.ts";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { fakeCore, settle } from "./fakeCore.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A note at the origin, as the board sends it.
 */
function note(id: string, collapsed = false): SceneBlock {
  return {
    id,
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 180,
    title: id,
    text: "",
    parent: null,
    collapsed,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
  };
}

/**
 * The board's first event, holding `blocks`.
 */
function snapshot(blocks: readonly SceneBlock[]): BoardSnapshot {
  return {
    board: BOARD,
    seq: 1,
    blocks,
    connectors: [],
    locks: [],
    presence: [],
    session: "s1",
    results: [],
  };
}

/**
 * A scene that keeps blocks and the selection, and records every other call by name.
 */
function fakeScene(calls: string[]): BoardScene {
  // The blocks and the selection, kept as the real scene keeps them; every other member is a
  // recorded call.
  const blocks = new Map<string, SceneBlock>();
  let selection: readonly string[] = [];
  const kept = new Map<string, (values: readonly unknown[]) => unknown>([
    ["load", (values) => {
      const list: unknown = values[0];
      if (!Array.isArray(list)) return;
      for (const block of list) blocks.set(String(Reflect.get(Object(block), "id")), block);
    }],
    ["block", (values) => blocks.get(String(values[0]))],
    // The real scene says no block is a map node while the page draws none (held back).
    ["isMapNode", () => mapNodesAreDrawn()],
    ["connectorsTouching", () => []],
    ["blocks", () => [...blocks.values()]],
    ["setSelection", (values) => {
      const ids: unknown = values[0];
      selection = Array.isArray(ids) ? ids.map(String) : [];
    }],
  ]);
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
      return (...values: unknown[]) => {
        calls.push(`${String(property)}${values.length === 1 ? ` ${String(values[0])}` : ""}`);
        return own?.(values);
      };
    },
  });
  if (!isScene(scene)) throw new Error("the stand-in scene answers");
  return scene;
}

/**
 * Whether a stand-in answers the scene members the controller calls.
 */
function isScene(value: object): value is BoardScene {
  return ["load", "setSelection", "setReadOnly"].every((member) =>
    Reflect.get(value, member) !== undefined
  );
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
 * An open board holding an open note "a" and a collapsed note "b", with the scene's events, the
 * commands of every `board.run` the page sent, and what reached the person.
 */
async function openBoard() {
  // A core that answers every write and keeps the commands it was sent.
  const calls: string[] = [];
  const said: string[] = [];
  const runs: string[] = [];
  const views: string[] = [];
  const core = fakeCore({
    snapshot: () =>
      Promise.resolve({ name: "board.snapshot", data: snapshot([note("a"), note("b", true)]) }),
    answer: (method, params) => {
      if (method === "board.run") {
        runs.push(JSON.stringify(Reflect.get(Object(params), "commands")));
      }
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
    // The view commands a press ran (a pressed play glyph runs Play, #182).
    command: (name: string, input: unknown) => void views.push(JSON.stringify([name, input])),
  };
  // The scene's events, as the controller hands them to the scene it makes.
  let heard: SceneEvents | undefined;
  const controller = new BoardController(
    BOARD,
    bridge,
    chrome,
    null,
    (_host, events) => {
      heard = events;
      return Promise.resolve(fakeScene(calls));
    },
    taskFrames(),
  );
  await controller.open(hostElement());
  await settle(10);
  if (heard === undefined) throw new Error("the scene was made");
  const events = heard;
  const done = () => {
    controller.close();
    bridge.stop();
  };
  return { controller, events, runs, said, views, done };
}

Deno.test("held, a press on a stored map node's dot adds an ordinary connected block, never a map child", async () => {
  await withPage(async () => {
    const board = await openBoard();
    withHeld(() => board.events.quickCreate?.("a", "right"));
    await settle(10);
    assertEquals(board.runs.length, 1);
    const [call] = JSON.parse(board.runs[0] ?? "[]");
    assertEquals(call.command, "board.block.add_connected");
    assertEquals(call.input.id, "a");
    board.done();
  });
});

Deno.test("not held, the same press on a map node adds a map child, as before", async () => {
  await withPage(async () => {
    const board = await openBoard();
    board.events.quickCreate?.("a", "right");
    await settle(10);
    const [call] = JSON.parse(board.runs[0] ?? "[]");
    assertEquals(call.command, "board.mindmap.child");
    board.done();
  });
});

Deno.test("hostile: held, a node named by a prototype word still gets an ordinary connected block", async () => {
  await withPage(async () => {
    const board = await openBoard();
    await expectPrototypeUntouched(async () => {
      withHeld(() => {
        for (const id of PROTOTYPE_WORDS) board.events.quickCreate?.(id, "left");
      });
      await settle(10);
    });
    assertEquals(board.runs.every((run) => run.includes("board.block.add_connected")), true);
    board.done();
  });
});

/**
 * Runs `body` with every plugin on and every feature held back, as the shipped core says, and the
 * page put back after.
 */
function withHeld(body: () => void): void {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: FEATURES.map((feature) => feature.id) },
  });
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}
