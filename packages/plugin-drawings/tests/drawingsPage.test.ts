/**
 * @module
 * What the drawings plugin hands the page (ADR-0364 addendum, ADR-0390): the stroke kind, whole, as
 * one drawing and one view of the kind its manifest owns, the view holding the model part's
 * definition, and no commands of its own handed in. Composing the page with it leaves nothing out,
 * and composing again changes nothing. Hostile: the plugin is no other kind's owner and hands in
 * nothing else; its manifest still owns Smart drawing's and the pen's commands, gated by the
 * registry in the shared packages.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { BLOCK_KINDS, blockDefinition } from "@notorious/model/blocks";
import { kindsOf, pluginOf, pluginOfCommand, pluginOfKind } from "@notorious/plugins";
import { composePage } from "@notorious/app/page";
import { DRAWINGS_COMMANDS, DRAWINGS_PAGE, PACKAGE_NAME, STROKE_KIND } from "../module.ts";
import { STROKE_DRAWING } from "../src/strokeDrawing.ts";
import { STROKE_VIEW } from "../src/strokeView.ts";
import { DRAWINGS_MODEL, STROKE } from "../model.ts";

Deno.test("the drawings plugin hands the page the stroke kind, whole, and no commands", () => {
  assertEquals(DRAWINGS_PAGE.plugin, "drawings");
  assert(DRAWINGS_PAGE.commands === DRAWINGS_COMMANDS);
  assertEquals(DRAWINGS_COMMANDS.commands, []);
  assertEquals(DRAWINGS_PAGE.blockKinds, [STROKE_KIND]);
  assert(STROKE_KIND.drawing === STROKE_DRAWING && STROKE_KIND.view === STROKE_VIEW);
  assertEquals([STROKE_KIND.kind, STROKE_DRAWING.kind, STROKE_VIEW.kind], [
    "stroke",
    "stroke",
    "stroke",
  ]);
  assert(STROKE_VIEW.definition === STROKE, "the model part's definition, not a copy");
  assert(DRAWINGS_PAGE.model === DRAWINGS_MODEL && DRAWINGS_MODEL.kinds[0] === STROKE);
  assertEquals(DRAWINGS_MODEL.migrations, []);
  // Nothing else of the page's parts: a drawing has no handlers, board part, views or menu rows.
  for (const part of ["handlers", "boardPart", "boardViews", "viewMenu", "editMenu"] as const) {
    assertEquals(DRAWINGS_PAGE[part], undefined, part);
  }
  assert(Object.isFrozen(DRAWINGS_PAGE) && Object.isFrozen(STROKE_KIND));
  assert(Object.isFrozen(DRAWINGS_MODEL) && Object.isFrozen(DRAWINGS_MODEL.kinds));
});

Deno.test("the manifest names this package and owns the drawing, and only the drawing", () => {
  assertEquals(pluginOf("drawings")?.codePackage, PACKAGE_NAME);
  assertEquals(kindsOf("drawings"), ["stroke"]);
  const owned = BLOCK_KINDS.filter((kind) => pluginOfKind(kind) === "drawings");
  assertEquals(owned, (DRAWINGS_PAGE.blockKinds ?? []).map((part) => part.kind));
  // Smart drawing's and the pen's commands stay the shared packages', still the plugin's switch.
  assertEquals(pluginOfCommand("board.stroke.recognize"), "drawings");
  assertEquals(pluginOfCommand("app.pen.preset.set"), "drawings");
  for (const word of ["__proto__", "constructor", "Stroke", "stroke "]) {
    assert(pluginOfKind(word) !== "drawings", word);
  }
});

Deno.test("composing the page with the drawings plugin leaves nothing out, and twice changes nothing", () => {
  assertEquals(composePage([DRAWINGS_PAGE]), { handlers: [], repeated: [], kinds: [] });
  // Composing joined the stroke's definition into the page's model first (ADR-0368).
  assert(blockDefinition("stroke") === STROKE);
  assertEquals(composePage([DRAWINGS_PAGE]), { handlers: [], repeated: ["drawings"], kinds: [] });
});
