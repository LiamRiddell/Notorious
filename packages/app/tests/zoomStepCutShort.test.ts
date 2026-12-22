/**
 * @module
 * A zoom step cut short (#1405): the board controller sends the chrome the zoom the scene is
 * heading for with every camera change, so when a wheel scroll or a pan stops a step's glide the
 * zoom control reads the zoom the board stopped at, not the step's target; and a Ctrl wheel
 * notch during a step reads where the board now heads.
 */
import { assertEquals } from "@std/assert";
import type { BoardScene, Camera, SceneEvents } from "@notorious/canvas";
import { NUMERIC_EDGES } from "#test-kit";
import { taskFrames } from "../src/eventFrames.ts";
import { BoardController } from "../src/boardController.ts";
import { Bridge } from "../src/bridge.ts";
import { shownPercent, useBoardStore } from "../src/store/boardStore.ts";
import type { BoardSnapshot } from "../src/types.ts";
import { fakeCore, settle } from "./fakeCore.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * An empty board, as the board's first event sends it.
 */
const SNAPSHOT: BoardSnapshot = {
  board: BOARD,
  seq: 1,
  blocks: [],
  connectors: [],
  locks: [],
  presence: [],
  session: "s1",
  results: [],
};

/**
 * The stand-in scene's camera and the zoom it is heading for, which a test moves as the real
 * scene's frames and wheel would.
 */
interface SceneState {
  camera: Camera;
  heading: number;
}

/**
 * A scene that answers its camera and its zoom target from `state`; a zoom step heads to 125%
 * and every other member does nothing.
 */
function fakeScene(state: SceneState): BoardScene {
  const scene = new Proxy({}, {
    get: (_target, property) => {
      if (property === "then") return undefined;
      // The chat seams the controller follows: it shows the preview difference and takes it away.
      if (property === "chat") return { showDifference: () => false };
      if (property === "camera") return state.camera;
      if (property === "zoomTarget") return state.heading;
      if (property === "selection" || property === "connectorSelection") return [];
      if (property === "viewport") return { width: 800, height: 600 };
      if (property === "busy") return false;
      if (property === "lockedCount") return 0;
      if (property === "zoomStep") return () => void (state.heading = 1.25);
      return () => undefined;
    },
  });
  const answers = (value: object): value is BoardScene =>
    ["load", "zoomStep"].every((member) => Reflect.get(value, member) !== undefined);
  if (!answers(scene)) throw new Error("the stand-in scene answers");
  return scene;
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
 * An open board whose chrome is wired to the board store as the board screen wires it, the
 * scene's state, and the scene's events, which the test fires as the scene would.
 */
async function openBoard() {
  const core = fakeCore({
    snapshot: () => Promise.resolve({ name: "board.snapshot", data: SNAPSHOT }),
    answer: () => Promise.resolve(null),
  });
  const bridge = new Bridge(core.bindings);
  const store = useBoardStore.getState();
  store.reset();
  const state: SceneState = { camera: { x: 0, y: 0, zoom: 1 }, heading: 1 };
  const chrome = {
    tool: () => {},
    camera: (camera: Camera, zoomTarget: number) => store.setCamera(camera, zoomTarget),
    zoomTarget: (zoom: number) => store.setZoomTarget(zoom),
    selection: () => {},
    menu: () => {},
    message: () => {},
    peers: () => {},
  };
  let heard: SceneEvents | null = null;
  const controller = new BoardController(BOARD, bridge, chrome, null, (_host, events) => {
    heard = events;
    return Promise.resolve(fakeScene(state));
  }, taskFrames());
  await controller.open(hostElement());
  await settle(10);
  // The scene tells the chrome of its camera once a frame, as the real one does.
  const frame = (camera: Camera) => {
    state.camera = camera;
    heard?.camera(camera);
  };
  const done = () => {
    controller.close();
    bridge.stop();
  };
  return { controller, state, frame, done };
}

/**
 * The zoom the zoom control reads now, in whole percent.
 */
function shown(): number {
  return shownPercent(useBoardStore.getState());
}

Deno.test("zoom step cut short: a wheel scroll mid-glide shows where the board stopped", async () => {
  await withPage(async () => {
    const board = await openBoard();
    board.frame({ x: 0, y: 0, zoom: 1 });
    board.controller.zoomStep("in", "center");
    assertEquals(shown(), 125, "the step's target at once");
    board.frame({ x: 0, y: 0, zoom: 1.05 });
    assertEquals(shown(), 125, "still heading there");
    // The wheel scrolls the board: the scene's glide stops, so it heads for the zoom it has.
    board.state.heading = 1.124;
    board.frame({ x: 0, y: 40, zoom: 1.124 });
    assertEquals(shown(), 112, "the zoom the board stopped at");
    assertEquals(useBoardStore.getState().zoomTarget, null, "no target is kept");
    board.done();
  });
});

Deno.test("zoom step cut short: Ctrl and the wheel mid-step show where the board now heads", async () => {
  await withPage(async () => {
    const board = await openBoard();
    board.controller.zoomStep("in", "center");
    board.frame({ x: 0, y: 0, zoom: 1.1 });
    // A notch zooms on 1.2 times from the step's 125%.
    board.state.heading = 1.5;
    board.frame({ x: 0, y: 0, zoom: 1.2 });
    assertEquals(shown(), 150, "where the notch heads, not the step's 125%");
    board.frame({ x: 0, y: 0, zoom: 1.4999 });
    assertEquals(useBoardStore.getState().zoomTarget, null, "arrived");
    assertEquals(shown(), 150);
    board.done();
  });
});

Deno.test("zoom step cut short: a target the scene reports that is no zoom shows the camera's", async () => {
  await withPage(async () => {
    const board = await openBoard();
    for (const value of NUMERIC_EDGES) {
      board.controller.zoomStep("in", "center");
      board.state.heading = value;
      board.frame({ x: 0, y: 0, zoom: 0.8 });
      const kept = Number.isFinite(value) && value > 0 && Math.abs(0.8 / value - 1) > 0.002;
      assertEquals(shown(), kept ? Math.round(value * 100) : 80, String(value));
    }
    board.done();
  });
});
