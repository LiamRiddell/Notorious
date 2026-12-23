// A sticky is the stickies plugin's kind, whose tone the summary reads, so its part joins first
// (ADR-0384).
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import type { Block } from "@notorious/model";
import {
  MAX_SUMMARY_LENGTH,
  MAX_TILES,
  readSummary,
  readSummaryFields,
  readSummaryMessage,
  readTiles,
  summarize,
  summaryKey,
  tilesOf,
} from "../src/boardSummary.ts";

const block = (id: string, kind: Block["kind"]): Block => ({
  id,
  kind,
  x: 0,
  y: 0,
  w: 1,
  h: 1,
  title: "",
  text: "",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: {},
});

Deno.test("board summary: counts blocks and notes, keeping the edit time", () => {
  assertEquals(
    summarize(
      [block("a", "note"), block("b", "sticky"), block("c", "note"), block("d", "frame")],
      "2026-10-06T12:00:00.000Z",
    ),
    {
      blocks: 4,
      notes: 2,
      editedAt: "2026-10-06T12:00:00.000Z",
      tiles: [
        { x: 0, y: 0, w: 100, h: 100, tone: "neutral" },
        { x: 0, y: 0, w: 100, h: 100, tone: "amber", color: "light_yellow" },
        { x: 0, y: 0, w: 100, h: 100, tone: "neutral" },
        { x: 0, y: 0, w: 100, h: 100, tone: "blue" },
      ],
    },
  );
  assertEquals(summarize([], null), { blocks: 0, notes: 0, editedAt: null, tiles: [] });
});

Deno.test("board summary: keys are setting keys for any document id", () => {
  assertEquals(
    summaryKey("01JB8Q00000000000000000BRD"),
    "boardSummary.b01jb8q00000000000000000brd",
  );
  assertEquals(summaryKey("a-b_c"), "boardSummary.babc");
  assertEquals(summaryKey("__proto__"), "boardSummary.bproto");
});

Deno.test("board summary: anything malformed in storage reads as no summary", () => {
  assertEquals(readSummary(JSON.stringify({ blocks: 3, notes: 1, editedAt: null })), {
    blocks: 3,
    notes: 1,
    editedAt: null,
    tiles: [],
  });
  assertEquals(
    readSummary(JSON.stringify({ blocks: 3, notes: 1, editedAt: "soon" }))?.editedAt,
    null,
  );
  // Each of these is something a damaged or hand-edited app state could hold.
  for (
    const bad of [
      undefined,
      42,
      "not json",
      "{}",
      JSON.stringify({ blocks: -1, notes: 0 }),
      JSON.stringify({ blocks: 1.5, notes: 0 }),
      JSON.stringify({ blocks: "3", notes: 0 }),
      "x".repeat(MAX_SUMMARY_LENGTH + 1),
      JSON.stringify({ __proto__: { blocks: 1, notes: 1 } }),
    ]
  ) {
    assertEquals(readSummary(bad), null, String(bad).slice(0, 40));
  }
});

const placed = (id: string, kind: Block["kind"], x: number, y: number, w: number, h: number) => ({
  ...block(id, kind),
  x,
  y,
  w,
  h,
});

Deno.test("board summary: tiles place the top-level blocks in percent of the area they cover", () => {
  const tiles = tilesOf([
    placed("a", "frame", 0, 0, 1_000, 500),
    placed("b", "sticky", 500, 250, 250, 250),
  ]);
  assertEquals(tiles, [
    { x: 0, y: 0, w: 100, h: 100, tone: "blue" },
    { x: 50, y: 50, w: 25, h: 50, tone: "amber", color: "light_yellow" },
  ]);
  // A block inside a frame is left to the frame's tile.
  const inside = { ...placed("c", "note", 10, 10, 50, 50), parent: "a" };
  assertEquals(summarize([placed("a", "frame", 0, 0, 100, 100), inside], null).tiles.length, 1);
});

/**
 * A style as it would arrive from a damaged board: its fill is whatever it is, a value the style
 * reader never lets through, so the summary's own check is what is under test.
 */
