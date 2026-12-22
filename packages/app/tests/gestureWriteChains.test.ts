/**
 * @module
 * An undo or redo waits for the chains of writes under way when it is asked for (#1326,
 * ../src/writeChains.ts). Ordinary: Ctrl+Z pressed the moment a block is dropped, with Connect
 * blocks brought close on, lands after the connectors and takes back the whole drop, the move and
 * its connectors sent under one gesture's group so they are one undo step (ADR-0417, U1); a pen line the board would not read is drawn before the undo; an import's last run
 * lands before it. Boundary: with the preference off the undo still waits for the move alone. The
 * paths people take: a refused move, a core that stops mid-drag, a held Ctrl+Z through a slow drop,
 * and Keep as drawing taken with Ctrl+Z straight after, which never waits for itself.
 */
import { type BoardMessage, messageText } from "../src/boardMessage.ts";
import "./strokeStandIn.ts";
// Joining blocks brought close is the connectors plugin's (ADR-0397).
import "#connectors-page";
import { assert, assertEquals } from "@std/assert";
import type { BoardScene, SceneBlock, SceneEvents } from "@notorious/canvas";
import type { StrokePoint } from "@notorious/model/blocks";
import { importJsonCanvas } from "@notorious/model/import";
import { GESTURE_GROUP_PREFIX } from "@notorious/protocol";
import { taskFrames } from "../src/eventFrames.ts";
import { BoardController } from "../src/boardController.ts";
import { Bridge } from "../src/bridge.ts";
import type { EditAction } from "../src/editing/editController/editTypes.ts";
import type { BoardSnapshot } from "../src/types.ts";
import { fakeCore, settle } from "./fakeCore.ts";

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
 * The board's first event, holding `blocks`, at change 1.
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
 * A scene holding `blocks` with the pen as its tool, which answers every other member with
 * nothing, as a scene with no frames, no locks and nothing selected does.
 */
function fakeScene(blocks: readonly SceneBlock[]): BoardScene {
  const held = new Map(blocks.map((block) => [block.id, block]));
  const answers = new Map<string, (values: readonly unknown[]) => unknown>([
    ["block", (values) => held.get(String(values[0]))],
    ["blocks", () => [...held.values()]],
    ["frames", () => []],
    ["blocksMeeting", () => []],
    ["center", () => ({ x: 0, y: 0 })],
  ]);
  const scene = new Proxy({}, {
    get: (_target, property) => {
      if (property === "then") return undefined;
      // The chat seams the controller follows: it shows the preview difference and takes it away.
      if (property === "chat") return { showDifference: () => false };
      if (property === "selection" || property === "connectorSelection") return [];
      if (property === "camera") return { x: 0, y: 0, zoom: 1 };
      if (property === "viewport") return { width: 800, height: 600 };
      if (property === "busy") return false;
      if (property === "tool") return "stroke";
      const own = typeof property === "string" ? answers.get(property) : undefined;
      return (...values: unknown[]) => own?.(values);
    },
  });
  if (!isScene(scene)) throw new Error("the stand-in scene answers");
  return scene;
}

/**
 * Whether a stand-in answers the scene's members the controller calls.
 */
function isScene(value: object): value is BoardScene {
  return ["load", "apply", "setSelection", "blocks"].every((member) =>
    Reflect.get(value, member) !== undefined
  );
}

/**
 * Runs `run` with the page globals a board reads while it opens, put back after.
 */
async function withPage(run: () => Promise<void>): Promise<void> {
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
  // The page's globals, set for the board and put back as they were after.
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
  const members = ["clientWidth", "getBoundingClientRect", "focus"];
  const answers = (value: object): value is HTMLElement =>
    members.every((member) => Reflect.get(value, member) !== undefined);
  if (!answers(host)) throw new Error("the stand-in element answers");
  return host;
}

/**
 * The first command of a `board.run`'s commands.
 */
