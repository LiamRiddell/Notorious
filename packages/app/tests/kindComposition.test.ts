/**
 * @module
 * A block kind a plugin package hands the page (ADR-0364 addendum): composing joins its drawing
 * to the canvas and its view to the app, once, before the first draw; the rail gains its slot and
 * the key map its tool key; the view lookup answers the kind's own view while its plugin is on
 * and the placeholder while it is off, and the canvas keeps its drawing whatever the switch, so
 * drawing reads no plugin state; Select similar takes its words from the view. Hostile: a kind
 * another plugin owns, halves of different kinds, a view holding another definition, a shared
 * kind's replacement, a tool key that clashes, a toolbar section declared unlike another kind's
 * and a kind no build lists are each refused by name, and the page keeps what it had.
 *
 * The tests run in order: the refusals before the stand-in stamp joins.
 */
import { STICKY_VIEW } from "#sticky-page";
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { type BlockDrawing, drawingOf, FALLBACK_DRAWING, type SceneBlock } from "@notorious/canvas";
import { BLOCK_DEFINITIONS, BLOCK_KINDS, defineBlock, NO_STYLE } from "@notorious/model/blocks";
import { joinModelParts } from "@notorious/model/plugin";
import { PLUGIN_IDS, type PluginId } from "@notorious/plugins";
import type { PluginsView } from "@notorious/protocol";
import { composePage } from "../src/plugins/pageComposition.ts";
import { joinBlockKinds } from "../src/plugins/kindComposition.ts";
import type { BlockKindPart } from "../src/plugins/blockKindPart.ts";
import type { PagePlugin } from "../src/plugins/pagePlugin.ts";
import { BLOCK_VIEWS, viewOf, viewsInOrder } from "../src/blocks/registry.ts";
import type { BlockKindView } from "../src/blocks/shared/contract.ts";
import { plainInstance } from "../src/blocks/shared/plainInstance.ts";
import { similarItems } from "../src/blocks/similarRows.ts";
import { isPlaceholderView } from "../src/placeholderView.ts";
import { applyPagePlugins } from "../src/pagePlugins.ts";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { RAIL_SLOTS } from "../src/toolSlots.ts";

/**
 * A stand-in for the stamp's definition, which is the stamps plugin's model part (ADR-0368): a
 * note's rules under the stamp's name, joined into this process's model as the plugin's part is,
 * so a view of the kind holds the model's definition.
 */
const STAND_IN_STAMP = defineBlock({
  ...BLOCK_DEFINITIONS.note,
  kind: "stamp",
  noun: { bare: "stamp", indefinite: "a stamp", plural: "stamps" },
  interaction: {
    ...BLOCK_DEFINITIONS.note.interaction,
    textInPlace: "none",
    typing: "none",
    activation: "nothing",
    onCreate: "select",
    kindRows: [],
  },
});
assertEquals(
  joinModelParts([{
    plugin: "stamps",
    release: "0.15.0",
    version: 1,
    blockKinds: ["stamp"],
    commands: { names: [], prefixes: [] },
    kinds: [STAND_IN_STAMP],
    migrations: [],
  }]),
  [],
);
/**
 * A copy of `value` with `key` set to `given`, which its type may not allow: a hostile part.
 */
function withField<T extends object>(value: T, key: string, given: unknown): T {
  const made = { ...value };
  Reflect.set(made, key, given);
  return Object.freeze(made);
}

/**
 * A drawing of `kind`, which may be no kind's name: the fallback's look, filed under it.
 */
function drawingFor(kind: unknown): BlockDrawing {
  return withField(FALLBACK_DRAWING, "kind", kind);
}

/**
 * A stand-in for the stamps plugin's view: its tool on K after Comment, no toolbar, and Select
 * similar's words of its own.
 */
function stampView(over: Partial<BlockKindView<"stamp">> = {}): BlockKindView<"stamp"> {
  return Object.freeze({
    kind: "stamp",
    definition: STAND_IN_STAMP,
    tool: { key: "K", railPlace: 7.6, icon: "sticker", label: "Stamp" },
    // A card that draws nothing, as the group's did before the groups plugin took it (ADR-0392).
    card: Object.freeze({ Body: () => null, offsetTop: 0, measuresHeight: false }),
    editing: null,
    opens: null,
    makes: Object.freeze([]),
    toolbar: Object.freeze([]),
    similarWords: () => "All stand-in stamps",
    mount: () => plainInstance([]),
    ...over,
  });
}

/**
 * A plugin package handing in `parts` as `plugin`.
 */
function pluginWith(plugin: PluginId, parts: readonly BlockKindPart[]): PagePlugin {
  return { plugin, commands: { plugin, commands: [] }, blockKinds: parts };
}

/**
 * A stamp at the origin.
 */
function stamp(id: string): SceneBlock {
  return {
    id,
    kind: "stamp",
    x: 0,
    y: 0,
    w: 48,
    h: 48,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * Every plugin on but `off`.
 */
function pluginsBut(off: readonly string[]): PluginsView {
  return {
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, !off.includes(id)])),
    pinned: [],
  };
}

const VIEW = stampView();
const DRAWING = drawingFor("stamp");
const PART: BlockKindPart = { kind: "stamp", drawing: DRAWING, view: VIEW };

/**
 * Whether the page draws, shows, slots or binds the stamp at all.
 */
