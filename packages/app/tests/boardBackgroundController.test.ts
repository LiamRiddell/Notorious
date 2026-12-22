/**
 * @module
 * An open board draws its background (#222, ADR-0254): the snapshot's name gives the canvas host
 * its ground, grid dots and ink and the scene its colors; a patch that sets or clears it does the
 * same once, a patch that leaves it alone draws nothing again, the same name twice redraws
 * nothing, and the chrome hears every change so the board menu can check the row. The page is a
 * stand-in, as in the lifecycle tests.
 */
import { assertEquals } from "@std/assert";
import type { BoardScene, SceneTheme } from "@notorious/canvas";
import { BoardController } from "../src/boardController.ts";
import { taskFrames } from "../src/eventFrames.ts";
import { Bridge } from "../src/bridge.ts";
import { fakeCore, settle } from "./fakeCore.ts";
import type { BoardSnapshot } from "../src/types.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const TOPIC = `board/${BOARD}`;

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
 * Whether a value is a scene theme, read by the one field the test looks at.
 */
function isTheme(value: unknown): value is SceneTheme {
  return typeof value === "object" && value !== null &&
    typeof Reflect.get(value, "canvas") === "number";
}

/**
 * A stand-in for the canvas host that keeps its custom properties and attributes.
 */
function hostElement() {
  // The custom properties and attributes the controller sets are kept for the test to read.
  const style = new Map<string, string>();
  const attributes = new Map<string, string>();
  const box = { x: 0, y: 0, left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 };
  const host = {
    clientWidth: 800,
    clientHeight: 600,
    getBoundingClientRect: () => ({ ...box, toJSON: () => box }),
    focus: () => {},
    style: {
      setProperty: (name: string, value: string) => void style.set(name, value),
      removeProperty: (name: string) => void style.delete(name),
    },
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    removeAttribute: (name: string) => void attributes.delete(name),
  };
  const members = [
    "clientWidth",
    "clientHeight",
    "getBoundingClientRect",
    "focus",
    "style",
  ] as const;
  if (!answers<HTMLElement>(host, members)) throw new Error("the stand-in element answers");
  return { element: host, style, attributes };
}

/**
 * The empty selection, one array, as the real scene keeps it until the selection changes.
 */
const NOTHING: readonly string[] = [];

/**
 * A scene that records the themes it is given and answers every other call with nothing.
 */
function recordingScene(themes: SceneTheme[]): BoardScene {
  const scene = new Proxy({}, {
    get: (_target, property) => {
      if (property === "then") return undefined;
      // The chat seams the controller follows: it shows the preview difference and takes it away.
      if (property === "chat") return { showDifference: () => false };
      if (property === "selection") return NOTHING;
      if (property === "connectorSelection") return NOTHING;
      if (property === "camera") return { x: 0, y: 0, zoom: 1 };
      if (property === "viewport") return { width: 800, height: 600 };
      if (property === "blocks") return () => [];
      return (...values: unknown[]) => {
        const theme = values[0];
        if (property === "setTheme" && isTheme(theme)) themes.push(theme);
      };
    },
  });
  if (!answers<BoardScene>(scene, ["load", "fit", "apply", "destroy"])) {
    throw new Error("the stand-in scene answers");
  }
  return scene;
}

/**
 * Runs `run` with the page globals a board reads, in the light theme, and puts them back.
 */
