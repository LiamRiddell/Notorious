/**
 * @module
 * Tables that point at a dataset, over the story harness's fake board (#1668, #1670, goal 6 of
 * 0.21.0): the page's own holder of pointed content (`PointedContent`), rows (`windowedRowsLoad`,
 * the scroller) and cell editor (`TableCells`) run unchanged over a transport that answers from an
 * in-memory dataset, as the core's content worker would. A `board.table.cells.set` of a pointed
 * table is applied to the dataset and told to every open window as a patch, so a keystroke goes
 * the page's whole way: the editor, the sender, the run, the patch, the redraw of the rows. What
 * the core and the worker cost is `deno task benchmark:dataset-keystroke`'s share; this is the
 * page's share, read by the performance probe against `canvas.keystroke`.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Cells as TableCells
 *   participant Harness as PointedDatasets
 *   participant Rows as WindowedRows
 *   Cells->>Harness: run board.table.cells.set
 *   Harness->>Harness: the dataset's cell
 *   Harness-->>Rows: patch (the window's row)
 *   Rows-->>Cells: the rows drawn again
 * ```
 */
import { PointedContent } from "@notorious/canvas";
import type { Camera, PointedBlock, SceneBlock } from "@notorious/canvas";
import type {
  ContentQueryColumn,
  ContentWindowMessage,
  ContentWindowOpen,
  ContentWindowRequest,
  PlanDocument,
  PlanEntry,
} from "@notorious/plugins";
import { DATASET } from "@notorious/plugin-tables/model";
import {
  type WindowedRows,
  windowedRowsLoad,
} from "../../packages/app/src/blocks/shared/windowedRows.ts";
import { releaseWindowedRows } from "../../packages/app/src/blocks/shared/windowedRows.ts";
import { fieldsOf } from "../../packages/app/src/pointedContentDriver.ts";
import { visibleRect } from "../../packages/app/src/startView.ts";

/**
 * The command a keystroke into a cell sends.
 */
const CELLS_SET = "board.table.cells.set";

/**
 * The document the blocks of a pointed table point at: any asset text of the pointer's form will
 * do, since the harness keeps each dataset under its block.
 */
export const HARNESS_ASSET = "D00000000000000000000000PT";

/**
 * One dataset: its columns' ids, its rows (each a list of text cells in the columns' order) and
 * the id of each row. A dataset the page made (`create`) also says what its columns are, as the
 * content worker's window does; one a probe registers leaves that to the window's defaults.
 */
interface Dataset {
  readonly columns: readonly string[];
  readonly rows: string[][];
  readonly rowIds: string[];
  readonly described?: readonly ContentQueryColumn[];
}

/**
 * One window a page holds open: what it asked for and where its messages go.
 */
interface OpenWindow {
  readonly request: ContentWindowRequest;
  readonly listener: (message: ContentWindowMessage) => void;
  readonly sequence: number;
}

/**
 * The first cells of a table's rows as the harness fills them: `Row n` and digits.
 */
export function datasetRows(rows: number, columns: number): string[][] {
  return Array.from(
    { length: rows },
    (_value, row) =>
      Array.from(
        { length: columns },
        (_cell, at) => at === 0 ? `Row ${row + 1}` : String((row + at) % 10),
      ),
  );
}

/**
 * The windows among `windows` that hold row `row`.
 */
function windowsHolding(
  windows: Iterable<OpenWindow> | undefined,
  row: number,
): OpenWindow[] {
  const holding = [...(windows ?? [])];
  return holding.filter(({ request }) =>
    row >= request.start && row < request.start + request.count
  );
}

/**
 * What the probe stamps of one key (stageProbe.ts).
 */
interface Stamps {
  run?: number;
  patch?: number;
  commit?: number;
}

/**
 * The stamps of the key being typed, when the probe asks for them (`--stages`): the entry of the
 * last key no run has reached yet, stamped with the moment the run reaches the dataset.
 */
function stageOfRun(): Stamps | undefined {
  const log: unknown = Reflect.get(globalThis, "notoriousProbeStages");
  if (!Array.isArray(log)) return undefined;
  const open: unknown = log.findLast((entry) =>
    typeof entry === "object" && entry !== null && !("run" in entry)
  );
  if (typeof open !== "object" || open === null) return undefined;
  const stamps: Stamps = open;
  stamps.run = performance.now();
  return stamps;
}

