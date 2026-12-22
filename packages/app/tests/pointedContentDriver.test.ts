/**
 * @module
 * The board's pointed blocks driven from the camera (#1670): a table pointing at its dataset loads
 * its first window at the close level, asking for its columns; zoomed out it loads nothing unless
 * selected or edited; a block that comes to point at content is read on the next change; a block
 * with no pointer never loads. Hostile: a camera that is not a number, a viewport of nothing, a
 * table of more columns than a window may name, and prototype ids.
 */
import { assert, assertEquals } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas";
import { CONTENT_WINDOW_CAPS } from "@notorious/plugins";
import { NO_STYLE } from "@notorious/model/blocks";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ContentWindowRouter } from "../src/contentWindowRouter.ts";
import { fieldsOf, PointedContentDriver } from "../src/pointedContentDriver.ts";

const ASSET = "01JB8Q00000000000000000DOC";

/**
 * A table block at `x`, pointing at the dataset unless `pointed` is false.
 */
function table(id: string, x: number, pointed = true, columns = 2): SceneBlock {
  return {
    id,
    kind: "table",
    x,
    y: 0,
    w: 320,
    h: 240,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    // Only a pointed table carries the pointer; its columns are its view on the board.
    ...(pointed ? { content: { asset: ASSET } } : {}),
    table: {
      columns: Array.from({ length: columns }, (_value, at) => ({
        id: `c${at}`,
        name: `Column ${at}`,
        type: "text" as const,
        order: `a${at}`,
      })),
      rows: [],
    },
  };
}

/**
 * A driver over `blocks`, with the windows it opened.
 */
function driverOf(blocks: SceneBlock[]) {
  const opened: { block: string; request: unknown }[] = [];
  const router = new ContentWindowRouter({
    open: (block, request) => {
      opened.push({ block, request });
      return new Promise<number>(() => {});
    },
    close: () => Promise.resolve(),
  });
  const driver = new PointedContentDriver(router, () => blocks);
  return { driver, opened };
}

const VIEWPORT = { width: 1920, height: 1080 };

/**
 * A frame at `zoom`, looking at the board's origin.
 */
function at(zoom: number, selection: readonly string[] = [], editing: string | null = null) {
  return { camera: { x: 0, y: 0, zoom }, viewport: VIEWPORT, selection, editing };
}

Deno.test("pointed driver: at the close level a pointed table opens its window with its columns", () => {
  const { driver, opened } = driverOf([table("t1", 0), table("plain", 400, false)]);
  driver.frame(at(1));
  assertEquals(opened.map((each) => each.block), ["t1"]);
  assertEquals(opened[0]?.request, { fields: ["c0", "c1"], start: 0, count: 60 });
  driver.dispose();
});

Deno.test("pointed driver: zoomed out nothing loads, unless the table is selected or edited", () => {
  const { driver, opened } = driverOf([table("t1", 0), table("t2", 400), table("t3", 800)]);
  for (let frame = 0; frame < 10; frame++) driver.frame(at(0.1));
  assertEquals(opened.length, 0);
  driver.frame(at(0.1, ["t2"], "t3"));
  assertEquals(opened.map((each) => each.block).sort(), ["t2", "t3"]);
});

Deno.test("pointed driver: a block that comes to point at content is read on the next change", () => {
  const blocks = [table("t1", 0, false)];
  const { driver, opened } = driverOf(blocks);
  driver.frame(at(1));
  assertEquals(opened.length, 0);
  blocks[0] = table("t1", 0, true);
  driver.frame(at(1));
  assertEquals(opened.length, 0, "the list is read once a change");
  driver.blocksChanged();
  driver.frame(at(1));
  assertEquals(opened.map((each) => each.block), ["t1"]);
});

Deno.test("pointed driver: a camera or viewport that is no view loads nothing", () => {
  const { driver, opened } = driverOf([table("t1", 0)]);
  driver.frame({ ...at(1), camera: { x: Number.NaN, y: 0, zoom: 1 } });
  driver.frame({ ...at(1), viewport: { width: 0, height: 0 } });
  driver.frame(at(Number.POSITIVE_INFINITY));
  driver.frame(at(-1));
  assertEquals(opened.length, 0);
});

