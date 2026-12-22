/**
 * @module
 * Undo and redo in the open board (#196): the blocks a step changed are selected once its
 * change arrives, the camera stays put, a step whose blocks are all off screen says so with
 * Show, the later changes of others it kept are named, a refusal is said in a sentence, and held
 * keys send one step at a time.
 */
import { type BoardMessage, messageText } from "../src/boardMessage.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { BoardScene, SceneBlock } from "@notorious/canvas";
import { taskFrames } from "../src/eventFrames.ts";
import { BoardController } from "../src/boardController.ts";
import { Bridge } from "../src/bridge.ts";
import type { EditAction } from "../src/editing/editController/editTypes.ts";
import type { BoardSnapshot } from "../src/types.ts";
import { anyOnScreen } from "../src/historyStep.ts";
import { useUndoToastStore } from "../src/undoToastStore.ts";
import { fakeCore, settle } from "./fakeCore.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const TOPIC = `board/${BOARD}`;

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
 * A scene that keeps blocks and the selection as the real one does, with the camera at the
 * board's origin on an 800 by 600 screen, and records every call.
 */
function fakeScene(
  calls: string[],
  revealed: (readonly string[])[],
  glides: unknown[],
): BoardScene {
  // The blocks and the selection, kept as the real scene keeps them.
  const blocks = new Map<string, SceneBlock>();
  let selection: readonly string[] = [];
  const keep = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const block of list) blocks.set(String(Reflect.get(Object(block), "id")), block);
  };
  const kept = new Map<string, (values: readonly unknown[]) => unknown>([
    ["load", (values) => {
      blocks.clear();
      keep(values[0]);
    }],
    ["apply", (values) => {
      const patch: unknown = values[0];
      keep(Reflect.get(Object(patch), "blocks"));
      const removed: unknown = Reflect.get(Object(patch), "removed");
      if (Array.isArray(removed)) { for (const id of removed) blocks.delete(String(id)); }
    }],
    ["block", (values) => blocks.get(String(values[0]))],
    ["blocks", () => [...blocks.values()]],
    ["setSelection", (values) => {
      const ids: unknown = values[0];
      selection = Array.isArray(ids) ? ids.map(String) : [];
    }],
    ["glideTo", (values) => void glides.push(values[0])],
    ["revealBlocks", (values) => {
      const ids: unknown = values[0];
      revealed.push(Array.isArray(ids) ? ids.map(String) : []);
    }],
  ]);
  // Every member is a recorded call, the kept ones answered from the state above; the camera
  // and the screen are fixed.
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
      const own = typeof property === "string" ? kept.get(property) : undefined;
      return (...values: unknown[]) => {
        calls.push(String(property));
        return own?.(values);
      };
    },
  });
  if (!isScene(scene)) throw new Error("the stand-in scene answers");
  return scene;
}

/**
 * Whether a stand-in answers the scene's members the controller calls.
 */