function allCommands(params: unknown): string {
  const commands: unknown = Reflect.get(Object(params), "commands");
  const list: unknown[] = Array.isArray(commands) ? commands : [];
  return list.map((call) => String(Reflect.get(Object(call), "command"))).join(" + ");
}

/**
 * The first command of a run's parameters.
 */
function firstCommand(params: unknown): string {
  const commands: unknown = Reflect.get(Object(params), "commands");
  const first: unknown = Array.isArray(commands) ? commands[0] : undefined;
  return String(Reflect.get(Object(first), "command"));
}

/**
 * How a test's core treats a change it is sent: held until the test lets its answer go, refused,
 * or never answered because the core stopped.
 */
interface CoreRules {
  readonly hold?: string;
  readonly refuse?: string;
  readonly stop?: string;
}

/**
 * A core that applies each change and each step the moment it arrives, as the real one does, and
 * keeps the undo and redo stacks as the names of each change's first command. The answer to the
 * change `rules.hold` names waits until the test calls `release`.
 */
function historyCore(rules: CoreRules) {
  // What reached the core in order, its undo and redo stacks, and the answer held back.
  const arrived: string[] = [];
  // Every command of each run, in order, as one text a run.
  const runs: string[] = [];
  const done: string[] = [];
  const undone: string[] = [];
  // The group each change on the undo stack was sent under, and every group sent.
  const groups: (string | null)[] = [];
  const sent: (string | null)[] = [];
  const held = Promise.withResolvers<void>();
  const depth = () => ({ undo: done.length, redo: undone.length });
  const run = async (params: unknown) => {
    const command = firstCommand(params);
    arrived.push(`run ${command}`);
    runs.push(allCommands(params));
    if (command === rules.stop) throw new Error("The core stopped");
    if (command === rules.refuse) {
      return { ok: false, code: "invalid", message: "can't move that block" };
    }
    const group: unknown = Reflect.get(Object(params), "group");
    const named = typeof group === "string" ? group : null;
    sent.push(named);
    undone.length = 0;
    // A change of the open gesture group merges into the last entry, as the board's history does.
    if (named === null || !named.startsWith(GESTURE_GROUP_PREFIX) || groups.at(-1) !== named) {
      done.push(command);
      groups.push(named);
    }
    const answer = { ok: true, seq: 1, history: depth() };
    if (command === rules.hold) await held.promise;
    return answer;
  };
  const step = (params: unknown) => {
    const which = String(Reflect.get(Object(params), "step"));
    arrived.push(which);
    // An undo moves the last change to the redo stack, and a redo moves it back.
    const [from, to] = which === "undo" ? [done, undone] : [undone, done];
    const top = from.pop();
    if (top === undefined) return { ok: false, code: "missing", message: `nothing to ${which}` };
    to.push(top);
    // A step closes the open group.
    groups.length = done.length;
    groups.fill(null);
    return { ok: true, seq: 1, touched: [], history: depth() };
  };
  const answer = (method: string, params: unknown): Promise<unknown> => {
    if (method === "board.run") return run(params);
    if (method === "board.history") return Promise.resolve(step(params));
    return Promise.resolve(null);
  };
  return { answer, arrived, runs, done, undone, sent, release: () => held.resolve() };
}

/**
 * An open board holding `blocks` over a core that follows `rules`, with the scene's events and
 * what reaches the person.
 */
