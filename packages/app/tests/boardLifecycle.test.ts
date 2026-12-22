/**
 * @module
 * Tests for an open board's lifecycle in the page: a board left before its scene is ready (a
 * person clicking into a board and straight back out) leaves no scene behind, and closing a
 * board lets go of everything it listened to, so opening and leaving boards all day keeps no
 * canvas, no WebGL context and no listener alive, and nothing draws on a scene that is gone.
 */
import { type BoardMessage, messageText } from "../src/boardMessage.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { BoardScene, LoadView, SceneBlock, SceneEvents, SceneLock } from "@notorious/canvas";
import { MAX_DOCK_WIDTH, useWindowDockStore } from "../src/windowDock.ts";
import { taskFrames } from "../src/eventFrames.ts";
import { BoardController } from "../src/boardController.ts";
import { type CardsWithHooks } from "../src/boardController/boardControllerTypes.ts";
import { composePage } from "../src/plugins/pageComposition.ts";
import type { BoardPart, BoardPartHost } from "../src/plugins/pagePlugin.ts";
import { Bridge } from "../src/bridge.ts";
import { type FakeCore, fakeCore, type FakeSnapshot, settle } from "./fakeCore.ts";
import type { BoardSnapshot } from "../src/types.ts";
import type { PreviewView } from "../src/boardPreview.ts";

const SNAPSHOT: BoardSnapshot = {
  board: "01JB8Q00000000000000000BRD",
  seq: 1,
  blocks: [],
  connectors: [],
  locks: [],
  presence: [],
  session: "s1",
  results: [],
};

/**
 * Whether a stand-in answers each of `members` the way the code under test reads them, so it can
 * take the place of a `Shape` there: a member that is not undefined.
 */
function answers<Shape extends object>(
  value: object,
  members: readonly (keyof Shape & string)[],
): value is Shape {
  return members.every((member) => Reflect.get(value, member) !== undefined);
}

/**
 * The scene's members the board controller calls while a board opens, loads and closes.
 */
const SCENE_MEMBERS: readonly (keyof BoardScene & string)[] = [
  "load",
  "fit",
  "apply",
  "setLocks",
  "setSelection",
  "destroy",
];

/**
 * A scene that records the calls made to it. It keeps the blocks, the selection and the locks
 * as the real one does, so a test can follow who holds a selected block; every other call is
 * answered with nothing.
 */
function fakeScene(calls: string[]): BoardScene {
  const blocks = new Map<string, SceneBlock>();
  let selection: readonly string[] = [];
  let locks: readonly SceneLock[] = [];
  let session = "";
  // The calls whose state the fake keeps, by name, each given the call's arguments.
  const kept = new Map<string, (values: readonly unknown[]) => unknown>([
    ["load", (values) => {
      blocks.clear();
      const loaded: unknown = values[0];
      if (!Array.isArray(loaded)) return;
      for (const block of loaded) blocks.set(String(Reflect.get(Object(block), "id")), block);
    }],
    ["block", (values) => blocks.get(String(values[0]))],
    ["blocks", () => [...blocks.values()]],
    ["setSelection", (values) => {
      const ids: unknown = values[0];
      selection = Array.isArray(ids) ? ids.map(String) : [];
    }],
    ["setLocks", (values) => {
      const next: unknown = values[0];
      locks = Array.isArray(next) ? next : [];
      session = String(values[1]);
    }],
    ["lockedBy", (values) => {
      const lock = locks.find((entry) => entry.block === values[0]);
      return lock === undefined || lock.holder.session === session ? undefined : lock.holder.name;
    }],
  ]);
  // Every member is a recorded call, the kept ones answered from the state above.
  const scene = new Proxy({}, {
    get: (_target, property) => {
      if (property === "then") return undefined;
      // The chat seams the controller follows: it shows the preview difference and takes it away.
      if (property === "chat") return { showDifference: () => false };
      if (property === "selection") return selection;
      if (property === "connectorSelection") return [];
      if (property === "camera") return { x: 0, y: 0, zoom: 1 };
      if (property === "viewport") return { width: 800, height: 600 };
      const own = typeof property === "string" ? kept.get(property) : undefined;
      return (...values: unknown[]) => {
        calls.push(String(property));
        return own?.(values);
      };
    },
  });
  if (!answers<BoardScene>(scene, SCENE_MEMBERS)) throw new Error("the stand-in scene answers");
  return scene;
}

/**
 * The page globals a board reads while it opens: the theme's colors and whether it is dark,
 * recording who listens to the theme.
 */
function withPage(
  run: (themeListeners: Set<unknown>, frames: () => void) => Promise<void>,
): Promise<void> {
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
  const themeListeners = new Set<unknown>();
  // Animation frames wait until the test runs them with `frames`.
  const waiting: (() => void)[] = [];
  set("document", { documentElement: {} });
  set("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  set("matchMedia", () => ({
    addEventListener: (_type: string, listener: unknown) => themeListeners.add(listener),
    removeEventListener: (_type: string, listener: unknown) => themeListeners.delete(listener),
  }));
  set("requestAnimationFrame", (callback: () => void) => waiting.push(callback));
  // A frame canceled by a closing board never runs.
  set("cancelAnimationFrame", () => {});
  const frames = () => {
    for (const callback of waiting.splice(0)) callback();
  };
  return run(themeListeners, frames).finally(() => {
    for (const [name, had, value] of saved) {
      if (had) set(name, value);
      else Reflect.deleteProperty(globalThis, name);
    }
  });
}

/**
 * A bridge to a core that opens every board on SNAPSHOT, and the fake core behind it.
 */
function fakeBridge(snapshot = () => Promise.resolve(BOARD_EVENT)): {
  bridge: Bridge;
  core: FakeCore;
} {
  const core = fakeCore({ snapshot });
  return { bridge: new Bridge(core.bindings), core };
}

