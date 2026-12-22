/**
 * @module
 * A table's covers on the page (#1411, ADR-0331): the board's pictures carry one object for a
 * table's covers while none of them changes, read only for the cards layout. Attaching, saving,
 * reading and dropping a row's files are the tables plugin's
 * (`packages/plugin-tables/tests/rowFiles.test.ts`, ADR-0400).
 */
import "./tableStandIn.ts";
import { assert, assertEquals } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE, type RowFile, type TableData } from "@notorious/model/blocks";
import { PictureDirectory } from "../src/boardPictures.ts";

const PICTURE = `${"a".repeat(64)}.png`;

/**
 * A one by one PNG's bytes.
 */
const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (character) => character.charCodeAt(0),
);

/**
 * The kit table: an item column, rows r1 and r2, r1 holding `files`.
 */
function kit(files: RowFile[] = [], fields: Partial<TableData> = {}): TableData {
  return {
    columns: [{ id: "item", name: "Item", type: "text", order: "V1" }],
    rows: [
      { id: "r1", order: "V1", cells: { item: "Tent" }, ...(files.length > 0 ? { files } : {}) },
      { id: "r2", order: "V2", cells: { item: "Stove" } },
    ],
    ...fields,
  };
}

/**
 * A table block holding `table`.
 */
function block(table: TableData): SceneBlock {
  return {
    id: "kit",
    kind: "table",
    x: 100,
    y: 200,
    w: 480,
    h: 260,
    title: "Kit",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    table,
  };
}

Deno.test("covers: a table carries one object for its covers while none of them changes", async () => {
  const told: string[] = [];
  const pictures = new PictureDirectory({
    load: () => Promise.resolve(PNG),
    decode: async (_bytes, image) => ({
      bitmap: await createImageBitmap(new ImageData(2, 2)),
      url: `blob:${image.asset}`,
      color: 0x112233,
    }),
    release: () => {},
    changed: (asset) => void told.push(asset),
  });
  const files = [{
    asset: PICTURE,
    name: "site.png",
    bytes: 1,
    width: 4,
    height: 3,
    cover: true as const,
  }];
  const cards = block(kit(files, { view: { layout: "cards" } }));
  const [first] = pictures.decorate([cards]);
  assertEquals(first?.covers?.get(PICTURE)?.state, "loading");
  const [again] = pictures.decorate([cards]);
  assert(again?.covers === first?.covers, "the same object while nothing changed");
  for (let turn = 0; turn < 10; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(told, [PICTURE]);
  const [loaded] = pictures.repicturedFor([PICTURE], () => first);
  assertEquals(loaded?.covers?.get(PICTURE)?.state, "ready");
  // A grid shows no covers, so none are read for it.
  const [grid] = pictures.decorate([block(kit(files))]);
  assertEquals(grid?.covers, undefined);
  pictures.close();
});