function isScene(value: object): value is BoardScene {
  return ["load", "apply", "setSelection", "revealBlocks"].every((member) =>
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
 * An open board holding `blocks`, whose core answers each `board.history` with the next of
 * `answers` (a value, or an error for a refusal from the bridge), with what reaches the person.
 */
async function openBoard(blocks: readonly SceneBlock[], answers: unknown[]) {
  const calls: string[] = [];
  const revealed: (readonly string[])[] = [];
  const glides: unknown[] = [];
  // Each board starts with no undo toast, as a page that just opened.
  useUndoToastStore.getState().told(null);
  const said: { text: string; action: EditAction | undefined }[] = [];
  const selections: (readonly string[])[] = [];
  const asked: string[] = [];
  // The core counts the steps in flight at once, and answers each a moment later.
  let open = 0;
  let mostOpen = 0;
  const core = fakeCore({
    snapshot: () => Promise.resolve({ name: "board.snapshot", data: snapshot(blocks) }),
    answer: async (method, params) => {
      if (method !== "board.history") return null;
      asked.push(String(Reflect.get(Object(params), "step")));
      open++;
      mostOpen = Math.max(mostOpen, open);
      await settle(2);
      open--;
      return answers.shift() ?? { ok: false, code: "missing", message: "nothing to undo" };
    },
  });
  // The chrome records what reaches the person: the selection and what is said.
  const bridge = new Bridge(core.bindings);
  const chrome = {
    tool: () => {},
    camera: () => {},
    selection: (ids: readonly string[]) => void selections.push([...ids]),
    menu: () => {},
    message: (text: BoardMessage, action?: EditAction) =>
      void said.push({ text: messageText(text), action }),
    peers: () => {},
  };
  const scene = fakeScene(calls, revealed, glides);
  const controller = new BoardController(
    BOARD,
    bridge,
    chrome,
    null,
    () => Promise.resolve(scene),
    taskFrames(),
  );
  await controller.open(hostElement());
  const done = () => {
    controller.close();
    bridge.stop();
  };
  return {
    controller,
    core,
    scene,
    calls,
    revealed,
    glides,
    said,
    selections,
    asked,
    mostOpen: () => mostOpen,
    done,
  };
}

/**
 * A patch at change `seq` holding `blocks` and removing `removed`.
 */
function patch(seq: number, blocks: readonly SceneBlock[], removed: readonly string[] = []) {
  return { board: BOARD, seq, blocks, removed, connectors: [], disconnected: [] };
}

Deno.test("history steps: undoing a move of three blocks selects all three, camera still", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a"), note("b", 400), note("c", 0, 300)], [
      { ok: true, seq: 1, history: { undo: 0, redo: 1 }, touched: ["a", "b", "c"] },
    ]);
    await board.controller.history("undo");
    assertEquals(board.scene.selection, ["a", "b", "c"]);
    assertEquals(board.selections.at(-1), ["a", "b", "c"]);
    assertEquals(board.said, [], "nothing to say when they are on screen");
    assert(!board.calls.includes("setCamera") && !board.calls.includes("revealBlocks"));
    board.done();
  });
});

/**
 * The undo toast's line naming whose later changes the last step kept, or null.
 */
function keptLine(): string | null | undefined {
  return useUndoToastStore.getState().toast?.kept;
}

Deno.test("history steps: a step whose blocks are all off screen glides there at its zoom (#2028)", async () => {
  await withPage(async () => {
    const board = await openBoard([note("far", 5_000, 5_000)], [
      { ok: true, seq: 1, touched: ["far"] },
    ]);
    await board.controller.history("undo");
    assertEquals(board.scene.selection, ["far"]);
    assertEquals(board.said, [], "the toast names the step, not a message");
    assertEquals(useUndoToastStore.getState().toast?.step, "undo");
    // One glide, at the same zoom, to a camera that shows the block.
    assertEquals(board.glides.length, 1);
    const [glide] = board.glides;
    const camera = {
      x: Number(Reflect.get(Object(glide), "x")),
      y: Number(Reflect.get(Object(glide), "y")),
      zoom: Number(Reflect.get(Object(glide), "zoom")),
    };
    assertEquals(camera.zoom, 1);
    const far = { x: 5_000, y: 5_000, w: 320, h: 180 };
    assert(anyOnScreen([far], camera, { width: 800, height: 600 }), "the block shows after");
    board.done();
  });
});

Deno.test("history steps: a block partly on screen counts as on screen", async () => {
  await withPage(async () => {
    const board = await openBoard([note("edge", -300, -100)], [
      { ok: true, seq: 1, touched: ["edge"] },
    ]);
    await board.controller.history("redo");
    assertEquals(board.said, []);
    assertEquals(board.glides, [], "a block on screen leaves the camera where it is");
    assertEquals(board.scene.selection, ["edge"]);
    board.done();
  });
});

Deno.test("history steps: an undo answered before its change arrives selects once it does", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a")], [
      { ok: true, seq: 2, history: { undo: 0, redo: 1 }, touched: ["back"] },
    ]);
    await board.controller.history("undo");
    assertEquals(board.scene.selection, [], "the removed block is not back yet");
    board.core.push(TOPIC, "board.patch", patch(2, [note("back", 10, 10)]));
    await settle();
    assertEquals(board.scene.selection, ["back"]);
    board.done();
  });
});

