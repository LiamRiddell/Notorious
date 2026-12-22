/**
 * @module
 * A table that points at its dataset document (#1670, ADR-0434 §13), run in both themes like every
 * story: with no board to read from its card draws its rows' skeleton under its title in the
 * stored box, never a spinner, and a tall table draws as many skeleton rows as fit. Story files
 * import the harness and the part they show.
 */
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  type CellSource,
  type HeldCell,
  PointedContent,
  PointedContentContext,
  TableCellsContext,
  type WindowedRows,
  windowedRowsLoad,
} from "@notorious/app/plugin";
import type { ContentWindowOpen } from "@notorious/plugins";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import { TableView } from "../src/tableCard.tsx";

/**
 * What a story is given: the table's size.
 */
interface PointedArgs {
  readonly w: number;
  readonly h: number;
  /**
   * What the story shows: the skeleton, the loaded rows, or the rows with a cell held.
   */
  readonly mode?: "waiting" | "rows" | "held" | "scrolled";
}

/**
 * The pointed table a story draws, with two columns in its view on the board, or with none (`bare`)
 * as a table does that the dataset owns the columns of.
 */
function blockOf(args: PointedArgs, bare = false): SceneBlock {
  return {
    id: "t1",
    kind: "table",
    x: 0,
    y: 0,
    w: args.w,
    h: args.h,
    title: "Trip costs",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    content: { asset: "01JB8Q00000000000000000DOC" },
    // A table the dataset owns the columns of holds none (ADR-0477).
    ...(bare ? {} : {
      table: {
        columns: [
          { id: "c0", name: "Name", type: "text", order: "a0" },
          { id: "c1", name: "Cost", type: "number", order: "a1" },
        ],
        rows: [],
      },
    }),
  };
}

const meta: StoryMeta<PointedArgs> = {
  title: "Blocks/PointedTable",
  render: (args) => {
    if (args.mode === undefined || args.mode === "waiting") {
      return (
        <div className="nui-canvas relative p-6">
          <TableView block={blockOf(args)} />
        </div>
      );
    }
    const { content, cells } = args.mode === "scrolled"
      ? scrolling()
      : loaded(args.mode === "held");
    return (
      <div className="nui-canvas relative p-6">
        <PointedContentContext.Provider value={content}>
          <TableCellsContext.Provider value={cells}>
            <TableView block={blockOf(args, true)} />
          </TableCellsContext.Provider>
        </PointedContentContext.Provider>
      </div>
    );
  },
  args: { w: 480, h: 260 },
};

export default meta;

/**
 * How many skeleton rows the card draws.
 */
function skeletonBars(context: PlayContext<PointedArgs>): number {
  const skeleton = context.canvasElement.querySelector("[data-skeleton='rows']");
  return skeleton?.children.length ?? 0;
}

/**
 * Before its rows arrive, the skeleton of its rows under its title.
 */
export const Waiting: Story<PointedArgs> = {
  name: "A pointed table waits as its rows' skeleton",
  play: (context) => {
    const card = context.canvasElement.querySelector<HTMLElement>("[data-table-card]");
    expectTrue(card?.textContent?.includes("Trip costs") === true, "its title is drawn");
    expectTrue(skeletonBars(context) > 0, "its rows are a skeleton");
    expectTrue(context.canvasElement.querySelector("[role='progressbar']") === null, "no spinner");
    return Promise.resolve();
  },
};

/**
 * A tall table draws more skeleton rows, in the same box.
 */
export const Tall: Story<PointedArgs> = {
  name: "A tall pointed table draws more skeleton rows",
  args: { w: 480, h: 720 },
  play: (context) => {
    expectTrue(skeletonBars(context) >= 10, "as many rows as fit");
    return Promise.resolve();
  },
};

/**
 * The rows a story's window delivers: a name and a cost for each.
 */
const WINDOW_ROWS: WindowedRows = {
  state: {
    status: "ready",
    window: {
      sequence: 1,
      start: 0,
      total: 3,
      fields: ["c0", "c1"],
      columns: [
        { id: "c0", name: "Name", type: "text", width: null },
        { id: "c1", name: "Cost", type: "number", width: null },
      ],
      rows: [
        { id: "r0", values: ["Flights", 420] },
        { id: "r1", values: ["Hotel", 310] },
        { id: "r2", values: ["Trains", 95] },
      ],
    },
  },
  first: 0,
  total: 3,
  visible: 60,
  show: () => {},
  scrollTo: () => {},
  reshape: () => {},
  onChange: () => () => {},
  close: () => {},
};

/**
 * The board's pointed content with the story's window loaded for block `t1`, and the cell held in
 * it: the cell of the second row's first column, as a press would select it.
 */
function loaded(held: boolean) {
  const content = new PointedContent<WindowedRows>({ load: () => Promise.resolve(WINDOW_ROWS) });
  const place = { id: "t1", x: 0, y: 0, w: 480, h: 260, selected: true, editing: false };
  content.frame({ x: 0, y: 0, w: 2_000, h: 2_000 }, 1, 1, [{ ...place, pinned: false }]);
  const cell: HeldCell | null = held
    ? { table: "t1", cell: { row: "r1", column: "c0" }, editing: null }
    : null;
  const cells: CellSource = {
    subscribe: () => () => {},
    current: () => cell,
    drawsFar: () => false,
    attach: () => {},
    typed: () => true,
    shown: () => null,
    composing: () => {},
    choose: () => {},
    fieldKey: () => null,
  };
  return { content, cells };
}

/**
 * Waits until the story's table draws a row's text, within two seconds.
 */
async function rowsDrawn(context: PlayContext<PointedArgs>): Promise<void> {
  for (let tries = 0; tries < 100; tries++) {
    if (context.canvasElement.textContent?.includes("Flights") === true) return;
    await new Promise((done) => setTimeout(done, 20));
  }
}

