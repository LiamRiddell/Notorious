/**
 * @module
 * What the stickies plugin hands the page (#1544, ADR-0364 addendum, ADR-0384): the sticky kind,
 * whole, as one drawing and one view of the kind its manifest owns, the view holding the model
 * part's definition; its three edits and Bulk mode's view command, each owned by its manifest; and
 * Bulk mode's handler, run on the port's `bulkStickies`. Composing the page with it leaves nothing
 * out, and composing again changes nothing. Hostile: the plugin is no other kind's owner, its
 * handler reads its input through the command's schema, and an input too long is refused.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BLOCK_KINDS, blockDefinition } from "@notorious/model/blocks";
import { kindsOf, pluginOf, pluginOfCommand, pluginOfKind } from "@notorious/plugins";
import { MAX_PASTED_TEXT } from "@notorious/commands";
import { composePage } from "@notorious/app/page";
import type { PluginPort } from "@notorious/app/plugin";
import { PACKAGE_NAME, STICKIES_COMMANDS, STICKIES_PAGE, STICKY_KIND } from "../module.ts";
import { STICKY_DRAWING } from "../src/stickyDrawing.ts";
import { STICKY_HANDLERS } from "../src/stickyHandlers.ts";
import { STICKY_VIEW } from "../src/stickyView.ts";
import { STICKIES_MODEL, STICKY } from "../model.ts";
import { pluginPortStandIn } from "#plugin-port";

/**
 * A port that keeps the text Bulk mode hands it, and does nothing else.
 */
function bulkPort(): { port: PluginPort; texts: string[] } {
  const texts: string[] = [];
  // Every member a handler may reach does nothing but `bulkStickies`, which keeps what it is handed.
  const port: PluginPort = pluginPortStandIn({
    selectionEdits: {
      unlocked: () => ({ free: [], locked: 0 }),
      changeable: () => [],
      write: () => Promise.resolve(null),
      lockedHint: () => "",
    },
    bulkStickies: (text) => void texts.push(text),
  });
  return { port, texts };
}

Deno.test("the stickies plugin hands the page the sticky kind, whole, with its commands", () => {
  assertEquals(STICKIES_PAGE.plugin, "stickies");
  assert(STICKIES_PAGE.commands === STICKIES_COMMANDS);
  assertEquals(STICKIES_COMMANDS.commands.map((command) => command.name), [
    "board.sticky.shape",
    "board.sticky.size",
    "board.sticky.add_next",
    "app.sticky.bulk",
  ]);
  assertEquals(STICKIES_PAGE.blockKinds, [STICKY_KIND]);
  assert(STICKY_KIND.drawing === STICKY_DRAWING && STICKY_KIND.view === STICKY_VIEW);
  assertEquals([STICKY_KIND.kind, STICKY_DRAWING.kind, STICKY_VIEW.kind], [
    "sticky",
    "sticky",
    "sticky",
  ]);
  assert(STICKY_VIEW.definition === STICKY, "the model part's definition, not a copy");
  assert(STICKIES_PAGE.model === STICKIES_MODEL && STICKIES_MODEL.kinds[0] === STICKY);
  assertEquals(STICKIES_MODEL.migrations, []);
  assert(STICKIES_PAGE.handlers === STICKY_HANDLERS);
  for (const part of ["boardPart", "boardViews", "viewMenu", "editMenu"] as const) {
    assertEquals(STICKIES_PAGE[part], undefined, part);
  }
  assert(Object.isFrozen(STICKIES_PAGE) && Object.isFrozen(STICKY_KIND));
});

Deno.test("the manifest names this package, owns the sticky alone and each of its commands", () => {
  assertEquals(pluginOf("stickies")?.codePackage, PACKAGE_NAME);
  assertEquals(kindsOf("stickies"), ["sticky"]);
  const owned = BLOCK_KINDS.filter((kind) => pluginOfKind(kind) === "stickies");
  assertEquals(owned, (STICKIES_PAGE.blockKinds ?? []).map((part) => part.kind));
  for (const command of STICKIES_COMMANDS.commands) {
    assertEquals(pluginOfCommand(command.name), "stickies", command.name);
  }
});

Deno.test("Bulk mode's handler hands the text to the board's paste, read through its schema", () => {
  const { port, texts } = bulkPort();
  const bulk = STICKY_HANDLERS["app.sticky.bulk"];
  assert(bulk !== undefined);
  bulk.run({ text: "One\nTwo" }, port);
  bulk.run({ text: "" }, port);
  assertEquals(texts, ["One\nTwo", ""]);
  assertThrows(() => bulk.run({ text: 7 }, port));
  assertThrows(() => bulk.run({ text: "x".repeat(MAX_PASTED_TEXT + 1) }, port));
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(Object.hasOwn(STICKY_HANDLERS, word), false, word);
  }
  assertEquals(texts.length, 2, "a refused input pastes nothing");
});

Deno.test("composing the page with the stickies plugin leaves nothing out, and twice changes nothing", () => {
  assertEquals(composePage([STICKIES_PAGE]), { handlers: [], repeated: [], kinds: [] });
  // Composing joined the sticky's definition into the page's model first (ADR-0368).
  assert(blockDefinition("sticky") === STICKY);
  assertEquals(composePage([STICKIES_PAGE]), { handlers: [], repeated: ["stickies"], kinds: [] });
});

Deno.test("sticky drawing: its selection line sits outside its edge, as the reference whiteboard draws it (ADR-0418)", () => {
  assertEquals(STICKY_DRAWING.selectionOffset, "outset");
});