async function withPage(run: (frames: () => void) => Promise<void>): Promise<void> {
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
  set("document", { documentElement: { getAttribute: () => "light" } });
  set("getComputedStyle", () => ({ getPropertyValue: () => "" }));
  set("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  // Animation frames wait until the test runs them.
  const waiting: (() => void)[] = [];
  set("requestAnimationFrame", (callback: () => void) => waiting.push(callback));
  set("cancelAnimationFrame", () => {});
  try {
    await run(() => {
      for (const callback of waiting.splice(0)) callback();
    });
  } finally {
    for (const [name, had, value] of saved) {
      if (had) set(name, value);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

/**
 * Opens a board whose snapshot holds `background`, and answers what the test needs to push
 * patches and read what was drawn.
 */
async function openWith(background: unknown, frames: () => void) {
  // What the stand-in scene was drawn in, what the chrome heard and the host the board is drawn in.
  const themes: SceneTheme[] = [];
  const heard: unknown[] = [];
  const host = hostElement();
  const core = fakeCore({
    snapshot: () =>
      Promise.resolve({
        name: "board.snapshot",
        data: background === undefined ? SNAPSHOT : { ...SNAPSHOT, background },
      }),
  });
  // The chrome records the names it hears.
  const bridge = new Bridge(core.bindings);
  const chrome = {
    tool: () => {},
    camera: () => {},
    selection: () => {},
    menu: () => {},
    message: () => {},
    peers: () => {},
    background: (name: unknown) => void heard.push(name),
  };
  const controller = new BoardController(
    BOARD,
    bridge,
    chrome,
    null,
    () => Promise.resolve(recordingScene(themes)),
    taskFrames(),
  );
  // The board is open and has drawn its snapshot; `patch` pushes one more and lets it land.
  await controller.open(host.element);
  await settle();
  const patch = async (fields: Record<string, unknown>) => {
    core.push(TOPIC, "board.patch", {
      board: BOARD,
      seq: 2,
      blocks: [],
      removed: [],
      connectors: [],
      disconnected: [],
      ...fields,
    });
    await settle(20);
    frames();
  };
  const close = () => {
    controller.close();
    bridge.stop();
  };
  return { controller, host, themes, heard, patch, close };
}

Deno.test("board background: a snapshot's name gives the host its ground and the scene its colors", async () => {
  await withPage(async (frames) => {
    const { controller, host, themes, heard, close } = await openWith("dark_gray", frames);
    assertEquals(controller.background, "dark_gray");
    assertEquals(heard, ["dark_gray"]);
    assertEquals(host.style.get("--canvas"), "#52525b");
    assertEquals(host.style.get("--canvas-dot"), "#7a7a84");
    assertEquals(host.style.get("--ground-ink"), "#ffffff");
    assertEquals(host.attributes.get("data-ground"), "dark_gray");
    assertEquals(themes.at(-1)?.canvas, 0x52525b);
    assertEquals(themes.at(-1)?.groundInk, 0xffffff);
    close();
  });
});

Deno.test("board background: a board with none draws the theme's ground and says nothing", async () => {
  await withPage(async (frames) => {
    const { controller, host, themes, heard, close } = await openWith(undefined, frames);
    assertEquals(controller.background, null);
    assertEquals(heard, []);
    assertEquals(host.style.size, 0);
    assertEquals(host.attributes.size, 0);
    assertEquals(themes.length, 0);
    close();
  });
});

Deno.test("board background: a patch sets, replaces and clears it, and one that leaves it alone draws nothing", async () => {
  await withPage(async (frames) => {
    const { controller, host, themes, heard, patch, close } = await openWith(undefined, frames);
    await patch({ background: "black" });
    assertEquals(controller.background, "black");
    assertEquals(host.style.get("--canvas"), "#0a0a0b");
    assertEquals(host.style.get("--ground-ink"), "#ffffff");
    assertEquals(themes.length, 1);
    // A light ground gets the dark ink.
    await patch({ background: "light_yellow" });
    assertEquals(host.style.get("--canvas"), "#fdf6d3");
    assertEquals(host.style.get("--ground-ink"), "#000000");
    assertEquals(themes.length, 2);
    // A patch that does not carry it, or carries the same name, redraws nothing.
    await patch({});
    await patch({ background: "light_yellow" });
    assertEquals(themes.length, 2);
    // Null takes the ground off the host and puts the theme's own colors back.
    await patch({ background: null });
    assertEquals(controller.background, null);
    assertEquals(host.style.size, 0);
    assertEquals(host.attributes.size, 0);
    assertEquals(themes.length, 3);
    assertEquals(themes.at(-1)?.groundInk, undefined);
    assertEquals(heard, ["black", "light_yellow", null]);
    close();
  });
});

Deno.test("board background: a name no schema takes is never drawn, and the board is read again", async () => {
  await withPage(async (frames) => {
    const { controller, host, themes, patch, close } = await openWith("black", frames);
    const before = themes.length;
    for (const name of ["__proto__", "BLACK", "#000000", "url(x)", 7, ["black"]]) {
      await patch({ background: name });
    }
    assertEquals(controller.background, "black");
    assertEquals(host.style.get("--canvas"), "#0a0a0b");
    assertEquals(themes.length >= before, true);
    close();
  });
});
