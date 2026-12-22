/**
 * @module
 * The page's side of the composition (ADR-0364), with a stand-in plugin package: its commands join
 * the page's registry and its handlers the page's runner while its plugin is on; its board menu row
 * is drawn after Present and makes its call; each open board makes its part, reads its presence
 * fields and closes it; and a part that throws is handed to the watchdog while the board opens.
 * Hostile: a handler for another plugin's or the core's command, a plugin composed twice, a part
 * whose factory or whose methods throw, and a row value that is no row's.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { object, type ViewCommand } from "@notorious/commands";
import type { PluginId } from "@notorious/plugins";
import { PageCommandError, PageCommands } from "../src/pageCommands/pageCommands.ts";
import { PAGE_PLUGINS } from "../src/pagePlugins.ts";
import { boardMenuAction, boardMenuItems, type BoardMenuView } from "../src/titleBarMenu.ts";
import {
  blocksArranged,
  boardPartsPresence,
  composedPlugins,
  composePage,
  dismissBoardParts,
  eachBoardPart,
  makeBoardParts,
  pluginMainMenuViews,
} from "../src/plugins/pageComposition.ts";
import type { BoardPart, BoardPartHost, PagePlugin } from "../src/plugins/pagePlugin.ts";
import { recordingPort } from "./recordingPort.ts";
import { declareCommands } from "./declaredCommands.ts";
import { runBoardAction } from "../src/boardActions.ts";
import { reported } from "./reportsHeard.ts";

const PROBE: ViewCommand = {
  kind: "view",
  name: "app.timer.probe",
  title: "A probe",
  description: "Stands in for a plugin package's command.",
  effect: "write",
  input: object({}),
};

const ran: string[] = [];
const closed: string[] = [];

/**
 * A board part that adds a timer to presence and records its closing.
 */
const PART: BoardPart = {
  presence: () => ({ timer: { left: 1_000, length: 2_000, paused: false } }),
  hear: (others) => void ran.push(`heard ${others.length}`),
  close: () => void closed.push("probe"),
};

/**
 * The board a part is made on, beyond the clock, presence and the person: none of it read here.
 */
const NO_BOARD = {
  board: () => "01JB8Q00000000000000000BRD",
  blocks: () => [],
  selection: () => [],
  say: () => {},
  call: () => new Promise<never>(() => {}),
  camera: () => null,
  viewport: () => ({ width: 0, height: 0 }),
  glide: () => {},
  blockRect: () => undefined,
  pointer: () => null,
  menuPoint: () => null,
  toWindow: (at: { x: number; y: number }) => at,
  busy: () => false,
  allowsBringing: () => true,
  redrawCursors: () => {},
};

/**
 * A board as a part's host reads it: no tags, no blocks, nothing drawn.
 */
const HOST: BoardPartHost = {
  now: () => 0,
  send: () => {},
  self: () => ({ session: "s1", name: "" }),
  ...NO_BOARD,
  highlight: () => {},
};

// The timers plugin owns the stand-in's command through its model entry (#1717), as declared here.
declareCommands("timers", ["app.timer.probe"]);

/**
 * The stand-in plugin package, under the timers plugin's id, with two stray handlers.
 */
const STAND_IN: PagePlugin = {
  plugin: "timers",
  commands: { plugin: "timers", commands: [PROBE] },
  handlers: {
    "app.timer.probe": {
      run: (_, port) => void ran.push(`probe ${port.part("timers") === PART}`),
    },
    "app.view.pan": { run: () => void ran.push("stray core") },
    "board.comment.add": { run: () => void ran.push("stray comments") },
  },
  boardPart: () => PART,
  viewMenu: [{
    item: () => ({
      label: "Probe",
      value: "view.probe",
      items: [{ label: "One", value: "view.probe.1" }],
    }),
    calls: new Map([["view.probe.1", { command: "app.timer.probe", input: {} }]]),
  }],
};

const VIEW: BoardMenuView = {
  grid: "dots",
  snap: false,
  minimap: true,
  canUndo: true,
  canRedo: false,
  selected: 0,
  theme: "system",
};

Deno.test("a plugin package's commands and handlers join the page, and stray handlers are left out", () => {
  const refusals = composePage([STAND_IN]);
  assertEquals(refusals, {
    handlers: ["app.view.pan", "board.comment.add"],
    repeated: [],
    kinds: [],
  });
  assertEquals(composePage([STAND_IN]).repeated, ["timers"], "composing twice changes nothing");
  assertEquals(composedPlugins().length, 1);
  const { port } = recordingPort();
  const commands = new PageCommands({
    ...port,
    part: (plugin) => plugin === "timers" ? PART : undefined,
  });
  commands.run("app.timer.probe", {});
  assertEquals(ran.at(-1), "probe true", "the handler reached its part through the port");
  commands.run("app.view.pan", { x: 1, y: 0, unit: "pixels" });
  assert(!ran.includes("stray core"), "the page's own handler stays");
  // Off, its command is gone with its handler; on, both are back.
  PAGE_PLUGINS.set("timers", false);
  assertThrows(() => commands.run("app.timer.probe", {}), PageCommandError, "is not a command");
  PAGE_PLUGINS.set("timers", true);
  commands.run("app.timer.probe", {});
});