/**
 * The element a board is drawn in, as the controller reads it: its size, its place and the
 * keyboard; the stand-in scene never reads it.
 */
const HOST = hostElement();

/**
 * A stand-in for the board's element, 800 by 600 at the page's top left.
 */
function hostElement(): HTMLElement {
  const box = { x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 };
  const host = {
    clientWidth: box.width,
    clientHeight: box.height,
    getBoundingClientRect: () => ({ ...box, toJSON: () => box }),
    focus: () => {},
  };
  const members = ["clientWidth", "clientHeight", "getBoundingClientRect", "focus"] as const;
  if (!answers<HTMLElement>(host, members)) throw new Error("the stand-in element answers");
  return host;
}

/**
 * The board's first event, as the core sends it.
 */
const BOARD_EVENT: FakeSnapshot = { name: "board.snapshot", data: SNAPSHOT };

const CHROME = {
  tool: () => {},
  camera: () => {},
  selection: () => {},
  menu: () => {},
  message: () => {},
  peers: () => {},
};

/**
 * A card layer that only keeps the hooks the controller gives it.
 */
function fakeCards(): CardsWithHooks {
  return {
    draws: () => true,
    update: () => {},
    shows: () => true,
    onHeight: () => {},
    onDrawn: () => {},
    clear: () => {},
  };
}

Deno.test("board lifecycle: a board left before its scene is ready leaves no scene behind", async () => {
  await withPage(async (themeListeners) => {
    const calls: string[] = [];
    let finish = (_scene: BoardScene) => {};
    const made = new Promise<BoardScene>((resolve) => finish = resolve);
    const { bridge, core } = fakeBridge();
    const controller = new BoardController(SNAPSHOT.board, bridge, CHROME, null, () => made);
    const opening = controller.open(HOST);
    // The person leaves while the scene's WebGL context is still being made.
    controller.close();
    finish(fakeScene(calls));
    await opening;
    assertEquals(
      calls.filter((call) => call === "destroy").length,
      1,
      "the late scene is destroyed",
    );
    assertEquals(calls.filter((call) => call !== "destroy"), [], "and never drawn or loaded");
    assertEquals(themeListeners.size, 0, "nobody listens to the theme");
    assertEquals(core.following(), [], "the board's topic was never followed");
    assertEquals(bridge.topics, []);
  });
});

Deno.test("board lifecycle: closing lets go of the theme, the core and the card layer", async () => {
  await withPage(async (themeListeners) => {
    const calls: string[] = [];
    const { bridge, core } = fakeBridge();
    const cards = fakeCards();
    const scene = fakeScene(calls);
    const controller = new BoardController(
      SNAPSHOT.board,
      bridge,
      CHROME,
      cards,
      () => Promise.resolve(scene),
    );
    await controller.open(HOST);
    assertEquals(themeListeners.size, 1);
    assertEquals(core.following(), [`board/${SNAPSHOT.board}`]);
    assert(calls.includes("load") && calls.includes("fit"), "the snapshot loads and fits");
    controller.close();
    await settle();
    assertEquals(themeListeners.size, 0, "the theme listener is removed");
    assertEquals(core.following(), [], "the board's topic is no longer followed");
    assertEquals(bridge.topics, []);
    // Cards unmount after the board has closed (React tears the card layer down after the
    // screen): what they report must not reach the destroyed scene and schedule a frame.
    calls.length = 0;
    cards.onDrawn();
    cards.onHeight("b1", 120);
    assertEquals(calls, [], "nothing reaches the destroyed scene");
    // Closing twice is harmless.
    controller.close();
    assert(themeListeners.size === 0);
  });
});

Deno.test("board lifecycle: a board left while it loads is not fitted after it closed", async () => {
  await withPage(async () => {
    const calls: string[] = [];
    let answer = (_snapshot: FakeSnapshot) => {};
    const { bridge, core } = fakeBridge(() => new Promise((resolve) => answer = resolve));
    const scene = fakeScene(calls);
    const controller = new BoardController(
      SNAPSHOT.board,
      bridge,
      CHROME,
      null,
      () => Promise.resolve(scene),
    );
    const opening = controller.open(HOST);
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.close();
    calls.length = 0;
    answer(BOARD_EVENT);
    await opening;
    await settle();
    assertEquals(calls, [], "the closed board's scene is neither loaded nor fitted");
    assertEquals(core.following(), [], "and its topic is let go once the core answers");
  });
});

/**
 * A bridge to a fake core whose reply to each subscribe is held until the test lets it go, while
 * the snapshot the subscribe queued reaches the page on the events loop, as a large board's does
 * on the app (#1443).
 */
function heldReplyBridge(): { bridge: Bridge; core: FakeCore; release: () => void } {
  const core = fakeCore({ snapshot: () => Promise.resolve(BOARD_EVENT) });
  let release = () => {};
  const held = new Promise<void>((resolve) => release = resolve);
  const bridge = new Bridge({
    notoriousRequest: async (message) => {
      const reply = await core.bindings.notoriousRequest(message);
      if (Reflect.get(Object(message), "type") === "subscribe") await held;
      return reply;
    },
    notoriousEvents: (cursor) => core.bindings.notoriousEvents(cursor),
  });
  return { bridge, core, release };
}

Deno.test("board arrival: the board is shown once loaded, not after the subscribe's reply", async () => {
  await withPage(async () => {
    const calls: string[] = [];
    const { bridge, release } = heldReplyBridge();
    const controller = new BoardController(
      SNAPSHOT.board,
      bridge,
      CHROME,
      null,
      () => Promise.resolve(fakeScene(calls)),
    );
    let opened = false;
    const opening = controller.open(HOST).then(() => opened = true);
    await settle();
    assert(calls.includes("load"), "the snapshot came on the events loop");
    assert(calls.includes("fit"), "and the board was shown with the reply still held");
    assertEquals(opened, false, "the open waits for the reply all the same");
    release();
    await opening;
    assertEquals(calls.filter((call) => call === "fit").length, 1, "shown once");
    controller.close();
  });
});

