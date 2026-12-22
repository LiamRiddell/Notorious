/**
 * @module
 * Stand-ins for the arranging plugin's keyed commands (ADR-0376) in the page's keyboard tests: the
 * page's dispatcher, key map and scope rules are the core's, and the commands whose keys they test
 * are the arranging plugin's, which no package here may import. Each stand-in has the plugin
 * command's name, input, keys and availability, and its handler writes one call through the
 * port's `selectionEdits`, which the recording port logs as `<verb> <value>` ("align left"). The
 * plugin's own commands and handlers are tested in `packages/plugin-arranging`, and composed in
 * `apps/desktop/plugins/tests/composition.test.ts`. Importing this module composes the page.
 */
import { declareCommands } from "./declaredCommands.ts";
import { type KeyBinding, object, oneOf, type Schema, type ViewCommand } from "@notorious/commands";
import { ARRANGE_TARGETS } from "@notorious/model/blocks";
import { FLIP_AXIS } from "@notorious/protocol";
import { composePage } from "../src/plugins/pageComposition.ts";
import type { PluginHandler, PluginPort } from "../src/plugins/pagePlugin.ts";

const EDGES = ["left", "center", "right", "top", "middle", "bottom"] as const;
const ARRANGE = object({ to: oneOf(ARRANGE_TARGETS, "Where") });
const FLIP = object({ axis: FLIP_AXIS });
const ALIGN = object({ edge: oneOf(EDGES, "The edge") });
const DISTRIBUTE = object({ axis: oneOf(["horizontal", "vertical"] as const, "The axis") });

/**
 * The plugin's arrange keys: the reference whiteboard's page keys and a design tool's brackets, the
 * steps repeating.
 */
const ARRANGE_KEYS: readonly KeyBinding[] = ([
  ["PageUp", "front"],
  ["Ctrl+Shift+]", "front"],
  ["PageDown", "back"],
  ["Ctrl+Shift+[", "back"],
  ["Shift+PageUp", "forward"],
  ["Ctrl+]", "forward"],
  ["Shift+PageDown", "backward"],
  ["Ctrl+[", "backward"],
] as const).map(([keys, to]): KeyBinding => ({
  keys,
  when: "selection",
  input: { to },
  ...(to === "forward" || to === "backward" ? { repeat: true } : {}),
}));

/**
 * The plugin's align keys: Alt with a letter for each edge.
 */
const ALIGN_KEYS: readonly KeyBinding[] = ([
  ["A", "left"],
  ["D", "right"],
  ["W", "top"],
  ["S", "bottom"],
  ["H", "center"],
  ["V", "middle"],
] as const).map(([key, edge]): KeyBinding => ({
  keys: `Alt+${key}`,
  when: "selection",
  input: { edge },
}));

/**
 * A stand-in view command with the plugin command's name, input and keys.
 */
function standIn<Input>(
  name: string,
  input: Schema<Input>,
  keys: readonly KeyBinding[],
): ViewCommand<Input> {
  const description = `Stands in for ${name}.`;
  return { kind: "view", name, title: name, description, effect: "write", input, keys };
}

/**
 * Whether blocks or lines are selected, and whether blocks are, as the plugin's handlers ask.
 */
const someSelected = (_: unknown, port: PluginPort) =>
  port.selection.length > 0 || port.connectorSelection.length > 0;
const blocksSelected = (_: unknown, port: PluginPort) => port.selection.length > 0;

/**
 * A handler that writes one call named `verb` with its input read by `schema`.
 */
function writes<Input extends Readonly<Record<string, unknown>>>(
  verb: string,
  schema: Schema<Input>,
  available: PluginHandler["available"],
): PluginHandler {
  return {
    run: (input, port) =>
      void port.selectionEdits.write([{ command: verb, input: schema.read(input, "input") }]),
    available,
  };
}

declareCommands(
  "arranging",
  [
    "board.block.align",
    "board.block.distribute",
    "board.block.arrange",
    "board.block.tidy",
    "board.block.match_size",
    "board.block.layout",
    "board.block.separate",
    "board.block.overlaps",
    "board.block.measure",
    "board.block.flip",
    "app.selection.align",
    "app.selection.distribute",
    "app.selection.arrange",
    "app.selection.flip",
  ],
  [],
);

composePage([{
  plugin: "arranging",
  commands: {
    plugin: "arranging",
    commands: [
      standIn("app.selection.arrange", ARRANGE, ARRANGE_KEYS),
      standIn("app.selection.flip", FLIP, [
        { keys: "Shift+H", when: "selection", input: { axis: "horizontal" } },
        { keys: "Shift+V", when: "selection", input: { axis: "vertical" } },
      ]),
      standIn("app.selection.align", ALIGN, ALIGN_KEYS),
      standIn("app.selection.distribute", DISTRIBUTE, [
        { keys: "Alt+Shift+H", when: "selection", input: { axis: "horizontal" } },
        { keys: "Alt+Shift+V", when: "selection", input: { axis: "vertical" } },
      ]),
    ],
  },
  handlers: {
    "app.selection.arrange": writes("arrange", ARRANGE, someSelected),
    "app.selection.flip": writes("flip", FLIP, someSelected),
    "app.selection.align": writes("align", ALIGN, blocksSelected),
    "app.selection.distribute": writes("distribute", DISTRIBUTE, blocksSelected),
  },
}]);