Deno.test("a plugin package's board menu row is drawn after Present, and goes with its plugin", () => {
  composePage([STAND_IN]);
  // On, the plugin's row sits between Present and Zoom and makes its call.
  const view = boardMenuItems(VIEW).find((item) =>
    typeof item !== "string" && item.value === "view"
  );
  assert(view !== undefined && typeof view !== "string" && Array.isArray(view.items));
  const values = view.items.map((item) => typeof item === "string" ? item : item.value);
  assertEquals(values.slice(values.indexOf("view.present")), [
    "view.present",
    "view.probe",
    "view.zoom",
  ]);
  assertEquals(boardMenuAction({ value: "view.probe.1" }, VIEW), {
    kind: "page",
    call: { command: "app.timer.probe", input: {} },
  });
  // A value no row has, and the submenu's own value, make no call.
  for (const value of [...PROTOTYPE_WORDS, "view.probe", "view.probe.2"]) {
    assertEquals(boardMenuAction({ value }, VIEW), null, value);
  }
  // Off, the row is not drawn.
  PAGE_PLUGINS.set("timers", false);
  const hidden = boardMenuItems(VIEW).find((item) =>
    typeof item !== "string" && item.value === "view"
  );
  assert(hidden !== undefined && typeof hidden !== "string" && Array.isArray(hidden.items));
  assert(!hidden.items.some((item) => typeof item !== "string" && item.value === "view.probe"));
  PAGE_PLUGINS.set("timers", true);
});

Deno.test("each board makes the composed parts, reads their presence and closes them", () => {
  composePage([STAND_IN]);
  const parts = makeBoardParts(HOST);
  assert(parts.get("timers") === PART);
  assertEquals(boardPartsPresence(parts), { timer: { left: 1_000, length: 2_000, paused: false } });
  eachBoardPart(parts, (part) => part.hear?.([]));
  assertEquals(ran.at(-1), "heard 0");
  eachBoardPart(parts, (part) => part.close());
  assertEquals(closed.at(-1), "probe");
});

Deno.test("a part that throws is handed to the watchdog, and the board keeps the others", async () => {
  const angry: BoardPart = {
    presence: () => {
      throw new RangeError("a plugin's own fault");
    },
    close: () => {
      throw new RangeError("a plugin's own fault on closing");
    },
  };
  const parts = new Map<PluginId, BoardPart>([["timers", angry], ["voting", PART]]);
  const heard = await reported(() => {
    assertEquals(boardPartsPresence(parts), {
      timer: { left: 1_000, length: 2_000, paused: false },
    });
    eachBoardPart(parts, (part) => part.close());
  });
  assertEquals(heard.length, 2);
  assert(heard.every((error) => error instanceof RangeError));
  assertEquals(closed.at(-1), "probe", "the other part still closed");
});

Deno.test("a plugin whose board part cannot be made is left out, and the board opens with the rest", async () => {
  composePage([STAND_IN, {
    plugin: "voting",
    commands: { plugin: "voting", commands: [] },
    boardPart: () => {
      throw new RangeError("a part that cannot be made");
    },
  }]);
  let parts = new Map<PluginId, BoardPart>();
  const heard = await reported(() => {
    parts = new Map(
      makeBoardParts(HOST),
    );
  });
  assertEquals(heard.length, 1);
  assert(parts.get("timers") === PART, "the other plugin's part is made");
  assertEquals(parts.has("voting"), false);
});

Deno.test("Escape on a board's parts stops at the first that ends something; one that throws ends nothing", async () => {
  // Parts that end nothing, throw, or end something and say so.
  const told: string[] = [];
  const quiet: BoardPart = { dismiss: () => false, close: () => {} };
  const angry: BoardPart = {
    dismiss: () => {
      throw new RangeError("a plugin's own fault on Escape");
    },
    close: () => {},
  };
  const asking = (name: string): BoardPart => ({
    dismiss: () => {
      told.push(name);
      return true;
    },
    close: () => {},
  });
  // One that ends something stops Escape there; the one that throws is reported and passed over.
  const ending = asking("ended");
  const later = asking("later");
  assertEquals(dismissBoardParts(new Map()), false, "no part ends nothing");
  assertEquals(dismissBoardParts(new Map([["timers", quiet]])), false);
  const heard = await reported(() => {
    const parts = new Map<PluginId, BoardPart>([
      ["timers", angry],
      ["voting", quiet],
      ["tags", ending],
      ["stamps", later],
    ]);
    assertEquals(dismissBoardParts(parts), true);
  });
  assertEquals(heard.length, 1);
  assertEquals(told, ["ended"], "the part after the one that ended is not asked");
});