Deno.test("board arrival: a board left before the reply is not followed after", async () => {
  await withPage(async () => {
    const calls: string[] = [];
    const { bridge, core, release } = heldReplyBridge();
    const controller = new BoardController(
      SNAPSHOT.board,
      bridge,
      CHROME,
      null,
      () => Promise.resolve(fakeScene(calls)),
    );
    const opening = controller.open(HOST);
    await settle();
    controller.close();
    release();
    await opening;
    await settle();
    assertEquals(core.following(), [], "the topic is let go once the reply comes");
    assertEquals(bridge.topics, []);
  });
});

/**
 * An open board on a fake core, with the scene's calls and the chrome's messages recorded.
 */
async function openBoard(snapshot = () => Promise.resolve(BOARD_EVENT)) {
  const calls: string[] = [];
  const said: string[] = [];
  const selections: (readonly string[])[] = [];
  let unavailable = 0;
  const loads: LoadView[] = [];
  const { bridge, core } = fakeBridge(snapshot);
  const chrome = {
    ...CHROME,
    selection: (ids: readonly string[]) => void selections.push([...ids]),
    message: (text: BoardMessage) => said.push(messageText(text)),
    unavailable: () => unavailable++,
    loading: (view: LoadView) => void loads.push(view),
  };
  const scene = fakeScene(calls);
  // Each event is handed on at the end of the task it came in, as a frame would hand it on.
  const controller = new BoardController(
    SNAPSHOT.board,
    bridge,
    chrome,
    null,
    () => Promise.resolve(scene),
    taskFrames(),
  );
  await controller.open(HOST);
  return {
    calls,
    said,
    selections,
    loads,
    unavailable: () => unavailable,
    bridge,
    core,
    controller,
  };
}

const TOPIC = `board/${SNAPSHOT.board}`;

/**
 * How many times the page subscribed to the board's topic.
 */
function subscribes(sent: readonly unknown[]): number {
  return sent.filter((message) => Reflect.get(Object(message), "type") === "subscribe").length;
}

Deno.test("board events: a patch, the locks, who is here and results reach the scene", async () => {
  await withPage(async () => {
    const { calls, core, controller, bridge } = await openBoard();
    // One event of each kind the board's topic sends after its snapshot, each well formed.
    calls.length = 0;
    core.push(TOPIC, "board.patch", {
      board: SNAPSHOT.board,
      seq: 2,
      blocks: [],
      removed: [],
      connectors: [],
      disconnected: [],
    });
    core.push(TOPIC, "board.locks", { board: SNAPSHOT.board, locks: [] });
    core.push(TOPIC, "board.results", {
      board: SNAPSHOT.board,
      results: { block: "b1", lines: [{ line: 0, text: "2", error: false }] },
    });
    core.push(TOPIC, "board.presence", {
      board: SNAPSHOT.board,
      presence: [{
        kind: "agent",
        name: "Agent",
        session: "s2",
        cursor: { x: 1, y: 2 },
        selection: [],
      }],
    });
    // Each reaches the scene once, in the order sent.
    await settle();
    assertEquals(calls, ["apply", "setLocks", "setResults", "setPeers"]);
    controller.close();
    bridge.stop();
  });
});

Deno.test("board events: the person's own cursor is never drawn, opened directly or by Back (#620)", async () => {
  await withPage(async () => {
    // Opened directly (a board with no parent, as on start or from Home), then as a sub board's
    // parent through Back with a card selected.
    for (const back of [false, true]) {
      const peers: (readonly string[])[] = [];
      const { bridge, core } = fakeBridge(() => Promise.resolve(holding([note("card")])));
      const controller = new BoardController(
        SNAPSHOT.board,
        bridge,
        {
          ...CHROME,
          peers: (list: readonly { session: string }[]) =>
            peers.push(list.map((entry) => entry.session)),
        },
        null,
        () => Promise.resolve(fakeScene([])),
        taskFrames(),
      );
      if (back) controller.arriveAt({ camera: null, block: "card" });
      await controller.open(HOST);
      // The core sends the snapshot's own session among others: it is left out every time.
      const entry = (session: string, kind: "person" | "agent") => ({
        kind,
        name: session,
        session,
        cursor: { x: 1, y: 2 },
        selection: [],
      });
      for (let step = 0; step < 3; step++) {
        core.push(TOPIC, "board.presence", {
          board: SNAPSHOT.board,
          presence: [entry(SNAPSHOT.session, "person"), entry("s-agent", "agent")],
        });
      }
      core.push(TOPIC, "board.presence", {
        board: SNAPSHOT.board,
        presence: [entry(SNAPSHOT.session, "person")],
      });
      await settle();
      assert(peers.length > 0, "the chrome heard who is here");
      assertEquals(peers.flat().includes(SNAPSHOT.session), false, back ? "by Back" : "directly");
      assertEquals(peers.at(-1), [], "alone again, nobody drawn");
      controller.close();
      bridge.stop();
    }
  });
});

Deno.test("board events: the person's own entry reaches the chrome (#151)", async () => {
  await withPage(async () => {
    const owns: unknown[] = [];
    const sent: unknown[] = [];
    const core = fakeCore({
      snapshot: () => Promise.resolve(BOARD_EVENT),
      answer: (method, params) => {
        if (method === "board.presence") sent.push(params);
        return Promise.resolve(null);
      },
    });
    const bridge = new Bridge(core.bindings);
    const controller = new BoardController(
      SNAPSHOT.board,
      bridge,
      { ...CHROME, own: (self: unknown) => void owns.push(self) },
      null,
      () => Promise.resolve(fakeScene([])),
      taskFrames(),
    );
    await controller.open(HOST);
    const own = { kind: "person", name: "Sam", session: SNAPSHOT.session, cursor: null };
    // The same name again tells the chrome nothing new; a new name does.
    for (const name of ["Sam", "Sam", "Sam R"]) {
      core.push(TOPIC, "board.presence", {
        board: SNAPSHOT.board,
        presence: [{ ...own, name, selection: [] }],
      });
      await settle();
    }
    assertEquals(owns, [
      { session: SNAPSHOT.session, name: "Sam", kind: "person" },
      { session: SNAPSHOT.session, name: "Sam R", kind: "person" },
    ]);
    controller.close();
    bridge.stop();
  });
});