/**
 * Once its first window arrives, its rows under the dataset's own column names.
 */
export const Rows: Story<PointedArgs> = {
  name: "A pointed table draws its window's rows under the dataset's columns",
  args: { mode: "rows" },
  play: async (context) => {
    await rowsDrawn(context);
    const text = context.canvasElement.textContent ?? "";
    expectTrue(text.includes("Flights") && text.includes("Hotel"), "its rows are drawn");
    expectTrue(text.includes("Cost"), "its headers come from the dataset");
    // The skeleton leaves after the cross fade (`duration-swap`), not in the frame the rows arrive.
    for (let tries = 0; tries < 50 && skeletonBars(context) > 0; tries++) {
      await new Promise((done) => setTimeout(done, 20));
    }
    expectTrue(skeletonBars(context) === 0, "the skeleton is gone");
  },
};

/**
 * A cell of a pointed table held: outlined where it sits, over the rows.
 */
export const HeldCellOutline: Story<PointedArgs> = {
  name: "A held cell of a pointed table is outlined where it sits",
  args: { mode: "held" },
  play: async (context) => {
    await rowsDrawn(context);
    const held = context.canvasElement.querySelector("[data-table-cell-row='r1']");
    expectTrue(held !== null, "the cell of the second row is held");
  },
};

/**
 * How many rows the story's dataset has: the dataset's cap.
 */
const SCROLLED_TOTAL = 50_000;

/**
 * What the scrolled story's fake worker saw, and the rows the card holds once they have loaded.
 */
const scrolled: { rows: WindowedRows | null; open: number; most: number; asked: number } = {
  rows: null,
  open: 0,
  most: 0,
  asked: 0,
};

/**
 * A transport that answers any window of a 50,000-row dataset after a short wait, as the core
 * does, and counts the windows open at once.
 */
function datasetWindows(): ContentWindowOpen {
  return (request, listener) => {
    let live = true;
    scrolled.asked += 1;
    scrolled.open += 1;
    scrolled.most = Math.max(scrolled.most, scrolled.open);
    const timer = setTimeout(() => {
      if (!live) return;
      const count = Math.max(0, Math.min(request.count, SCROLLED_TOTAL - request.start));
      listener({
        kind: "window",
        window: {
          sequence: 1,
          start: request.start,
          total: SCROLLED_TOTAL,
          fields: request.fields,
          columns: [
            { id: "c0", name: "Name", type: "text", width: null },
            { id: "c1", name: "Cost", type: "number", width: null },
          ],
          rows: Array.from({ length: count }, (_unused, at) => ({
            id: `r${request.start + at}`,
            values: [`Row ${request.start + at}`, (request.start + at) * 3],
          })),
        },
      });
    }, 15);
    return () => {
      if (!live) return;
      live = false;
      scrolled.open -= 1;
      clearTimeout(timer);
    };
  };
}

/**
 * The board's pointed content over the 50,000-row transport, through the load a pointed table
 * makes, so the card scrolls as it does on a board.
 */
function scrolling() {
  scrolled.open = 0;
  scrolled.most = 0;
  scrolled.asked = 0;
  const load = windowedRowsLoad({
    openFor: () => datasetWindows(),
    viewOf: () => ({ fields: ["c0", "c1"] }),
  });
  const content = new PointedContent<WindowedRows>({
    load: async (request) => {
      const rows = await load(request);
      scrolled.rows = rows;
      return rows;
    },
  });
  const place = { id: "t1", x: 0, y: 0, w: 480, h: 260, selected: true, editing: false };
  content.frame({ x: 0, y: 0, w: 2_000, h: 2_000 }, 1, 1, [{ ...place, pinned: false }]);
  const cells: CellSource = {
    subscribe: () => () => {},
    current: () => null,
    drawsFar: () => false,
    attach: () => {},
    typed: () => true,
    shown: () => null,
    composing: () => {},
    choose: () => {},
    fieldKey: () => null,
  };
  return { content, cells };
}

/**
 * Waits until the card draws `text`, within three seconds.
 */
async function drawn(context: PlayContext<PointedArgs>, text: string): Promise<boolean> {
  for (let tries = 0; tries < 150; tries++) {
    if (context.canvasElement.textContent?.includes(text) === true) return true;
    await new Promise((done) => setTimeout(done, 20));
  }
  return false;
}

/**
 * A pointed table over a 50,000-row dataset scrolled to its middle and its end: the rows of the
 * span come in windows, the box never changes, and the page holds only the windows in view and
 * the one ahead.
 */
export const Scrolled: Story<PointedArgs> = {
  name: "A pointed table scrolls through 50,000 rows by windows",
  args: { mode: "scrolled" },
  play: async (context) => {
    expectTrue(await drawn(context, "Row 0"), "its first rows are drawn");
    const frame = () => context.canvasElement.querySelector("[data-table-frame]");
    const height = frame()?.getBoundingClientRect().height;
    const rows = scrolled.rows;
    expectTrue(rows !== null && rows.total === 50_000, "the card knows the dataset's rows");
    if (rows === null) return;
    rows.scrollTo(25_000);
    expectTrue(await drawn(context, "Row 25000"), "the middle of the dataset is drawn");
    rows.scrollTo(50_000);
    expectTrue(await drawn(context, "Row 49999"), "the end is drawn");
    expectTrue(frame()?.getBoundingClientRect().height === height, "the box never changed");
    expectTrue(scrolled.most <= 4, `the page held ${scrolled.most} windows at most`);
    expectTrue(context.canvasElement.querySelector("[role='progressbar']") === null, "no spinner");
  },
};