Deno.test("the main menu's plugin rows are the shown plugins', and one that throws is left out", async () => {
  composePage([STAND_IN, {
    plugin: "tags",
    commands: { plugin: "tags", commands: [] },
    mainMenuView: [
      { entry: (run) => ({ label: "Probe row", run: () => run("app.timer.probe", {}) }) },
      {
        entry: () => {
          throw new RangeError("a row that cannot be made");
        },
      },
    ],
  }]);
  PAGE_PLUGINS.set("tags", true);
  const asked: string[] = [];
  const heard = await reported(() => {
    const rows = pluginMainMenuViews((command) => void asked.push(command));
    assertEquals(rows.map((row) => row.label), ["Probe row"]);
    rows[0]?.run?.();
  });
  assertEquals([heard.length, asked], [1, ["app.timer.probe"]]);
  PAGE_PLUGINS.set("tags", false);
  assertEquals(pluginMainMenuViews(() => {}), [], "a plugin off adds no row");
  PAGE_PLUGINS.set("tags", true);
});

/**
 * A stand-in for the layers plugin's Move to layer, which the selection menu's rows name.
 */
const MOVE_STAND_IN: PagePlugin = {
  plugin: "layers",
  commands: {
    plugin: "layers",
    commands: [{ ...PROBE, name: "app.selection.move_to_layer", title: "Move to layer" }],
  },
};

Deno.test("a menu row naming a plugin package's view command runs it on the page, not as an edit", () => {
  composePage([MOVE_STAND_IN]);
  const commands: string[] = [];
  const edits: string[] = [];
  const ports = {
    selection: ["a"],
    run: (calls: readonly { readonly command: string }[]) =>
      void edits.push(...calls.map((call) => call.command)),
    edit: () => {},
    command: (name: string) => void commands.push(name),
    add: () => {},
  };
  // Move to layer joined the page's registry with its plugin; a core view command is the page's.
  runBoardAction(
    { command: "app.selection.move_to_layer", input: { layer: "Top" } },
    undefined,
    ports,
  );
  runBoardAction({ command: "app.view.fit", input: {} }, undefined, ports);
  // An edit, and a plugin's command no composed package handed in, go to the board, which plans
  // or refuses them.
  runBoardAction({ command: "board.block.remove", input: { id: "a" } }, undefined, ports);
  runBoardAction({ command: "app.selection.copy_image", input: {} }, undefined, ports);
  assertEquals(commands, ["app.selection.move_to_layer", "app.view.fit"]);
  assertEquals(edits, ["board.block.remove", "app.selection.copy_image"]);
});

Deno.test("blocks drawn elsewhere: a part that reads them itself is told so, the rest hear moved (#2926)", async () => {
  // Four parts: one that reads the blocks itself, one that follows the camera, one that hears
  // nothing and one that throws; each is told the way its own hooks say.
  const heard: string[] = [];
  const reading: BoardPart = {
    close: () => {},
    moved: () => void heard.push("reading moved"),
    arranged: () => void heard.push("reading arranged"),
  };
  const following: BoardPart = { close: () => {}, moved: () => void heard.push("following moved") };
  const silent: BoardPart = { close: () => {} };
  const angry: BoardPart = {
    close: () => {},
    arranged: () => {
      throw new RangeError("a plugin's own fault");
    },
  };
  const parts = new Map<PluginId, BoardPart>([
    ["timers", reading],
    ["voting", following],
    ["tags", silent],
    ["layers", angry],
  ]);
  const errors = await reported(() => blocksArranged(parts));
  assertEquals(heard, ["reading arranged", "following moved"]);
  assertEquals(
    errors.length,
    1,
    "a part that throws is handed to the watchdog, the others still heard",
  );
  blocksArranged(new Map());
  // What else is done once every part is told (a card measured also tells the chrome) is done once, after.
  heard.length = 0;
  const after: string[] = [];
  await reported(() => blocksArranged(parts, () => after.push(heard.join(" and "))));
  assertEquals(after, ["reading arranged and following moved"]);
  blocksArranged(new Map(), () => after.push("no parts"));
  assertEquals(after.at(-1), "no parts");
});