Deno.test("board events: one the page cannot read asks for a fresh snapshot instead", async () => {
  await withPage(async () => {
    const { calls, core, controller, bridge } = await openBoard();
    assertEquals(subscribes(core.sent), 1);
    calls.length = 0;
    core.push(TOPIC, "board.patch", { board: SNAPSHOT.board, seq: "two" });
    core.push(TOPIC, "board.locks", { board: "__proto__", locks: [] });
    await settle(20);
    assert(!calls.includes("apply"), "a patch that does not fit is never drawn");
    assert(subscribes(core.sent) >= 2, "the board is read again");
    assert(calls.includes("load"), "from a fresh snapshot");
    controller.close();
    bridge.stop();
  });
});

Deno.test("board events: a board opened again after its worker failed is read again", async () => {
  await withPage(async () => {
    const { calls, core, controller, bridge } = await openBoard();
    calls.length = 0;
    core.push(TOPIC, "board.reloaded", { board: SNAPSHOT.board });
    await settle(20);
    assertEquals(subscribes(core.sent), 2);
    assert(calls.includes("load"));
    assert(!calls.includes("fit"), "the camera stays where the person left it");
    controller.close();
    bridge.stop();
  });
});

Deno.test("board events: a board the core will not open says why", async () => {
  await withPage(async () => {
    const { said, unavailable, calls, loads } = await openBoard(() =>
      Promise.reject(new Error("This board stopped responding"))
    );
    // The fake core refuses with no problem: the reason is shown in the Loading pill, with Retry
    // (#160).
    assertEquals(loads, [{ phase: "failed", message: "This board stopped responding" }]);
    assertEquals(said, []);
    assertEquals(unavailable(), 0);
    assert(!calls.includes("load"));
  });
});

Deno.test("board events: a snapshot that cannot be read is said, and nothing is drawn", async () => {
  await withPage(async () => {
    const { said, calls } = await openBoard(() =>
      Promise.resolve({ name: "board.snapshot", data: { board: "<script>" } })
    );
    assertEquals(said, ["This board could not be read"]);
    assert(!calls.includes("load"));
  });
});

Deno.test("board events: a board stopped after failing too often is offered to reopen", async () => {
  await withPage(async () => {
    const stopped = Object.assign(new Error("This board stopped responding"), {
      problem: "unavailable",
    });
    const { said, unavailable } = await openBoard(() => Promise.reject(stopped));
    assertEquals(unavailable(), 1);
    assertEquals(said, []);
  });
});

/**
 * A note with its defaults filled in.
 */
function note(id: string): SceneBlock {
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
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
  };
}

/**
 * The board's first event, holding `blocks`.
 */
function holding(blocks: readonly SceneBlock[]): FakeSnapshot {
  return { name: "board.snapshot", data: { ...SNAPSHOT, blocks: [...blocks] } };
}

/**
 * A lock on `block` held by an agent.
 */
function heldBy(block: string) {
  return {
    block,
    kind: "held",
    holder: { kind: "agent", name: "Probe", session: "s2" },
    expires: null,
  };
}

Deno.test("board remote: someone taking a selected block wakes the toolbar and the menu at once", async () => {
  await withPage(async (_themes, frames) => {
    const { core, controller, bridge } = await openBoard(() =>
      Promise.resolve(holding([note("n1"), note("n2")]))
    );
    controller.select(["n1"]);
    frames();
    const before = controller.instances.snapshot();
    // An agent takes a block that is not selected: nothing the bar draws changes.
    core.push(TOPIC, "board.locks", { board: SNAPSHOT.board, locks: [heldBy("n2")] });
    await settle();
    assertEquals(controller.instances.snapshot(), before, "a lock outside the selection");
    // It takes the selected one: the bar and the menu read "Held by Probe" now.
    core.push(TOPIC, "board.locks", {
      board: SNAPSHOT.board,
      locks: [heldBy("n2"), heldBy("n1")],
    });
    await settle();
    const held = controller.instances.snapshot();
    assert(held > before, "the selected block's lock brings a new version");
    assertEquals(controller.lockedBy("n1"), "Probe");
    assertEquals(controller.menuForSelection().notice, "Held by Probe");
    // It lets go: the controls wake again without the selection changing.
    core.push(TOPIC, "board.locks", { board: SNAPSHOT.board, locks: [] });
    await settle();
    assert(controller.instances.snapshot() > held, "letting go brings another");
    assertEquals(controller.menuForSelection().notice, null);
    // Locks on blocks named like the prototype's members change nothing here.
    const steady = controller.instances.snapshot();
    core.push(TOPIC, "board.locks", {
      board: SNAPSHOT.board,
      locks: PROTOTYPE_WORDS.map(heldBy),
    });
    await settle();
    assertEquals(controller.instances.snapshot(), steady);
    controller.close();
    bridge.stop();
  });
});