async function openBoard(blocks: readonly SceneBlock[], rules: CoreRules = {}) {
  const history = historyCore(rules);
  const core = fakeCore({
    snapshot: () => Promise.resolve({ name: "board.snapshot", data: snapshot(blocks) }),
    answer: history.answer,
  });
  // The chrome records what reaches the person: what is said and the actions offered.
  const said: string[] = [];
  const offered: EditAction[] = [];
  const bridge = new Bridge(core.bindings);
  const chrome = {
    tool: () => {},
    camera: () => {},
    selection: () => {},
    menu: () => {},
    message: (text: BoardMessage) => void said.push(messageText(text)),
    offer: (text: string, action: EditAction) => {
      said.push(text);
      offered.push(action);
    },
    peers: () => {},
  };
  // The scene's events, as the controller hands them to the scene it makes.
  let heard: SceneEvents | undefined;
  const scene = fakeScene(blocks);
  const controller = new BoardController(BOARD, bridge, chrome, null, (_host, events) => {
    heard = events;
    return Promise.resolve(scene);
  }, taskFrames());
  await controller.open(hostElement());
  const events = heard;
  if (events === undefined) throw new Error("the board hands its scene the events");
  const done = () => {
    controller.close();
    bridge.stop();
  };
  return { controller, events, history, said, offered, done };
}

const KEEP_PARENTS = { keepParents: true };

Deno.test("write chains: Ctrl+Z the moment a block is dropped takes back the move and its connectors", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a"), note("b", 400)], { hold: "board.block.move" });
    board.controller.setProximityConnect(true);
    board.events.move([{ id: "a", x: 60, y: 0 }], KEEP_PARENTS);
    const undoing = board.controller.history("undo");
    await settle();
    // The move and its connectors reached the core as one change; the undo waits for its answer.
    assertEquals(board.history.runs, ["board.block.move + board.block.connect_near"]);
    board.history.release();
    await undoing;
    assertEquals(board.history.arrived, ["run board.block.move", "undo"]);
    // One gesture is one undo step (ADR-0431): one change, so no undo can land between them.
    assertEquals(board.history.sent.length, 1);
    assertEquals(board.history.done, [], "the one Ctrl+Z took the whole drop back");
    assertEquals(board.history.undone, ["board.block.move"]);
    await board.controller.history("redo");
    assertEquals(board.history.done, ["board.block.move"], "redo brings the whole drop back");
    assertEquals(board.said, []);
    board.done();
  });
});

Deno.test("write chains: with Connect blocks brought close off, the undo takes the move back", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a"), note("b", 400)], { hold: "board.block.move" });
    board.events.move([{ id: "a", x: 60, y: 0 }], KEEP_PARENTS);
    const undoing = board.controller.history("undo");
    board.history.release();
    await undoing;
    assertEquals(board.history.arrived, ["run board.block.move", "undo"]);
    assertEquals(board.history.undone, ["board.block.move"]);
    board.done();
  });
});

Deno.test("write chains: a held Ctrl+Z through a slow drop sends every step after it, in order", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a"), note("b", 400)], { hold: "board.block.move" });
    board.controller.setProximityConnect(true);
    board.events.move([{ id: "a", x: 60, y: 0 }], KEEP_PARENTS);
    const steps = [
      board.controller.history("undo"),
      board.controller.history("undo"),
      board.controller.history("redo"),
    ];
    await settle();
    assertEquals(board.history.runs, ["board.block.move + board.block.connect_near"]);
    board.history.release();
    await Promise.all(steps);
    assertEquals(board.history.arrived.slice(1), [
      "undo",
      "undo",
      "redo",
    ]);
    // The first undo took the whole drop, the second had nothing left, the redo brought it back.
    assertEquals(board.history.done, ["board.block.move"]);
    assertEquals(board.history.undone, []);
    board.done();
  });
});

Deno.test("write chains: a refused move joins nothing, and the undo after it still goes", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a"), note("b", 400)], { refuse: "board.block.move" });
    board.controller.setProximityConnect(true);
    board.events.move([{ id: "a", x: 60, y: 0 }], KEEP_PARENTS);
    await board.controller.history("undo");
    assertEquals(board.history.arrived, ["run board.block.move", "undo"]);
    assertEquals(board.said.length, 2, "the refusal is said, then that nothing is left to undo");
    assertEquals(board.said.at(-1), "Nothing to undo");
    board.done();
  });
});

