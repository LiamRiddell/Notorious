/**
 * @module
 * What the stamps plugin hands the page (ADR-0364 addendum): the stamp kind, whole, as one
 * drawing and one view of the kind its manifest owns, the view holding the model's definition,
 * and no commands of its own. Composing the page with it leaves nothing out, and composing again
 * changes nothing. Hostile: the plugin is no other kind's owner and hands in nothing else.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { BLOCK_KINDS, blockDefinition } from "@notorious/model/blocks";
import { kindsOf, pluginOf, pluginOfKind } from "@notorious/plugins";
import { composePage } from "@notorious/app/page";
import { PACKAGE_NAME, STAMP_KIND, STAMPS_COMMANDS, STAMPS_PAGE } from "../module.ts";
import { STAMP_DRAWING } from "../src/stampDrawing.ts";
import { STAMP_VIEW } from "../src/stampView.ts";
import { STAMP, STAMPS_MODEL } from "../model.ts";

Deno.test("the stamps plugin hands the page the stamp kind, whole, and no commands", () => {
  assertEquals(STAMPS_PAGE.plugin, "stamps");
  assert(STAMPS_PAGE.commands === STAMPS_COMMANDS);
  assertEquals(STAMPS_COMMANDS.commands, []);
  assertEquals(STAMPS_PAGE.blockKinds, [STAMP_KIND]);
  assert(STAMP_KIND.drawing === STAMP_DRAWING && STAMP_KIND.view === STAMP_VIEW);
  assertEquals([STAMP_KIND.kind, STAMP_DRAWING.kind, STAMP_VIEW.kind], ["stamp", "stamp", "stamp"]);
  assert(STAMP_VIEW.definition === STAMP, "the model part's definition, not a copy");
  assert(STAMPS_PAGE.model === STAMPS_MODEL && STAMPS_MODEL.kinds[0] === STAMP);
  // Nothing else of the page's parts: the stamp has no handlers, board part, views or menu rows.
  for (const part of ["handlers", "boardPart", "boardViews", "viewMenu", "editMenu"] as const) {
    assertEquals(STAMPS_PAGE[part], undefined, part);
  }
  assert(Object.isFrozen(STAMPS_PAGE) && Object.isFrozen(STAMP_KIND));
});

Deno.test("the manifest names this package and owns the stamp, and only the stamp", () => {
  assertEquals(pluginOf("stamps")?.codePackage, PACKAGE_NAME);
  assertEquals(kindsOf("stamps"), ["stamp"]);
  const owned = BLOCK_KINDS.filter((kind) => pluginOfKind(kind) === "stamps");
  assertEquals(owned, (STAMPS_PAGE.blockKinds ?? []).map((part) => part.kind));
});

Deno.test("composing the page with the stamps plugin leaves nothing out, and twice changes nothing", () => {
  assertEquals(composePage([STAMPS_PAGE]), { handlers: [], repeated: [], kinds: [] });
  // Composing joined the stamp's definition into the page's model first (ADR-0368).
  assert(blockDefinition("stamp") === STAMP);
  assertEquals(composePage([STAMPS_PAGE]), { handlers: [], repeated: ["stamps"], kinds: [] });
});