const styled = (fill: unknown): Block["style"] => JSON.parse(JSON.stringify({ fill }));

Deno.test("board summary: a sticky's tile carries its own color, so a card tells stickies apart (#4118)", () => {
  const sticky = (id: string, fill?: unknown): Block => ({
    ...placed(id, "sticky", 0, 0, 10, 10),
    style: styled(fill),
  });
  const colors = tilesOf([
    sticky("a", "light_blue"),
    sticky("b", "light_pink"),
    sticky("c", "light_green"),
    sticky("d", "yellow"),
    sticky("e", "#12ab9f"),
    sticky("f"),
  ]).map((tile) => tile.color);
  assertEquals(colors, [
    "light_blue",
    "light_pink",
    "light_green",
    "yellow",
    "#12ab9f",
    "light_yellow",
  ]);
  // Every one of them is still an amber tone, which an older card draws.
  assertEquals(tilesOf([sticky("a", "light_blue")]).map((tile) => tile.tone), ["amber"]);
});

Deno.test("board summary: only a sticky has a tile color, and only a color a card can draw", () => {
  for (const kind of ["note", "frame", "textBlock", "shape", "stroke"] as const) {
    const tile =
      tilesOf([{ ...placed("a", kind, 0, 0, 10, 10), style: { fill: "light_blue" } }])[0];
    assertEquals(tile !== undefined && "color" in tile, false, kind);
  }
  // A stored fill that is no sticky color or hex color is the default paper, never copied over.
  for (
    const fill of [
      ...PROTOTYPE_WORDS,
      "",
      "Yellow",
      "none",
      "#FFF",
      "#12ab9",
      "#12ab9fff",
      "white",
      7,
    ]
  ) {
    const block = { ...placed("a", "sticky", 0, 0, 10, 10), style: styled(fill) };
    assertEquals(tilesOf([block])[0]?.color, "light_yellow", String(fill));
  }
});

Deno.test("board summary: a stored tile with a color is read, a hostile color drops the tile", () => {
  const good = { x: 1, y: 2, w: 3, h: 4, tone: "amber" as const, color: "light_blue" };
  assertEquals(readTiles([good]), [good]);
  assertEquals(readTiles([{ ...good, color: "#12ab9f" }]).length, 1);
  // A summary kept before tiles had a color reads as it always did.
  const old = { x: 1, y: 2, w: 3, h: 4, tone: "amber" as const };
  assertEquals(readTiles([old]), [old]);
  for (
    const color of [
      "__proto__",
      "a__b",
      "Light_Blue",
      "light-blue",
      "light_blue_dark",
      "red;}",
      "<b>",
      "#12AB9F",
      "#12ab9",
      "#12ab9fa",
      "url(#a)",
      "x".repeat(13),
      "",
      7,
      null,
    ]
  ) {
    assertEquals(readTiles([{ ...good, color }]), [], String(color));
  }
});

Deno.test("board summary: at most forty tiles, the largest kept, and odd sizes never divide by zero", () => {
  const many = Array.from(
    { length: 100 },
    (_, index) => placed(`n${index}`, "note", index * 10, 0, index + 1, 1),
  );
  const tiles = tilesOf(many);
  assertEquals(tiles.length, MAX_TILES);
  assertEquals(tilesOf([placed("z", "note", 5, 5, 0, 0)]), [
    { x: 0, y: 0, w: 0, h: 0, tone: "neutral" },
  ]);
  for (const tile of tiles) {
    for (const value of [tile.x, tile.y, tile.w, tile.h]) {
      assertEquals(Number.isFinite(value), true);
    }
  }
});

Deno.test("board summary: stored tiles are read defensively", () => {
  const good = { x: 1, y: 2, w: 3, h: 4, tone: "amber" };
  assertEquals(readTiles([good]), [good]);
  for (
    const bad of [
      { ...good, x: -1 },
      { ...good, w: 101 },
      { ...good, h: Number.NaN },
      { ...good, tone: "chartreuse" },
      { ...good, tone: "constructor" },
      { ...good, y: "2" },
      null,
      "tile",
    ]
  ) {
    assertEquals(readTiles([bad]), []);
  }
  assertEquals(readTiles("not a list"), []);
  assertEquals(readTiles(Array(500).fill(good)).length, MAX_TILES);
});

