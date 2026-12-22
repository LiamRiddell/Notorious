/**
 * @module
 * The board's pointed blocks and their content, driven from the camera (#1670, ADR-0434 §13). The
 * board controller tells the driver when the blocks changed and when the camera moved; each camera
 * move is one frame of `PointedContent` over the blocks that point at a content document, with
 * the view in board units, the zoom, the selection and the block being edited. Each load opens
 * the block's window through the board's `ContentWindowRouter`, asking for every field of a
 * pointed table (its dataset owns the columns, ADR-0477) or the columns its block holds. The
 * cards read each block's state through `PointedContentContext`, so a pointed block draws its
 * skeleton until its rows arrive.
 *
 * ```mermaid
 * flowchart LR
 *   CAMERA["camera moved"] --> FRAME["PointedContent.frame"]
 *   PATCH["blocks changed"] --> LIST["pointed blocks, read again on the next frame"]
 *   LIST --> FRAME
 *   FRAME --> LOAD["windowedRowsLoad"] --> ROUTER["ContentWindowRouter.openFor"]
 *   FRAME --> CARDS["cards: skeleton, then rows"]
 * ```
 */
import { type Camera, type PointedBlock, PointedContent, type SceneBlock } from "@notorious/canvas";
import { CONTENT_WINDOW_CAPS } from "@notorious/plugins";
import {
  type FirstWindowView,
  releaseWindowedRows,
  type WindowedRows,
  windowedRowsLoad,
} from "./blocks/shared/windowedRows.ts";
import type { ContentWindowRouter } from "./contentWindowRouter.ts";
import { viewRequestOf } from "./pointedViewRequest.ts";
import { visibleRect } from "./startView.ts";

/**
 * What the driver reads of the board each frame.
 */
export interface PointedFrame {
  readonly camera: Camera;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly selection: readonly string[];
  readonly editing: string | null;
}

/**
 * The fields block `block`'s first window asks for. A table that holds columns on the board asks
 * for them by id, within the cap. A table that holds none, as a pointed table does (the dataset
 * owns its columns, ADR-0477), asks for every field the dataset has, and the window names them and
 * carries the columns. A block that is no table asks for none, which still says how many rows it
 * holds.
 */
export function fieldsOf(block: SceneBlock | undefined): FirstWindowView {
  const table = block?.table;
  if (table === undefined) return { fields: [] };
  // The view's sort and filters are the board's; the dataset's actor does them (ADR-0477).
  const view = viewRequestOf(table.view);
  if (table.columns.length === 0) return { fields: [], everyField: true, ...view };
  const fields = table.columns.slice(0, CONTENT_WINDOW_CAPS.fields).map((column) => column.id);
  return { fields, ...view };
}

/**
 * Drives one board's pointed content from its camera and its blocks.
 */
export class PointedContentDriver {
  readonly content: PointedContent<WindowedRows>;
  readonly #blocks: () => readonly SceneBlock[];
  #pointed: ReadonlyMap<string, SceneBlock> | null = null;
  #frame = 0;
  /**
   * The view each block's rows were asked for, to tell a change of it.
   */
  readonly #views = new Map<string, string>();
  #changed = false;

  constructor(router: ContentWindowRouter, blocks: () => readonly SceneBlock[]) {
    this.#blocks = blocks;
    this.content = new PointedContent<WindowedRows>({
      load: windowedRowsLoad({
        openFor: (id) => (this.#pointedNow().has(id) ? router.openFor(id) : null),
        viewOf: (id) => {
          const view = fieldsOf(this.#pointedNow().get(id));
          this.#views.set(id, JSON.stringify(view));
          return view;
        },
      }),
      release: releaseWindowedRows,
    });
  }

  /**
   * Block `id`'s rows once its first window has arrived, or undefined.
   */
  rowsOf(id: string): WindowedRows | undefined {
    const state = this.content.state(id);
    return state.kind === "loaded" ? state.value : undefined;
  }

  /**
   * The blocks changed: the pointed ones are read again on the next frame.
   */
  blocksChanged(): void {
    this.#pointed = null;
    this.#changed = true;
  }

  /**
   * Blocks whose rows are held and whose view's sort or filters changed ask for their rows again
   * in the new view, the old rows drawn until they arrive.
   */
  #reshape(): void {
    this.#changed = false;
    for (const [id, block] of this.#pointedNow()) {
      const rows = this.rowsOf(id);
      const view = fieldsOf(block);
      const key = JSON.stringify(view);
      if (rows === undefined || key === this.#views.get(id)) continue;
      this.#views.set(id, key);
      rows.reshape(view);
    }
  }

  /**
   * One frame: the view, the zoom, the selection and the block being edited.
   */
  frame(at: PointedFrame): void {
    const view = visibleRect(at.camera, at.viewport);
    if (view === null) return;
    if (this.#changed) this.#reshape();
    const selected = new Set(at.selection);
    const blocks: PointedBlock[] = [];
    for (const block of this.#pointedNow().values()) {
      blocks.push({
        id: block.id,
        x: block.x,
        y: block.y,
        w: block.w,
        h: block.h,
        selected: selected.has(block.id),
        editing: at.editing === block.id,
        // Nothing pins a block yet; an editor pinning one comes with the table's own view.
        pinned: false,
      });
    }
    this.#frame += 1;
    this.content.frame(view, at.camera.zoom, this.#frame, blocks);
  }

  /**
   * Lets go of every load and every block's rows, as the board screen goes.
   */
  dispose(): void {
    this.content.dispose();
  }

  /**
   * The blocks that point at a content document, by id, read once a change.
   */
  #pointedNow(): ReadonlyMap<string, SceneBlock> {
    if (this.#pointed !== null) return this.#pointed;
    const pointed = new Map<string, SceneBlock>();
    for (const block of this.#blocks()) {
      if (block.content !== undefined) pointed.set(block.id, block);
    }
    this.#pointed = pointed;
    return pointed;
  }
}