Deno.test("write chains: a core that stops mid-drop never leaves the undo waiting", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a"), note("b", 400)], { stop: "board.block.move" });
    board.controller.setProximityConnect(true);
    board.events.move([{ id: "a", x: 60, y: 0 }], KEEP_PARENTS);
    await board.controller.history("undo");
    assertEquals(board.history.arrived, ["run board.block.move", "undo"]);
    assert(board.said.some((text) => text.includes("The core stopped")), "the failure is said");
    board.done();
  });
});

/**
 * Samples along corners with the default pressure: a rough rectangle smart drawing reads.
 */
function rectangle(): StrokePoint[] {
  const corners = [[500, 500], [700, 500], [700, 620], [500, 620], [504, 508]] as const;
  const points: StrokePoint[] = [];
  for (let side = 0; side < corners.length - 1; side++) {
    const [fromX, fromY] = corners[side] ?? [0, 0];
    const [toX, toY] = corners[side + 1] ?? [0, 0];
    for (let step = 0; step < 25; step++) {
      const share = step / 25;
      points.push({
        x: fromX + (toX - fromX) * share,
        y: fromY + (toY - fromY) * share,
        pressure: 0.5,
      });
    }
  }
  return points;
}

Deno.test("write chains: a pen line the board would not read is drawn before the undo lands", async () => {
  await withPage(async () => {
    const board = await openBoard([], {
      hold: "board.stroke.recognize",
      refuse: "board.stroke.recognize",
    });
    board.controller.setSmartDrawing(true);
    board.events.ink?.(rectangle(), 1);
    await board.controller.history("undo");
    assertEquals(board.history.arrived, [
      "run board.stroke.recognize",
      "run board.block.add",
      "undo",
    ]);
    assertEquals(board.history.undone, ["board.block.add"], "the undo takes the drawing back");
    board.done();
  });
});

Deno.test("write chains: Keep as drawing then Ctrl+Z at once undoes the drawing, never waiting on itself", async () => {
  await withPage(async () => {
    const board = await openBoard([]);
    board.controller.setSmartDrawing(true);
    board.events.ink?.(rectangle(), 1);
    await settle();
    assertEquals(board.history.done, ["board.stroke.recognize"]);
    const keep = board.offered[0];
    assertEquals(keep?.label, "Keep as drawing");
    keep?.run();
    await board.controller.history("undo");
    await settle();
    assertEquals(board.history.arrived, [
      "run board.stroke.recognize",
      "undo",
      "run board.block.add",
      "undo",
    ]);
    assertEquals(board.history.done, []);
    assertEquals(board.history.undone, ["board.block.add"]);
    board.done();
  });
});

Deno.test("write chains: an undo during an import waits for its last run", async () => {
  await withPage(async () => {
    const result = importJsonCanvas(JSON.stringify({
      nodes: [
        { id: "a", type: "text", text: "A", x: 0, y: 0 },
        { id: "b", type: "text", text: "B", x: 400, y: 0 },
      ],
      edges: [{ id: "e1", fromNode: "a", toNode: "b", notoriousLocked: true }],
    }));
    assert(result.ok);
    // The first run's answer is held while the undo is asked for.
    const board = await openBoard([], { hold: "board.block.add" });
    const importing = board.controller.importBlocks(result);
    const undoing = board.controller.history("undo");
    await settle();
    assertEquals(board.history.arrived, ["run board.block.add"]);
    board.history.release();
    // Every run lands before the undo, which takes the last one back.
    const runs = await importing;
    assert(runs >= 2, "the lock is a run of its own after the line it names");
    await undoing;
    assertEquals(board.history.arrived.length, runs + 1);
    assertEquals(board.history.arrived.at(-2), "run board.block.lock");
    assertEquals(board.history.arrived.at(-1), "undo", "the undo lands after the last run");
    assertEquals(board.history.undone, ["board.block.lock"]);
    board.done();
  });
});