Deno.test("board remote: a board loaded again drops the selected blocks that are gone", async () => {
  await withPage(async (_themes, frames) => {
    // While the page missed events, someone removed n1 and n3.
    const snapshots = [holding([note("n1"), note("n2"), note("n3")]), holding([note("n2")])];
    let opened = 0;
    const { core, controller, bridge, selections } = await openBoard(() =>
      Promise.resolve(snapshots[Math.min(opened++, snapshots.length - 1)] ?? BOARD_EVENT)
    );
    controller.select(["n1", "n2", "n3"]);
    frames();
    selections.length = 0;
    core.restart();
    await settle(20);
    frames();
    assertEquals(controller.selection, ["n2"], "only the block still on the board stays selected");
    assertEquals(selections, [["n2"]], "and the chrome is told, as after a removing patch");
    assertEquals(controller.instances.covers(), true, "so the kinds' own controls stay on the bar");
    // A reload that keeps every selected block tells the chrome nothing.
    core.restart();
    await settle(20);
    assertEquals(selections, [["n2"]]);
    controller.close();
    bridge.stop();
  });
});

Deno.test("board arrival: Back's view, else the view this device kept, else the start view", async () => {
  await withPage(async () => {
    const opened = async (
      kept: unknown,
      view: Parameters<BoardController["arriveAt"]>[0] | null = null,
      startView: unknown = null,
    ) => {
      const calls: string[] = [];
      const cameras: unknown[] = [];
      const commands: unknown[] = [];
      // A core that answers the camera read with `kept`, recording every command.
      const core = fakeCore({
        snapshot: () => {
          const snapshot = holding([note("card")]);
          return Promise.resolve({ ...snapshot, data: { ...SNAPSHOT, startView } });
        },
        answer: (method, params) => {
          const command = Reflect.get(Object(params), "command");
          commands.push(command);
          if (method === "command.run" && command === "app.board.camera.read") {
            return Promise.resolve({ camera: kept });
          }
          return Promise.resolve(null);
        },
      });
      const bridge = new Bridge(core.bindings);
      const scene = fakeScene(calls);
      // The stand-in scene, recording each camera it is shown.
      const recording = new Proxy(scene, {
        get: (target, property) =>
          property === "setCamera"
            ? (camera: unknown) => {
              calls.push("setCamera");
              cameras.push(camera);
            }
            : Reflect.get(target, property),
      });
      const controller = new BoardController(
        SNAPSHOT.board,
        bridge,
        CHROME,
        null,
        () => Promise.resolve(recording),
      );
      if (view !== null) controller.arriveAt(view);
      await controller.open(HOST);
      controller.close();
      bridge.stop();
      return { calls, cameras, commands };
    };
    // The kept center (500, 400) at zoom 2 on an 800 by 600 screen: the top left is (300, 250).
    const kept = await opened({ x: 500, y: 400, zoom: 2 });
    assert(!kept.calls.includes("fit"), "the kept view, not a fit");
    assertEquals(kept.cameras, [{ x: 300, y: 250, zoom: 2 }]);
    // Nothing moved, so closing saves nothing.
    assert(!kept.commands.includes("app.board.camera.save"));
    // Back's view wins over the kept one.
    const back = await opened({ x: 500, y: 400, zoom: 2 }, {
      camera: { x: 1, y: 2, zoom: 1 },
      block: null,
    });
    assertEquals(back.cameras, [{ x: 1, y: 2, zoom: 1 }]);
    // The start view, on an 800 by 600 screen: 1600 by 1200 fits at half zoom, from its corner.
    const start = { x: 0, y: 0, w: 1600, h: 1200 };
    const first = await opened(null, null, start);
    assertEquals(first.cameras, [{ x: 0, y: 0, zoom: 0.5 }]);
    assert(!first.calls.includes("fit"));
    // The view this device kept wins over the start view.
    const returning = await opened({ x: 500, y: 400, zoom: 2 }, null, start);
    assertEquals(returning.cameras, [{ x: 300, y: 250, zoom: 2 }]);
    // None kept, or something kept that is not a camera: the board fits.
    for (const corrupt of [null, { x: Number.NaN, y: 0, zoom: 1 }, "1,2,3", { x: 1, y: 2 }]) {
      const fitted = await opened(corrupt);
      assert(fitted.calls.includes("fit"), `fitted for ${JSON.stringify(corrupt)}`);
      assertEquals(fitted.cameras, []);
    }
  });
});

Deno.test("board load: a view is known, so the first load draws it first and the pill counts (#160)", async () => {
  await withPage(async () => {
    const staged: unknown[][] = [];
    const loads: LoadView[] = [];
    const calls: string[] = [];
    const core = fakeCore({
      snapshot: () => Promise.resolve(holding([note("a"), note("b"), note("c")])),
      answer: (method, params) => {
        const command = Reflect.get(Object(params), "command");
        return Promise.resolve(
          method === "command.run" && command === "app.board.camera.read"
            ? { camera: { x: 500, y: 400, zoom: 2 } }
            : null,
        );
      },
    });
    const bridge = new Bridge(core.bindings);
    const scene = fakeScene(calls);
    // The stand-in scene hands the load's listener the count once, as the real one does a slice.
    const recording = new Proxy(scene, {
      get: (target, property) =>
        property === "loadStaged"
          ? (...values: unknown[]) => {
            calls.push("loadStaged");
            staged.push(values);
            const listener = values[4];
            if (typeof listener === "function") listener(1, 3);
          }
          : Reflect.get(target, property),
    });
    const chrome = { ...CHROME, loading: (view: LoadView) => void loads.push(view) };
    const controller = new BoardController(
      SNAPSHOT.board,
      bridge,
      chrome,
      null,
      () => Promise.resolve(recording),
    );
    await controller.open(HOST);
    // The kept center (500, 400) at zoom 2 on 800 by 600 shows the board from (300, 250), 400 by 300.
    assertEquals(staged.length, 1);
    assertEquals(staged[0]?.[3], { x: 300, y: 250, w: 400, h: 300 });
    assert(!calls.includes("load"), "the board was staged, not loaded whole");
    // Under 300 ms the pill is not shown; past it, it counts the blocks.
    assertEquals(loads, []);
    await settle(350);
    assertEquals(loads, [{ phase: "loading", loaded: 1, total: 3 }]);
    // Closing the board puts the pill away.
    controller.close();
    assertEquals(loads.at(-1), { phase: "idle" });
    bridge.stop();
  });
});