/**
 * Stamps the moment the patch was delivered, and the first task after it, by when the redraw the
 * patch set off is committed.
 */
function stampAfter(stamps: Stamps | undefined): void {
  if (stamps === undefined) return;
  stamps.patch = performance.now();
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    stamps.commit = performance.now();
    channel.port1.close();
  };
  channel.port2.postMessage(0);
}

/**
 * The patch that tells `window` row `row` now holds `cells`, of `total` rows.
 */
function patchOf(
  window: OpenWindow,
  row: { readonly at: number; readonly id: string },
  total: number,
  cells: readonly string[],
): ContentWindowMessage {
  const place = {
    index: row.at - window.request.start,
    row: { id: row.id, values: cells },
  };
  return { kind: "patch", sequence: window.sequence, total, rows: [place] };
}

/**
 * The entries of root `root` of a dataset's plain value, as a document pages them: a list's items
 * in order (each an object with its `key` and `value`), a map's keys sorted.
 */
function entriesOf(
  value: Readonly<Record<string, unknown>>,
  root: string,
): PlanEntry[] {
  const found = Object.hasOwn(value, root) ? value[root] : undefined;
  if (Array.isArray(found)) {
    return found.flatMap((item): PlanEntry[] => {
      const key: unknown = typeof item === "object" && item !== null
        ? Reflect.get(item, "key")
        : undefined;
      return typeof key === "string" ? [{ key, value: Reflect.get(item, "value") }] : [];
    });
  }
  if (typeof found !== "object" || found === null) return [];
  return Object.entries(found).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([key, entry]) => ({ key, value: entry }));
}

/**
 * A dataset's plain value read as a document the tables plugin's own readers take.
 */
function documentOf(value: Readonly<Record<string, unknown>>): PlanDocument {
  return {
    type: "dataset",
    version: 1,
    bothShapes: false,
    get: (root, key) => entriesOf(value, root).find((entry) => entry.key === key)?.value,
    page: (root, start, count) => entriesOf(value, root).slice(start, start + count),
    text: () => "",
    size: (root) => entriesOf(value, root).length,
  };
}

/**
 * The page's holder of pointed content over datasets kept in memory.
 */
export class PointedDatasets {
  readonly content: PointedContent<WindowedRows>;
  readonly #datasets = new Map<string, Dataset>();
  readonly #windows = new Map<string, Set<OpenWindow>>();
  readonly #blocks: () => readonly SceneBlock[];
  #frame = 0;