Deno.test("board summary: a summary held as a value is read like a stored one", () => {
  // A whole summary reads back as it is; a missing time reads as none.
  const good = { blocks: 3, notes: 2, editedAt: "2026-10-06T12:00:00.000Z", tiles: [] };
  assertEquals(readSummaryFields(good), good);
  assertEquals(readSummaryFields({ blocks: 0, notes: 0 }), {
    blocks: 0,
    notes: 0,
    editedAt: null,
    tiles: [],
  });
  assertEquals(readSummaryFields({ ...good, editedAt: "yesterday" })?.editedAt, null);
  assertEquals(readSummaryFields({ ...good, editedAt: "2026-10-06".repeat(10) })?.editedAt, null);
  // Anything malformed reads as no summary at all.
  for (
    const bad of [
      null,
      [],
      "summary",
      { ...good, blocks: -1 },
      { ...good, notes: 1.5 },
      { ...good, blocks: 2 ** 53 },
      { notes: 1 },
      Object.create({ blocks: 1, notes: 1 }),
    ]
  ) {
    assertEquals(readSummaryFields(bad), null, JSON.stringify(bad));
  }
});

Deno.test("board summary: a board worker's message is read only for its own board", () => {
  const summary = { blocks: 1, notes: 1, editedAt: null, tiles: [] };
  const board = "01JB8Q00000000000000000BRD";
  const message = { type: "board.summary", board, summary, edited: true };
  assertEquals(readSummaryMessage(message, board), { summary, edited: true });
  assertEquals(readSummaryMessage({ ...message, edited: false }, board)?.edited, false);
  for (
    const bad of [
      { ...message, board: "01JB8Q00000000000000000XYZ" },
      { ...message, type: "board.patch" },
      { ...message, edited: "yes" },
      { ...message, summary: { blocks: "1", notes: 1 } },
      { type: "board.summary", board, summary },
      { ...message, extra: 1 },
      { ...message, summary: { ...summary, tiles: Array(41).fill(null) } },
      { ...message, summary: { ...summary, tiles: [{ x: 0, y: 0, w: 0, h: 0, tone: "red" }] } },
      null,
      [message],
    ]
  ) {
    assertEquals(readSummaryMessage(bad, board), null, JSON.stringify(bad));
  }
  // A word that names an inherited property is not a board id, wherever it appears.
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(readSummaryMessage({ ...message, board: word }, word), null);
    assertEquals(readSummaryMessage({ ...message, [word]: 1 }, board), null);
  }
  assertEquals(Object.getOwnPropertyNames(Object.prototype).includes("edited"), false);
});

Deno.test("board summary: a tile is the Core API's own, at every numeric edge", () => {
  for (const value of NUMERIC_EDGES) {
    const read = readTiles([{ x: value, y: 0, w: 1, h: 1, tone: "blue" }]);
    assertEquals(read.length, value >= 0 && value <= 100 ? 1 : 0, String(value));
  }
  // A field a tile never has drops the tile, as the Core API's model refuses it.
  assertEquals(readTiles([{ x: 0, y: 0, w: 1, h: 1, tone: "blue", label: "<b>x</b>" }]), []);
});

Deno.test("board summary: hostile: getters never run and inherited counts are never read", async () => {
  await expectPrototypeUntouched(() => {
    let ran = 0;
    const getters = {
      get blocks() {
        ran++;
        return 1;
      },
      notes: 1,
    };
    assertEquals(readSummaryFields(getters), null);
    assertEquals(ran, 0, "the getter never runs");
    const tile = Object.create({ x: 0, y: 0, w: 1, h: 1, tone: "blue" });
    assertEquals(readTiles([tile]), []);
    for (const word of PROTOTYPE_WORDS) {
      const smuggled = JSON.parse(`{"blocks": 1, "notes": 1, "${word}": {"tiles": []}}`);
      assertEquals(readSummaryFields(smuggled)?.blocks, 1, word);
    }
  });
});