Deno.test("board load: the chrome hears the board again once the last staged block is on it", async () => {
  // The blocks off screen arrive after the first view is drawn, so the empty board's card must be
  // asked again with the whole count: a board scrolled away from its blocks is not an empty one.
  await withPage(async () => {
    const calls: string[] = [];
    const core = fakeCore({
      snapshot: () => Promise.resolve(holding([note("a"), note("b"), note("c")])),
      answer: (method, params) => {
        const command = Reflect.get(Object(params), "command");
        return Promise.resolve(
          method === "command.run" && command === "app.board.camera.read"
            ? { camera: { x: 500, y: 400, zoom: 2 } }
            : null,
        );
      },
    });
    const bridge = new Bridge(core.bindings);
    const scene = fakeScene(calls);
    let listener: unknown = null;
    const recording = new Proxy(scene, {
      get: (target, property) =>
        property === "loadStaged"
          ? (...values: unknown[]) => void (listener = values[4])
          : Reflect.get(target, property),
    });
    let heard = 0;
    const chrome = { ...CHROME, changed: () => void (heard += 1) };
    const controller = new BoardController(
      SNAPSHOT.board,
      bridge,
      chrome,
      null,
      () => Promise.resolve(recording),
    );
    await controller.open(HOST);
    assert(typeof listener === "function", "the first view was staged");
    const afterFirstView = heard;
    // A slice that is not the last tells the chrome nothing more.
    Reflect.apply(listener, undefined, [2, 3]);
    assertEquals(heard, afterFirstView);
    // The last slice: every block is on the board, so the chrome draws again.
    Reflect.apply(listener, undefined, [3, 3]);
    assertEquals(heard, afterFirstView + 1);
    await settle(50);
    controller.close();
    await settle(50);
    bridge.stop();
  });
});

Deno.test("board load: a board that opens on a block, or has no view, loads whole with no pill (#160)", async () => {
  await withPage(async () => {
    const opened = async (view: Parameters<BoardController["arriveAt"]>[0] | null) => {
      const calls: string[] = [];
      const loads: LoadView[] = [];
      const { bridge } = fakeBridge(() => Promise.resolve(holding([note("card"), note("other")])));
      const chrome = { ...CHROME, loading: (loaded: LoadView) => void loads.push(loaded) };
      const controller = new BoardController(
        SNAPSHOT.board,
        bridge,
        chrome,
        null,
        () => Promise.resolve(fakeScene(calls)),
      );
      if (view !== null) controller.arriveAt(view);
      await controller.open(HOST);
      controller.close();
      return { calls, loads };
    };
    // Back at a view with a card selected: the card must be on the board, so everything loads.
    const arriving = await opened({ camera: { x: 10, y: 20, zoom: 1.5 }, block: "card" });
    assert(arriving.calls.includes("load") && !arriving.calls.includes("loadStaged"));
    const plain = await opened(null);
    assert(plain.calls.includes("load") && !plain.calls.includes("loadStaged"));
    assertEquals([...arriving.loads, ...plain.loads], []);
  });
});

Deno.test("board load: a board that failed to open can be tried again from the pill (#160)", async () => {
  await withPage(async () => {
    let attempts = 0;
    const { controller, loads, calls, bridge } = await openBoard(() => {
      attempts++;
      return attempts === 1
        ? Promise.reject(new Error("The vault folder was moved"))
        : Promise.resolve(BOARD_EVENT);
    });
    assertEquals(loads, [{ phase: "failed", message: "The vault folder was moved" }]);
    controller.retryOpen();
    await settle(30);
    assertEquals(loads, [{ phase: "failed", message: "The vault folder was moved" }, {
      phase: "idle",
    }]);
    assert(calls.includes("load"), "the board loaded on the second try");
    // An open board has nothing to retry.
    const before = attempts;
    controller.retryOpen();
    await settle(10);
    assertEquals(attempts, before);
    controller.close();
    bridge.stop();
  });
});

Deno.test("board load: a failed subscribe sends the chrome no camera, and Retry sends exactly one (#3372)", async () => {
  await withPage(async () => {
    const sent: string[] = [];
    const original = CHROME.camera;
    CHROME.camera = () => void sent.push("camera");
    try {
      let attempts = 0;
      const { controller, loads, bridge } = await openBoard(() => {
        attempts++;
        return attempts === 1
          ? Promise.reject(new Error("The vault folder was moved"))
          : Promise.resolve(BOARD_EVENT);
      });
      // Fault injection: the board never arrived, so the gate stays shut and the skeleton stays.
      assertEquals(loads.map((view) => view.phase), ["failed"]);
      assertEquals(sent, []);
      controller.retryOpen();
      await settle(30);
      assertEquals(sent.length, 1, "the arrival sends the camera once");
      // A second Retry on an open board sends nothing more.
      controller.retryOpen();
      await settle(10);
      assertEquals(sent.length, 1);
      controller.close();
      bridge.stop();
    } finally {
      CHROME.camera = original;
    }
  });
});

Deno.test("board arrival: Back opens at the view it left, with the link's card selected", async () => {
  await withPage(async () => {
    const opened = async (view: Parameters<BoardController["arriveAt"]>[0] | null) => {
      const calls: string[] = [];
      const { bridge } = fakeBridge(() => Promise.resolve(holding([note("card"), note("other")])));
      const controller = new BoardController(
        SNAPSHOT.board,
        bridge,
        CHROME,
        null,
        () => Promise.resolve(fakeScene(calls)),
      );
      if (view !== null) controller.arriveAt(view);
      await controller.open(HOST);
      const selection = controller.selection;
      controller.close();
      return { calls, selection };
    };
    const back = await opened({ camera: { x: 10, y: 20, zoom: 1.5 }, block: "card" });
    assert(back.calls.includes("setCamera") && !back.calls.includes("fit"), "the view, not a fit");
    assertEquals(back.selection, ["card"]);
    // A card deleted meanwhile is not selected; a view with no camera fits as any open does.
    const gone = await opened({ camera: null, block: "deleted" });
    assert(gone.calls.includes("fit") && !gone.calls.includes("setCamera"));
    assertEquals(gone.selection, []);
    const plain = await opened(null);
    assert(plain.calls.includes("fit"));
    assertEquals(plain.selection, []);
  });
});