  constructor(blocks: () => readonly SceneBlock[]) {
    this.#blocks = blocks;
    this.content = new PointedContent<WindowedRows>({
      load: windowedRowsLoad({
        openFor: (id) => this.#datasets.has(id) ? this.#open(id) : null,
        viewOf: (id) => fieldsOf(this.#blocks().find((block) => block.id === id)),
      }),
      release: releaseWindowedRows,
    });
  }

  /**
   * Makes block `id` a table over a dataset of `rows` rows and `columns` columns.
   */
  register(id: string, rows: number, columns: number): void {
    this.#datasets.set(id, {
      columns: Array.from({ length: columns }, (_value, at) => `c${at}`),
      rows: datasetRows(rows, columns),
      rowIds: Array.from({ length: rows }, (_value, at) => `r${at}`),
    });
  }

  /**
   * Makes block `id` a table over the dataset the core made from `value`, the plain value
   * `board.table.add` gave it (`contentCreate`): read as the content worker reads a dataset
   * document, through the tables plugin's own query, so its columns, their choices and its rows
   * are what a window of the real document would answer.
   */
  create(id: string, value: Readonly<Record<string, unknown>>): void {
    const query = DATASET.query;
    if (query === undefined) return;
    const document = documentOf(value);
    const columns = query.fields(document);
    const rowIds = document.page(query.rows, 0, Number.MAX_SAFE_INTEGER).map((
      row,
    ) => row.key);
    this.#datasets.set(id, {
      columns,
      rowIds,
      rows: rowIds.map((row) =>
        columns.map((column) => {
          const cell = query.value(document, row, column);
          return cell === null ? "" : String(cell);
        })
      ),
      described: query.columns?.read(document) ?? [],
    });
  }

  /**
   * Whether block `id` is a table over a dataset here.
   */
  has(id: string): boolean {
    return this.#datasets.has(id);
  }

  /**
   * Block `id`'s rows once its first window has arrived, or undefined.
   */
  rowsOf(id: string): WindowedRows | undefined {
    const state = this.content.state(id);
    return state.kind === "loaded" ? state.value : undefined;
  }

  /**
   * One frame of the holder over the pointed blocks of the board, as the board controller's driver
   * makes it: the view, the zoom, the selection and the block being edited.
   */
  frame(
    camera: Camera,
    viewport: { width: number; height: number },
    selection: readonly string[],
  ): void {
    const view = visibleRect(camera, viewport);
    if (view === null) return;
    const selected = new Set(selection);
    const blocks: PointedBlock[] = this.#blocks().filter((block) => this.#datasets.has(block.id))
      .map((block) => ({
        id: block.id,
        x: block.x,
        y: block.y,
        w: block.w,
        h: block.h,
        selected: selected.has(block.id),
        editing: false,
        pinned: false,
      }));
    this.#frame += 1;
    this.content.frame(view, camera.zoom, this.#frame, blocks);
  }

  /**
   * Applies the run when it is a cell edit of a table over a dataset here, telling the change to
   * every window of the table; false when the run is not such an edit.
   */
  run(
    calls: readonly {
      command: string;
      input: Readonly<Record<string, unknown>>;
    }[],
  ): boolean {
    const call = calls[0];
    const id = call?.input["id"];
    const cells = call?.input["cells"];
    if (
      calls.length !== 1 || call?.command !== CELLS_SET ||
      typeof id !== "string"
    ) return false;
    const dataset = this.#datasets.get(id);
    if (dataset === undefined || !Array.isArray(cells)) return false;
    const stage = stageOfRun();
    for (const cell of cells) {
      const row = dataset.rowIds.indexOf(String(Reflect.get(cell, "row")));
      const column = dataset.columns.indexOf(
        String(Reflect.get(cell, "column")),
      );
      const found = dataset.rows[row];
      if (found !== undefined && column >= 0) {
        found[column] = String(Reflect.get(cell, "value"));
      }
      this.#tell(id, row);
    }
    stampAfter(stage);
    return true;
  }

  /**
   * A transport for block `id`'s windows, answering from its dataset the way the content worker
   * does: the window on the next turn, never in the call that asked.
   */
  #open(id: string): ContentWindowOpen {
    return (request, listener) => {
      const window: OpenWindow = { request, listener, sequence: 1 };
      const held = this.#windows.get(id) ?? new Set<OpenWindow>();
      held.add(window);
      this.#windows.set(id, held);
      queueMicrotask(() => listener(this.#window(id, window)));
      return () => void held.delete(window);
    };
  }

  /**
   * The window `window` asked for, from block `id`'s dataset: fields `c0`, `c1`, ..., the rows
   * from its start, and the columns as the dataset names them.
   */
  #window(id: string, window: OpenWindow): ContentWindowMessage {
    const dataset = this.#datasets.get(id);
    const { start, count } = window.request;
    const rows = dataset?.rows.slice(start, start + count) ?? [];
    return {
      kind: "window",
      window: {
        sequence: window.sequence,
        start,
        total: dataset?.rows.length ?? 0,
        fields: dataset?.columns ?? [],
        rows: rows.map((cells, at) => ({
          id: dataset?.rowIds[start + at] ?? `r${start + at}`,
          values: cells,
        })),
        columns: dataset?.described ??
          (dataset?.columns ?? []).map((column, at) => ({
            id: column,
            name: at === 0 ? "Item" : `Column ${at + 1}`,
            type: "text",
            width: null,
          })),
      },
    };
  }

  /**
   * Tells every window of block `id` that holds row `row` its new cells, as the worker's patch.
   */
  #tell(id: string, row: number): void {
    const dataset = this.#datasets.get(id);
    const cells = dataset?.rows[row];
    if (dataset === undefined || cells === undefined) return;
    const holding = windowsHolding(this.#windows.get(id), row);
    for (const window of holding) {
      window.listener(
        patchOf(
          window,
          { at: row, id: dataset.rowIds[row] ?? `r${row}` },
          dataset.rows.length,
          cells,
        ),
      );
    }
  }
}