Deno.test("history steps: undoing an addition leaves the selection empty", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a")], [{ ok: true, seq: 1, touched: [] }]);
    board.controller.select(["a"]);
    await board.controller.history("undo");
    assertEquals(board.scene.selection, []);
    board.done();
  });
});

Deno.test("history steps: an older core naming no blocks leaves the selection alone", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a"), note("b")], [{ ok: true, seq: 1 }]);
    board.controller.select(["b"]);
    await board.controller.history("undo");
    assertEquals(board.scene.selection, ["b"]);
    assertEquals(board.said, []);
    board.done();
  });
});

Deno.test("history steps: a later change of someone else's that the undo kept is named", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a")], [
      { ok: true, seq: 1, touched: ["a"], kept: ["Cy"] },
      { ok: true, seq: 1, touched: [], kept: ["Cy", null] },
    ]);
    // The undo toast carries the kept line (#2028), each step's in turn.
    await board.controller.history("undo");
    assertEquals(keptLine(), "Kept Cy's later change");
    await board.controller.history("undo");
    assertEquals(keptLine(), "Kept Cy's and someone else's later changes");
    assertEquals(board.said, []);
    board.done();
  });
});

Deno.test("history steps: an off-screen step that kept a change glides there and names it", async () => {
  await withPage(async () => {
    const board = await openBoard([note("far", -9_000, 0)], [
      { ok: true, seq: 1, touched: ["far"], kept: ["Scout"] },
    ]);
    await board.controller.history("undo");
    assertEquals(keptLine(), "Kept Scout's later change");
    assertEquals(board.glides.length, 1, "the camera glides to the change");
    assertEquals(board.said, []);
    board.done();
  });
});

Deno.test("history steps: a refusal is said as a sentence, naming who got in the way", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a")], [
      { ok: false, code: "missing", message: "can't undo: Cy removed that block" },
      { ok: false, code: "conflict", message: "can't undo: Cy changed it since" },
      { ok: false, code: "missing", message: "nothing to redo" },
    ]);
    board.controller.select(["a"]);
    await board.controller.history("undo");
    await board.controller.history("undo");
    await board.controller.history("redo");
    assertEquals(board.said.map((each) => each.text), [
      "Can't undo: Cy removed that block",
      "Can't undo: Cy changed it since",
      "Nothing to redo",
    ]);
    assertEquals(board.scene.selection, ["a"], "a refused step changes no selection");
    board.done();
  });
});

Deno.test("history steps: held Ctrl+Z sends one step at a time, in order, none twice", async () => {
  await withPage(async () => {
    const answers = Array.from({ length: 5 }, () => ({ ok: true, seq: 1, touched: ["a"] }));
    const board = await openBoard([note("a")], answers);
    await Promise.all([
      board.controller.history("undo"),
      board.controller.history("undo"),
      board.controller.history("redo"),
      board.controller.history("undo"),
      board.controller.history("undo"),
    ]);
    assertEquals(board.asked, ["undo", "undo", "redo", "undo", "undo"]);
    assertEquals(board.mostOpen(), 1, "never two steps in flight");
    board.done();
  });
});

Deno.test("history steps: hostile: prototype ids select as ids; script-shaped names stay text", async () => {
  await withPage(async () => {
    const words = PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9_-]{1,64}$/.test(each));
    const board = await openBoard(words.map((word) => note(word)), [
      { ok: true, seq: 1, touched: [...words, "missing"], kept: ["<img src=x onerror=alert(1)>"] },
    ]);
    await board.controller.history("undo");
    assertEquals(board.scene.selection, words, "an id not on the board is left out");
    // The name is kept as text in the toast's line, never read as markup.
    assertEquals(keptLine(), "Kept <img src=x onerror=alert(1)>'s later change");
    board.done();
  });
});

Deno.test("history steps: hostile: an answer naming too many blocks is shown, never acted on", async () => {
  await withPage(async () => {
    const board = await openBoard([note("a")], [
      { ok: true, seq: 1, touched: Array.from({ length: 100_001 }, (_, at) => `b${at}`) },
    ]);
    board.controller.select(["a"]);
    await board.controller.history("undo");
    assertEquals(board.scene.selection, ["a"]);
    assertEquals(board.said.length, 1, "the unreadable answer is said");
    board.done();
  });
});