/**
 * What a stand-in plugin part heard from the board, and the host it was given.
 */
interface Heard {
  host: BoardPartHost | null;
  changed: number;
  drawn: number;
  moved: number;
}

/**
 * A stand-in for the presence plugin's part (ADR-0373): it adds `follows` to presence, leaves a
 * session out of the cursors drawn, and lets go of something once on Escape (`dismiss`).
 */
function standInPart(heard: Heard, host: BoardPartHost): BoardPart {
  heard.host = host;
  let held = true;
  return {
    presence: () => ({ follows: "s7" }),
    changed: () => void (heard.changed += 1),
    cursors: (others) => others.filter((one) => one.session !== "s8"),
    drawn: () => void (heard.drawn += 1),
    personMoved: () => void (heard.moved += 1),
    dismiss: () => {
      const had = held;
      held = false;
      return had;
    },
    close: () => {},
  };
}

Deno.test("board events: a plugin's part fills presence, hears changes, leaves cursors out and moves with the person (ADR-0373)", async () => {
  await withPage(async () => {
    const heard: Heard = { host: null, changed: 0, drawn: 0, moved: 0 };
    // Under the history plugin's id, which no other test composes a stand-in for.
    composePage([{
      plugin: "history",
      commands: { plugin: "history", commands: [] },
      boardPart: (host) => standInPart(heard, host),
    }]);
    const sent: unknown[] = [];
    const drawn: string[][] = [];
    const core = fakeCore({
      snapshot: () => Promise.resolve(BOARD_EVENT),
      answer: (method, params) => {
        if (method === "board.presence") sent.push(Reflect.get(Object(params), "follows"));
        return Promise.resolve(null);
      },
    });
    const bridge = new Bridge(core.bindings);
    // The fake scene, with the cursors it is asked to draw recorded.
    const scene = new Proxy(fakeScene([]), {
      get: (target, key) =>
        key === "setPeers"
          ? (peers: readonly { readonly session: string }[]) =>
            void drawn.push(peers.map((peer) => peer.session))
          : Reflect.get(target, key),
    });
    const controller = new BoardController(
      SNAPSHOT.board,
      bridge,
      CHROME,
      null,
      () => Promise.resolve(scene),
      taskFrames(),
    );
    await controller.open(HOST);
    assertEquals(heard.drawn, 1, "the part is told where the board is drawn");
    const peer = (session: string, x: number) => ({
      kind: "person",
      name: session,
      session,
      cursor: { x, y: 0 },
      selection: [],
    });
    // The snapshot's empty board is the first change; the same people again change nothing.
    for (const x of [1, 1, 2]) {
      core.push(TOPIC, "board.presence", {
        board: SNAPSHOT.board,
        presence: [peer("s7", x), peer("s8", x)],
      });
      await settle();
    }
    assertEquals(heard.changed, 3, "the snapshot, the first pointers, then the moved ones");
    assertEquals(drawn.at(-1), ["s7"], "the part left s8 out of the cursors drawn");
    heard.host?.send();
    await settle(120);
    assertEquals(sent.at(-1), "s7", "the part's field rides the person's presence");
    // The minimap's own move is the person's, and Escape is the part's first, once.
    controller.setCamera({ x: 0, y: 0, zoom: 1 });
    assertEquals(heard.moved, 1);
    assertEquals(controller.dismissParts(), true);
    assertEquals(controller.dismissParts(), false, "nothing left to let go of");
    assertEquals(heard.host?.camera() !== null, true, "the host reads the board's camera");
    assertEquals(heard.host?.allowsBringing(), true, "being brought is allowed unless turned off");
    controller.setBringing(false);
    assertEquals(heard.host?.allowsBringing(), false);
    controller.close();
    bridge.stop();
  });
});

/**
 * Opens a board whose core answers the camera read with a kept view and the preview read with
 * `cached`, holding the snapshot back until `release`; the previews the chrome was told of are
 * recorded.
 */
async function openWithPreview(cached: unknown, kept: unknown = { x: 500, y: 400, zoom: 2 }) {
  // What the chrome was shown and what the core was asked, recorded for the test to read.
  const shown: (PreviewView | null)[] = [];
  const asked: unknown[] = [];
  let release = () => {};
  const gate = new Promise<void>((resolve) => release = resolve);
  const core = fakeCore({
    snapshot: async () => {
      await gate;
      return holding([note("a"), note("b")]);
    },
    answer: (method, params) => {
      const command = Reflect.get(Object(params), "command");
      if (method !== "command.run") return Promise.resolve(null);
      if (command === "app.board.camera.read") return Promise.resolve({ camera: kept });
      if (command === "app.board.preview.read") {
        asked.push(Reflect.get(Object(params), "input"));
        return Promise.resolve({ preview: cached });
      }
      return Promise.resolve(null);
    },
  });
  // The controller opens against the fake core and a scene that records its calls.
  const bridge = new Bridge(core.bindings);
  const calls: string[] = [];
  const chrome = { ...CHROME, preview: (view: PreviewView | null) => void shown.push(view) };
  const controller = new BoardController(
    SNAPSHOT.board,
    bridge,
    chrome,
    null,
    () => Promise.resolve(fakeScene(calls)),
  );
  const opening = controller.open(HOST);
  await settle(30);
  return { controller, bridge, shown, asked, calls, release, opening };
}