Deno.test("pointed driver: a window names no more fields than its cap, and none for no table", () => {
  assertEquals(fieldsOf(table("t1", 0, true, 500)).fields.length, CONTENT_WINDOW_CAPS.fields);
  assertEquals(fieldsOf(undefined).fields, []);
});

Deno.test("pointed driver: prototype ids are blocks like any other", () => {
  const blocks = PROTOTYPE_WORDS.slice(0, 4).map((word, index) => table(word, index * 400));
  const { driver, opened } = driverOf(blocks);
  driver.frame(at(1));
  assert(opened.length > 0);
  assert(opened.every((each) => PROTOTYPE_WORDS.includes(each.block)));
});

Deno.test("pointed driver: a window refused by the core shows the block as unreadable", async () => {
  const blocks = [table("t1", 0)];
  const router = new ContentWindowRouter({
    open: () => Promise.resolve(5),
    close: () => Promise.resolve(),
  });
  const driver = new PointedContentDriver(router, () => blocks);
  driver.frame(at(1));
  for (let turn = 0; turn < 6; turn++) await Promise.resolve();
  router.receive({ subscription: 5, message: { kind: "refused", reason: "unreadable" } });
  for (let turn = 0; turn < 6; turn++) await Promise.resolve();
  assertEquals(driver.content.state("t1").kind, "failed");
  driver.dispose();
});

Deno.test("pointed driver: a pointed table that holds no columns asks for every field of its dataset", () => {
  const { driver, opened } = driverOf([table("t1", 0, true, 0)]);
  driver.frame(at(1));
  assertEquals(opened[0]?.request, { fields: [], everyField: true, start: 0, count: 60 });
  driver.dispose();
  // A block that is no table asks for no field at all.
  assertEquals(fieldsOf({ ...table("n1", 0), table: undefined }), { fields: [] });
});

Deno.test("pointed driver: a table's stored sort and filters go in its window request", () => {
  // A pointed table holds no columns of its own: its view names them by id.
  const sorted: SceneBlock = {
    ...table("t1", 0),
    table: {
      columns: [],
      rows: [],
      view: {
        sort: { column: "c1", direction: "descending" },
        filters: [{ column: "c0", test: "is", value: "Acme" }],
      },
    },
  };
  assertEquals(fieldsOf(sorted), {
    fields: [],
    everyField: true,
    sort: [{ field: "c1", descending: true }],
    filter: [{ field: "c0", operator: "equals", value: "Acme" }],
  });
  const { driver, opened } = driverOf([sorted]);
  driver.frame(at(1));
  assertEquals(Reflect.get(Object(opened[0]?.request), "sort"), [{
    field: "c1",
    descending: true,
  }]);
  driver.dispose();
});

Deno.test("pointed driver: a changed view asks the held rows for the new view, once", async () => {
  const blocks = [table("t1", 0)];
  // The rows the block holds are watched for the asks they get to change their view.
  const reshaped: unknown[] = [];
  const router = new ContentWindowRouter({
    open: () => Promise.resolve(5),
    close: () => Promise.resolve(),
  });
  const driver = new PointedContentDriver(router, () => blocks);
  driver.frame(at(1));
  for (let turn = 0; turn < 6; turn++) await Promise.resolve();
  router.receive({
    subscription: 5,
    message: {
      kind: "window",
      window: { sequence: 1, start: 0, total: 3, fields: ["c0", "c1"], rows: [] },
    },
  });
  for (let turn = 0; turn < 6; turn++) await Promise.resolve();
  const state = driver.content.state("t1");
  assertEquals(state.kind, "loaded");
  if (state.kind === "loaded") {
    const held = state.value;
    const original = held.reshape.bind(held);
    held.reshape = (view) => {
      reshaped.push(view);
      original(view);
    };
  }
  // The same view again changes nothing.
  driver.blocksChanged();
  driver.frame(at(1));
  assertEquals(reshaped.length, 0);
  blocks[0] = {
    ...table("t1", 0),
    table: {
      columns: [{ id: "c0", name: "A", type: "text", order: "a0" }],
      rows: [],
      view: { sort: { column: "c0", direction: "ascending" } },
    },
  };
  driver.blocksChanged();
  driver.frame(at(1));
  driver.frame(at(1));
  assertEquals(reshaped.length, 1);
  driver.dispose();
});
