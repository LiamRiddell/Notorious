/**
 * @module
 * A block kind a plugin owns, as its package hands it to the page (ADR-0364 addendum): the kind's
 * drawing for the canvas and its view for the app, joined to the canvas's table of drawings and
 * the app's table of views once, when the page is composed. Every later block plugin (shapes,
 * stickies, frames, tables, diagrams, images, drawings) hands its kind in the same way.
 *
 * The kind's format stays the core's, because every process reads it whatever the switch: its
 * wire shape is the protocol's (`BLOCK_KINDS`, its style fields), and its model is the model's
 * definition (`blockDefinition`), which holds its schema, its sizes and rules, and its Markdown,
 * CSV and JSON Canvas writers, and which the board workers, the vault, search and the export
 * worker read. A view names that same definition, and composing refuses one that does not. The
 * image export paints the canvas's drawing, and the kind's own migration steps are its plugin's
 * (ADR-0358), run by the board workers.
 *
 * ```mermaid
 * flowchart LR
 *   PART["BlockKindPart"] -->|"drawing"| CANVAS["Canvas: joinBlockDrawings"]
 *   PART -->|"view"| VIEWS["App: joinBlockViews"]
 *   VIEWS --> READERS["Cards, editor, rail, keys, toolbar, menus"]
 *   CANVAS --> SCENE["Scene: draw, hit test, input, minimap, image"]
 *   MODEL["Model: definition, exports"] -.->|"named by the view"| PART
 * ```
 *
 * While the kind's plugin is off, or when the page was composed without it, the app's lookup
 * answers the kind's read-only placeholder (#1561), made from the model's definition.
 */
import type { BlockKind } from "@notorious/model/blocks";
import type { BlockDrawing } from "@notorious/canvas";
import type { BlockKindView } from "../blocks/shared/contract.ts";

/**
 * One block kind a plugin owns: its drawing on the canvas and its view in the app, both of the
 * same kind, the view holding the model's definition of it.
 */
export interface BlockKindPart<K extends BlockKind = BlockKind> {
  /**
   * The kind, by the protocol's name. Its plugin's manifest must own it (`KIND_OWNERS`).
   */
  readonly kind: K;
  /**
   * How the canvas draws the kind and what a press on it hits: its shape and text at each level
   * of detail, its minimap look, its hit test, its grip, whether a click edits it and its size to
   * scale back to. The image export paints the same drawing.
   */
  readonly drawing: BlockDrawing;
  /**
   * The kind's view: its card, its editor, its add tool and the tool's choices, its toolbar
   * sections, the rows it adds to the menus, Select similar's words and its instance.
   */
  readonly view: BlockKindView<K>;
}