const CACHED = {
  look: "light",
  seq: 7,
  area: { x: 0, y: 0, w: 1_000, h: 600 },
  width: 640,
  height: 384,
  data: "AAAA",
};

Deno.test("board preview: the cached picture shows where the board will open before its blocks arrive (#160)", async () => {
  await withPage(async () => {
    const open = await openWithPreview(CACHED);
    // The snapshot is still on its way, and the picture is already on screen at the kept view:
    // the center (500, 400) at zoom 2 on 800 by 600 shows the board from (300, 250), which puts
    // the picture's corner at (-600, -500) on screen.
    assertEquals(open.asked, [{ board: SNAPSHOT.board, look: "light" }]);
    const first = open.shown.at(-1);
    assert(first !== null && first !== undefined, "the picture is shown");
    assertEquals(first.placement, { left: -600, top: -500, width: 2_000, height: 1_200 });
    assertEquals(first.fading, false);
    // The blocks arrive: the picture fades out, and is gone after 150 ms.
    open.release();
    await open.opening;
    assertEquals(open.shown.at(-1)?.fading, true);
    await settle(200);
    assertEquals(open.shown.at(-1), null);
    open.controller.close();
    open.bridge.stop();
  });
});

Deno.test("board preview: a board fitted on arrival has its picture fitted to the screen meanwhile", async () => {
  await withPage(async () => {
    const open = await openWithPreview(CACHED, null);
    const first = open.shown.at(-1);
    assert(first !== null && first !== undefined);
    // 1,000 by 600 fits 800 by 600 at 0.8: 800 wide, 480 tall, centered.
    assertEquals(first.placement, { left: 0, top: 60, width: 800, height: 480 });
    open.release();
    await open.opening;
    open.controller.close();
    open.bridge.stop();
  });
});

Deno.test("board preview: a damaged or foreign cached picture, or none, opens the board as before (#160)", async () => {
  await withPage(async () => {
    const bad: unknown[] = [
      null,
      { ...CACHED, look: "dark" },
      { ...CACHED, width: 0 },
      { ...CACHED, data: "<script>alert(1)</script>" },
      { ...CACHED, area: { x: 0, y: 0, w: 0, h: 1 } },
      "not a picture",
    ];
    for (const cached of bad) {
      const open = await openWithPreview(cached);
      assertEquals(open.shown.filter((view) => view !== null), [], JSON.stringify(cached));
      open.release();
      await open.opening;
      assert(open.calls.includes("loadStaged") || open.calls.includes("load"), "it loaded");
      open.controller.close();
      open.bridge.stop();
    }
  });
});

Deno.test("board preview: a board that loads before the picture arrives never shows it, and closing lets it go", async () => {
  await withPage(async () => {
    const early = await openWithPreview(CACHED);
    early.release();
    await early.opening;
    early.controller.close();
    assertEquals(early.shown.at(-1), null, "closing puts the picture away");
    early.bridge.stop();
    // Closed before anything was on screen: nothing was ever shown.
    const late = await openWithPreview(CACHED);
    late.controller.close();
    late.release();
    await late.opening;
    assertEquals(late.shown.at(-1), null);
    late.bridge.stop();
  });
});

Deno.test("board events: a part docks the chat's end strip through the host, once, and the board's close gives it back (agent chat step 3)", async () => {
  await withPage(async () => {
    const heard: Heard = { host: null, changed: 0, drawn: 0, moved: 0 };
    composePage([{
      plugin: "groups",
      commands: { plugin: "groups", commands: [] },
      boardPart: (host) => standInPart(heard, host),
    }]);
    useWindowDockStore.setState({ reservations: new Map(), room: MAX_DOCK_WIDTH });
    const calls: string[] = [];
    const caught: { events: SceneEvents | null } = { events: null };
    const base = fakeScene(calls);
    const scene = new Proxy(base, {
      get: (target, key) => {
        if (key === "blocksMeeting") return () => [];
        if (key === "placeOf") return () => undefined;
        return Reflect.get(target, key);
      },
    });
    const { bridge } = fakeBridge();
    const controller = new BoardController(
      SNAPSHOT.board,
      bridge,
      CHROME,
      null,
      (_host, sceneEvents) => {
        caught.events = sceneEvents;
        return Promise.resolve(scene);
      },
      taskFrames(),
    );
    const card = { style: { clipPath: "", transition: "" }, getBoundingClientRect: () => ({}) };
    const element = Object.assign(Object.create(HOST), { closest: () => card });
    await controller.open(element);
    const host = heard.host;
    assert(host !== null);
    assertEquals(host.reserveEnd?.(Number.NaN), false, "a width that is not a width is refused");
    assertEquals(host.reserveEnd?.(-5), false);
    assertEquals(host.reserveEnd?.(300, { animate: false }), true);
    await settle();
    // The renderer resizing is what the strip waits for: the camera is set in that frame.
    caught.events?.viewport?.();
    await settle();
    assertEquals(
      useWindowDockStore.getState().reservations.get("board.end-strip"),
      300,
      "the layout holds the strip once",
    );
    assert(calls.includes("setCamera"), "the camera is refit");
    assertEquals(host.releaseEnd?.({ animate: false }), true);
    await settle();
    caught.events?.viewport?.();
    await settle();
    assertEquals(useWindowDockStore.getState().reservations.has("board.end-strip"), false);
    // A board that closes with the strip held gives the room back and refuses after.
    host.reserveEnd?.(200, { animate: false });
    await settle();
    caught.events?.viewport?.();
    await settle();
    controller.close();
    await settle();
    assertEquals(useWindowDockStore.getState().reservations.has("board.end-strip"), false);
    assertEquals(host.reserveEnd?.(200), false, "a board that is closing refuses");
    assertEquals(host.releaseEnd?.(), false);
    bridge.stop();
  });
});