function stampJoined(): boolean {
  return drawingOf("stamp") !== FALLBACK_DRAWING || !isPlaceholderView(viewOf("stamp")) ||
    RAIL_SLOTS.some((slot) => slot.id === "stamp") ||
    APP_KEY_MAP.keysFor("app.tool.set", { tool: "stamp" }).length > 0;
}

Deno.test("hostile: a kind that is not whole, not its plugin's, or no kind is refused by name", () => {
  const section = BLOCK_VIEWS.note.toolbar[0];
  assert(section !== undefined);
  // The sticky's drawing as composed here (`#sticky-page`), which a replacement may not take.
  const stickyDrawing = drawingOf("sticky");
  const cases: readonly PagePlugin[] = [
    // The stamp handed in by a plugin that does not own it.
    pluginWith("timers", [PART]),
    // A shared kind's replacement, though its plugin owns it.
    pluginWith("stickies", [{
      kind: "sticky",
      drawing: drawingFor("sticky"),
      view: STICKY_VIEW,
    }]),
    // Halves of different kinds, and a view holding another kind's definition.
    pluginWith("stamps", [{ kind: "stamp", drawing: drawingFor("frame"), view: VIEW }]),
    pluginWith("stamps", [{
      kind: "stamp",
      drawing: DRAWING,
      view: withField(stampView(), "definition", BLOCK_DEFINITIONS.note),
    }]),
    // The sticky's key N, and the note's first section declared another way.
    pluginWith("stamps", [{
      kind: "stamp",
      drawing: DRAWING,
      view: stampView({ tool: { key: "N", railPlace: 7.6, icon: "sticker", label: "Stamp" } }),
    }]),
    pluginWith("stamps", [{
      kind: "stamp",
      drawing: DRAWING,
      view: stampView({ toolbar: [{ ...section, order: section.order + 1 }] }),
    }]),
    // A kind no build lists, and the prototype's names.
    pluginWith("stamps", [withField(PART, "kind", "hologram")]),
    ...PROTOTYPE_WORDS.map((word) => pluginWith("stamps", [withField(PART, "kind", word)])),
  ];
  // Each is refused by its kind's name, and the page keeps what it had.
  for (const plugin of cases) {
    const kinds = (plugin.blockKinds ?? []).map((part) => String(part.kind));
    assertEquals(joinBlockKinds([plugin]), kinds, kinds.join());
  }
  assertEquals(stampJoined(), false, "nothing of a refused kind joined");
  assertStrictEquals(drawingOf("sticky"), stickyDrawing, "a joined kind keeps its own");
  assertStrictEquals(viewOf("sticky"), STICKY_VIEW);
  // The frame, the shape, the drawing, the image, the group, the stamp, the table and the Mermaid
  // diagram are their plugins', which this process is not composed with.
  assertEquals(viewsInOrder().length, BLOCK_KINDS.length - 8);
});

Deno.test("a plugin's kind joins the canvas, the views, the rail and the keys once", () => {
  assertEquals(composePage([pluginWith("stamps", [PART])]).kinds, []);
  assertStrictEquals(drawingOf("stamp"), DRAWING);
  assertStrictEquals(viewOf("stamp"), VIEW);
  // Every kind but the frame, the shape, the drawing, the image, the group, the table and the
  // Mermaid diagram, whose plugins this process is not composed with.
  const notComposed: readonly string[] = [
    "frame",
    "shape",
    "stroke",
    "image",
    "group",
    "table",
    "mermaid",
  ];
  assertEquals(
    viewsInOrder().map((view) => view.kind),
    BLOCK_KINDS.filter((kind) => !notComposed.includes(kind)),
  );
  const ids = RAIL_SLOTS.map((slot) => slot.id);
  assertEquals(ids.indexOf("stamp"), ids.indexOf("comment") + 1, "the Stamp slot after Comment");
  assertEquals(APP_KEY_MAP.label("app.tool.set", { tool: "stamp" }), "K");
  // Composing again, or joining the same part again, changes nothing.
  const views = viewsInOrder();
  assertEquals(composePage([pluginWith("stamps", [PART])]), {
    handlers: [],
    repeated: ["stamps"],
    kinds: [],
  });
  assertEquals(joinBlockKinds([pluginWith("stamps", [PART])]), []);
  assertStrictEquals(viewsInOrder(), views, "the same list, so nothing reads it again");
});

Deno.test("the kind's view follows its plugin's switch, and its drawing does not", () => {
  try {
    applyPagePlugins(pluginsBut(["stamps"]));
    const off = viewOf("stamp");
    assert(isPlaceholderView(off), "read only while its plugin is off");
    assertEquals(off?.definition, STAND_IN_STAMP, "it keeps its place and size");
    assertStrictEquals(drawingOf("stamp"), DRAWING, "the canvas looks nothing up per frame");
    applyPagePlugins(pluginsBut([]));
    assertStrictEquals(viewOf("stamp"), VIEW, "its own view again, with no reload");
  } finally {
    applyPagePlugins(undefined);
  }
});

Deno.test("Select similar's row takes its words from the kind's view", () => {
  assertEquals(similarItems([stamp("s1"), stamp("s2")])[0]?.label, "All stand-in stamps");
  assertEquals(similarItems([stamp("s1")], () => undefined)[0]?.label, "All stamps");
  assertEquals(similarItems([stamp("s1")], () => BLOCK_VIEWS.note)[0]?.label, "All stamps");
});
