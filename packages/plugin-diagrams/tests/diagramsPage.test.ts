/**
 * @module
 * What the diagrams plugin hands the page and the registry (ADR-0364 addendum, ADR-0391): the
 * Mermaid diagram kind, whole, as one drawing and one view of the kind its manifest owns, the view
 * holding the model part's definition, and `board.mermaid.export`, which reads the core's input.
 * Composing the page with it leaves nothing out, and composing again changes nothing. Hostile: the
 * plugin is no other kind's owner, its command refuses what its input refuses, and a registry
 * without the plugin knows no such command.
 */
import "#every-plugin-model";
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BLOCK_KINDS, blockDefinition } from "@notorious/model/blocks";
import { kindsOf, pluginOf, pluginOfKind } from "@notorious/plugins";
import {
  CHECK_DIAGRAM_INPUT,
  createRegistry,
  EXPORT_DIAGRAM_INPUT,
  InputError,
} from "@notorious/commands";
import { composePage } from "@notorious/app/page";
import { DIAGRAMS_COMMANDS, DIAGRAMS_PAGE, MERMAID_KIND, PACKAGE_NAME } from "../module.ts";
import { CHECK_DIAGRAM, COPY_SOURCE, EXPORT_DIAGRAM } from "../commands.ts";
import { MERMAID_DRAWING } from "../src/diagramDrawing.ts";
import { MERMAID_VIEW } from "../src/diagramView.ts";
import { DIAGRAMS_MODEL, MERMAID } from "../model.ts";

Deno.test("the diagrams plugin hands the page the Mermaid diagram kind, whole, and its export", () => {
  assertEquals(DIAGRAMS_PAGE.plugin, "diagrams");
  assert(DIAGRAMS_PAGE.commands === DIAGRAMS_COMMANDS);
  assertEquals(DIAGRAMS_COMMANDS.commands, [EXPORT_DIAGRAM, CHECK_DIAGRAM, COPY_SOURCE]);
  assertEquals(DIAGRAMS_PAGE.blockKinds, [MERMAID_KIND]);
  assert(MERMAID_KIND.drawing === MERMAID_DRAWING && MERMAID_KIND.view === MERMAID_VIEW);
  assertEquals([MERMAID_KIND.kind, MERMAID_DRAWING.kind, MERMAID_VIEW.kind], [
    "mermaid",
    "mermaid",
    "mermaid",
  ]);
  assert(MERMAID_VIEW.definition === MERMAID, "the model part's definition, not a copy");
  assert(DIAGRAMS_PAGE.model === DIAGRAMS_MODEL && DIAGRAMS_MODEL.kinds[0] === MERMAID);
  assertEquals(DIAGRAMS_MODEL.migrations, []);
  for (const part of ["boardViews", "viewMenu", "editMenu"] as const) {
    assertEquals(DIAGRAMS_PAGE[part], undefined, part);
  }
  assert(Object.isFrozen(DIAGRAMS_PAGE) && Object.isFrozen(MERMAID_KIND));
});

Deno.test("the manifest names this package and owns the Mermaid diagram, and only it", () => {
  assertEquals(pluginOf("diagrams")?.codePackage, PACKAGE_NAME);
  assertEquals(kindsOf("diagrams"), ["mermaid"]);
  const owned = BLOCK_KINDS.filter((kind) => pluginOfKind(kind) === "diagrams");
  assertEquals(owned, (DIAGRAMS_PAGE.blockKinds ?? []).map((part) => part.kind));
});

Deno.test("composing the page with the diagrams plugin leaves nothing out, and twice changes nothing", () => {
  assertEquals(composePage([DIAGRAMS_PAGE]), { handlers: [], repeated: [], kinds: [] });
  // Composing joined the diagram's definition into the page's model first (ADR-0368).
  assert(blockDefinition("mermaid") === MERMAID);
  assertEquals(composePage([DIAGRAMS_PAGE]), { handlers: [], repeated: ["diagrams"], kinds: [] });
});

Deno.test("board.mermaid.export reads the core's input and is the plugin's alone", () => {
  assertEquals([EXPORT_DIAGRAM.name, EXPORT_DIAGRAM.kind, EXPORT_DIAGRAM.effect], [
    "board.mermaid.export",
    "render",
    "read",
  ]);
  assert(EXPORT_DIAGRAM.input === EXPORT_DIAGRAM_INPUT, "the core reads the same input");
  assert(createRegistry([DIAGRAMS_COMMANDS]).fromTool("board_mermaid_export") === EXPORT_DIAGRAM);
  // Without the plugin no registry knows it.
  assertEquals(createRegistry().fromTool("board_mermaid_export"), undefined);
});

Deno.test("hostile: the export refuses another format, a path, more fields and prototype words", () => {
  const command = createRegistry([DIAGRAMS_COMMANDS]).fromTool("board_mermaid_export");
  const input = command?.input;
  assert(input !== undefined);
  const refused: unknown[] = [
    {},
    { block: "d1", format: "gif" },
    { block: "../d1", format: "mmd" },
    { block: "d1", format: "svg", extra: 1 },
    JSON.parse('{"block":"d1","format":"svg","__proto__":{"polluted":true}}'),
    ...PROTOTYPE_WORDS.map((word) => ({ block: "d1", format: word })),
  ];
  for (const value of refused) {
    assertThrows(() => input.read(value, "input"), InputError, undefined, JSON.stringify(value));
  }
});

Deno.test("board.mermaid.check reads the core's input and is the plugin's alone (#1905)", () => {
  assertEquals([CHECK_DIAGRAM.name, CHECK_DIAGRAM.kind, CHECK_DIAGRAM.effect], [
    "board.mermaid.check",
    "render",
    "read",
  ]);
  assert(CHECK_DIAGRAM.input === CHECK_DIAGRAM_INPUT, "the core reads the same input");
  assert(createRegistry([DIAGRAMS_COMMANDS]).fromTool("board_mermaid_check") === CHECK_DIAGRAM);
  assertEquals(createRegistry().fromTool("board_mermaid_check"), undefined);
});
