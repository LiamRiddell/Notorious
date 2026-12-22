/**
 * @module
 * The Mermaid diagram's view (#1263, ADR-0334): a card showing the drawing the diagram interface
 * makes of its source, fitted inside it; until then the type of diagram, and for a source Mermaid
 * cannot draw, Mermaid's words with the line and column, or its last good drawing with a note
 * under it. An agent writes one with `board.block.add` (kind `mermaid`, its source as its text)
 * and changes it with the text commands. A person adds one from the rail's Mermaid diagram slot
 * (Shift+M, #1412), placed by a click with a starter flowchart and opened on its source; a double
 * click, Enter or the Edit row opens the source where the diagram sits, beside the drawing as it
 * is typed (diagramEditor.tsx). Its right-click rows are Edit and its exports: Export as SVG,
 * Export as PNG and Export Mermaid source, each opening the export dialog on the diagrams selected
 * (`app.export.open`), and Copy source above them. Its toolbar is Edit source, Export, Fold, its
 * alignment, Group, and Lock, or Unlock alone on a diagram locked in place (diagram.md section
 * 6). The diagrams plugin hands it to the page with the diagram's drawing
 * (`diagramsPage.ts`, ADR-0391).
 */
import {
  type AddTool,
  ALIGN_SECTION,
  type BlockKindView,
  COLLAPSE_SECTION,
  editRow,
  GROUP_SECTION,
  lazyEditing,
  LOCK_SECTION,
  type MenuRow,
  plainInstance,
  type SceneBlock,
  UNLOCK_SECTION,
} from "@notorious/app/plugin";
import { EDIT_SOURCE_SECTION, EXPORT_SECTION, SOURCE_AT_END } from "./diagramBar.ts";
import { translate, worded } from "./diagramsWords.ts";
import { diagramTypeName } from "./diagramTypes.ts";
import { MermaidCard } from "./diagramCard.tsx";
import { MERMAID } from "./diagramDefinition.ts";
import { STARTER_CHOICES, starterSource } from "./diagramStarters.ts";
import { mermaidNodeCount, mermaidTitle } from "@notorious/model/blocks";
import { sourceSizeOnBoard } from "./editorLayout.ts";

/**
 * The diagram's editor, loaded on the first edit or when the board is idle (ADR-0122), its
 * read-only card shown until then.
 */
const EDITOR = lazyEditing(
  "mermaid",
  () => import("./diagramEditor.tsx").then((module) => module.MermaidEditor),
  MermaidCard,
);

/**
 * The diagram's slot on the rail: after the table's (11), after the reference whiteboard's core
 * tools (fiveStars 02).
 */
export const MERMAID_RAIL_PLACE = 12;

/**
 * The diagram's toolbar (#1905): Edit source and Export, then Fold, its alignment, Group, and Lock,
 * or Unlock alone on a diagram locked in place (#136). Its Diagram look joins with the field
 * (#1906).
 */
const MERMAID_TOOLBAR = Object.freeze([
  EDIT_SOURCE_SECTION,
  EXPORT_SECTION,
  COLLAPSE_SECTION,
  ALIGN_SECTION,
  GROUP_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);

/**
 * The diagram's right-click rows after Edit: Copy source, then its three exports, each the export
 * dialog on the selection in that format, so nothing is saved until the person chooses where.
 */
export const MERMAID_ROWS: readonly MenuRow[] = Object.freeze([
  worded<MenuRow>("mermaid.copySource", {
    id: "mermaid.copy.source",
    icon: "copy",
    does: { command: "app.mermaid.copy_source", input: {} },
  }),
  worded<MenuRow>("mermaid.exportSvg", {
    id: "mermaid.export.svg",
    icon: "download",
    does: { command: "app.export.open", input: { format: "svg" } },
  }),
  worded<MenuRow>("mermaid.exportPng", {
    id: "mermaid.export.png",
    icon: "download",
    does: { command: "app.export.open", input: { format: "png" } },
  }),
  worded<MenuRow>("mermaid.exportSource", {
    id: "mermaid.export.mmd",
    icon: "download",
    does: { command: "app.export.open", input: { format: "mmd" } },
  }),
]);

/**
 * What a screen reader hears after a diagram's name: its type when the name is a title, then the
 * count of a flowchart's nodes when the source gives one cheaply; nothing when neither adds to
 * the name.
 */
function summaryOf(block: SceneBlock): string {
  const count = mermaidNodeCount(block.text);
  const nodes = count === undefined ? "" : translate("mermaid.nodes", { count });
  if (mermaidTitle(block.text) === undefined) return nodes;
  const type = diagramTypeName(block.text);
  return nodes === "" ? type : translate("mermaid.summary", { type, nodes });
}

/**
 * The Mermaid diagram's view.
 */
export const MERMAID_VIEW: BlockKindView<"mermaid"> = Object.freeze({
  kind: "mermaid",
  definition: MERMAID,
  tool: worded<AddTool>("mermaid.name", {
    get description() {
      return translate("mermaid.toolDescription");
    },
    group: "diagramming",
    key: "Shift+M",
    railPlace: MERMAID_RAIL_PLACE,
    icon: "workflow",
    // The flyout lists the starters; the last one used is kept and placed again (#1905).
    variants: STARTER_CHOICES,
    addText: starterSource,
  }),
  card: Object.freeze({ Body: MermaidCard, offsetTop: 0, measuresHeight: false }),
  // A screen reader hears the title its source gives, else its type, then the type after a title
  // and the nodes of a flowchart: "Mermaid diagram, Checkout flow, Flowchart, 6 nodes" (#1904).
  accessibleName: (block: SceneBlock) => mermaidTitle(block.text) ?? diagramTypeName(block.text),
  accessibleSummary: summaryOf,
  // Its source is edited beside its drawing; typing a key with it selected does not replace the
  // source, as a note's text is not replaced, since one stray key would lose a whole diagram.
  editing: Object.freeze({
    Editor: EDITOR.Editor,
    preload: EDITOR.preload,
    fields: Object.freeze(["text"] as const),
    onEnter: SOURCE_AT_END,
    onPointer: () => SOURCE_AT_END,
    // The source's size on the board: smaller in a diagram whose editor is drawn scaled down into
    // its bounds (#1540), so the view zooms in further to read it.
    textSize: sourceSizeOnBoard,
  }),
  opens: null,
  makes: Object.freeze([]),
  toolbar: MERMAID_TOOLBAR,
  mount: () => plainInstance([editRow({ edit: SOURCE_AT_END }), ...MERMAID_ROWS], MERMAID_TOOLBAR),
});
