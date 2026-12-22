/**
 * @module
 *
 * The boards of notes, sticky notes, tags and block details.
 */
import type { Point, SceneBlock } from "@notorious/canvas";
import { STICKY_COLORS } from "@notorious/model/blocks";
import type { Tag } from "@notorious/protocol";
import { type HarnessBoard, note } from "./baseBoards.ts";

/**
 * The most characters a block's text holds, and the tallest a block is (the model's MAX_TEXT
 * and MAX_SIZE, packages/model/src/limits.ts).
 */
const LONGEST_TEXT = 1_000_000;
const TALLEST_BLOCK = 1e6;

/**
 * The long note board (#469): one note as long as a note may be, a million characters of
 * numbered lines, on a card a million units tall, so it fits about 45,000 lines.
 */
export function longNoteBoard(): HarnessBoard {
  const lines: string[] = [];
  let length = 0;
  for (let index = 0; length < LONGEST_TEXT; index++) {
    const line = `Line ${index}: 2 * ${index}`;
    lines.push(line);
    length += line.length + 1;
  }
  const text = lines.join("\n").slice(0, LONGEST_TEXT);
  return {
    blocks: [
      note({
        id: "long-note",
        x: 0,
        y: 0,
        w: 420,
        h: TALLEST_BLOCK,
        title: "",
        text,
      }),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * Two notes side by side for the context toolbar's mixed state (#179): "Flights" open and
 * "Hotels" folded to its title row, 100 board units apart.
 */
export function notesBoard(): HarnessBoard {
  return {
    blocks: [
      note({
        id: "note-open",
        x: 0,
        y: 0,
        title: "Flights",
        text: "Lisbon: 2 * 420",
      }),
      note({
        id: "note-folded",
        x: 400,
        y: 0,
        title: "Hotels",
        text: "5 * 135",
        collapsed: true,
      }),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * The styles board (#213): a note for each border style, notes filled at 0%, 50% and 100%, a
 * note in a custom color, stickies in two of their colors and frames in a palette color and a
 * custom one. A sticky and a frame take no border, as in the reference whiteboard, so the border
 * styles are drawn on notes. Each block's id names what it shows.
 */
export function stylesBoard(): HarnessBoard {
  return {
    blocks: [...stylesNotes(), ...stylesStickiesAndFrames()],
    connectors: [],
    results: [],
  };
}

/**
 * The grid cell at `column` and `row` of the styles board.
 */
function stylesAt(column: number, row: number): Point {
  return { x: column * 360, y: row * 260 };
}

/**
 * A note on the styles board at `column` and `row`, titled with its id and drawn in `style`.
 */
function stylesCard(
  id: string,
  column: number,
  row: number,
  style: SceneBlock["style"],
): SceneBlock {
  return note({
    id,
    ...stylesAt(column, row),
    w: 300,
    h: 200,
    title: id,
    text: "a = 1",
    style,
  });
}

/**
 * The first rows of the styles board: border styles, fill opacities and a custom fill.
 */
function stylesNotes(): SceneBlock[] {
  const card = stylesCard;
  return [
    card("style-solid", 0, 0, {
      border: "blue",
      borderWidth: 4,
      borderStyle: "solid",
    }),
    card("style-dashed", 1, 0, {
      border: "blue",
      borderWidth: 4,
      borderStyle: "dashed",
    }),
    card("style-dotted", 2, 0, {
      border: "blue",
      borderWidth: 4,
      borderStyle: "dotted",
    }),
    card("style-opacity-0", 0, 1, { fill: "blue", fillOpacity: 0 }),
    card("style-opacity-50", 1, 1, { fill: "blue", fillOpacity: 0.5 }),
    card("style-opacity-100", 2, 1, { fill: "blue", fillOpacity: 1 }),
    card("style-custom", 0, 2, { fill: "#1a2b3c" }),
  ];
}

/**
 * The rest of the styles board: stickies in two colors, frames in a palette color and a custom
 * one, and a note with no style.
 */
function stylesStickiesAndFrames(): SceneBlock[] {
  const at = stylesAt;
  // Two stickies, then two frames and a plain note, on the last two rows of the grid.
  return [
    note({
      id: "style-sticky-pink",
      kind: "sticky",
      ...at(1, 2),
      w: 220,
      h: 200,
      text: "Pink",
      style: { fill: "pink" },
    }),
    note({
      id: "style-sticky-dark",
      kind: "sticky",
      ...at(2, 2),
      w: 220,
      h: 200,
      text: "Dark blue",
      style: { fill: "dark_blue" },
    }),
    note({
      id: "style-frame",
      kind: "frame",
      ...at(0, 3),
      w: 300,
      h: 200,
      title: "Green",
      style: { fill: "light_green" },
    }),
    note({
      id: "style-frame-custom",
      kind: "frame",
      ...at(1, 3),
      w: 300,
      h: 200,
      title: "Custom",
      style: { fill: "#f0e6d2" },
    }),
    note({
      id: "style-plain",
      ...at(2, 3),
      w: 300,
      h: 200,
      title: "No style",
      text: "a = 1",
    }),
  ];
}

/**
 * The sticky shapes board (#116): a square sticky and a rectangle in pink, S each, and a square
 * one (`sticky-switch`) for the play that makes it a rectangle.
 */
export function stickyShapesBoard(): HarnessBoard {
  const sticky = (
    id: string,
    x: number,
    w: number,
    text: string,
    style: SceneBlock["style"],
  ) => note({ id, kind: "sticky", x, y: 0, w, h: 200, text, style });
  return {
    blocks: [
      sticky("sticky-square", 0, 200, "Square", { stickyShape: "square" }),
      sticky("sticky-rectangle", 260, 300, "Rectangle", {
        stickyShape: "rectangle",
        fill: "pink",
      }),
      sticky("sticky-switch", 620, 200, "Switch me", {
        stickyShape: "square",
        fill: "light_blue",
      }),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * The sticky authors board (#206): stickies that show their author (a person, an agent, a name of
 * 80 characters and a name carrying direction overrides), and two that have an author but show
 * none (`sticky-hidden` and `sticky-quiet`), for the play that turns Show author on for both.
 */
export function stickyAuthorsBoard(): HarnessBoard {
  // Four stickies show an author in the top row; two with authors show none, in the second.
  const sticky = (
    id: string,
    place: { readonly x: number; readonly y: number },
    text: string,
    author: NonNullable<SceneBlock["author"]> | undefined,
    style: SceneBlock["style"],
  ) =>
    note({
      id,
      kind: "sticky",
      ...place,
      w: 220,
      h: 200,
      text,
      ...(author === undefined ? {} : { author }),
      style,
    });
  const ana = { kind: "person", name: "Ana" } as const;
  const scout = { kind: "agent", name: "Scout" } as const;
  const long = "Bartholomew Featherstonehaugh-Cholmondeley the Third of Little Wittering Hall";
  return {
    blocks: [
      sticky("sticky-ana", { x: 0, y: 0 }, "Ship the rail pass", ana, {
        showAuthor: true,
      }),
      sticky("sticky-agent", { x: 260, y: 0 }, "Draft the plan", scout, {
        showAuthor: true,
        fill: "pink",
      }),
      sticky("sticky-long", { x: 520, y: 0 }, "A very long name", {
        kind: "person",
        name: long,
      }, {
        showAuthor: true,
        fill: "light_green",
      }),
      sticky("sticky-bidi", { x: 780, y: 0 }, "Direction overrides", {
        kind: "person",
        name: "\u202Eevil\u202C Eve",
      }, { showAuthor: true, fill: "light_blue" }),
      sticky("sticky-hidden", { x: 0, y: 260 }, "Whose idea", ana, {}),
      sticky(
        "sticky-quiet",
        { x: 260, y: 260 },
        "Written by a scout",
        scout,
        {},
      ),
    ],
    connectors: [],
    results: [],
  };
}

/**
 * The board's tags on the tags board (#231): Risk and seven more, one of them long.
 */
export const BOARD_TAGS: readonly Tag[] = Object.freeze([
  { id: "t-risk", name: "Risk", color: "red" },
  { id: "t-idea", name: "Idea", color: "green" },
  { id: "t-customer", name: "Customer", color: "blue" },
  { id: "t-q4", name: "Q4", color: "violet" },
  {
    id: "t-research",
    name: "Needs research from the platform team",
    color: "orange",
  },
  { id: "t-blocked", name: "Blocked", color: "dark_gray" },
  { id: "t-design", name: "Design", color: "pink" },
  { id: "t-ship", name: "Ship it", color: "cyan" },
]);

/**
 * The tags board (#231): a sticky with no tags (`sticky-none`), one with Risk (`sticky-one`), one
 * with all eight (`sticky-eight`), and two plain ones to tag in a story (`sticky-plain`,
 * `sticky-other`).
 */
export function tagsBoard(): HarnessBoard {
  const sticky = (
    id: string,
    x: number,
    y: number,
    text: string,
    tags?: readonly string[],
  ) =>
    note({
      id,
      kind: "sticky",
      x,
      y,
      w: 240,
      h: 240,
      text,
      ...(tags === undefined ? {} : { tags }),
    });
  // Five stickies: untagged, one tag, every tag, and two plain ones for stories to tag.
  return {
    blocks: [
      sticky("sticky-none", 0, 0, "No tags"),
      sticky("sticky-one", 300, 0, "One tag", ["t-risk"]),
      sticky(
        "sticky-eight",
        600,
        0,
        "Every tag",
        BOARD_TAGS.map((tag) => tag.id),
      ),
      sticky("sticky-plain", 0, 300, "Tag me"),
      sticky("sticky-other", 300, 300, "And me"),
    ],
    connectors: [],
    results: [],
    tags: BOARD_TAGS,
  };
}

/**
 * The sticky colors board (#214): a sticky in each of the reference whiteboard's sixteen colors,
 * two rows of eight (`sticky-<color>`), and three plain light yellow stickies under them
 * (`sticky-a`, `sticky-b`,
 * `sticky-c`) for the play that colors three at once.
 */
export function stickyColorsBoard(): HarnessBoard {
  // Two rows of the sixteen, then the three plain ones on a third row.
  const colored = STICKY_COLORS.map((color, index) =>
    note({
      id: `sticky-${color}`,
      kind: "sticky",
      x: (index % 8) * 260,
      y: Math.floor(index / 8) * 240,
      w: 220,
      h: 200,
      text: color,
      style: { fill: color },
    })
  );
  const plain = ["a", "b", "c"].map((name, index) =>
    note({
      id: `sticky-${name}`,
      kind: "sticky",
      x: index * 260,
      y: 520,
      w: 220,
      h: 200,
      text: name,
    })
  );
  return { blocks: [...colored, ...plain], connectors: [], results: [] };
}

/**
 * The Info board (#227, ADR-0226): a sticky an agent made and a person last edited, a note a
 * person made and edited, and a note written before stamps, for the play that opens Info.
 */
export function blockDetailsBoard(): HarnessBoard {
  // Two writers, so the play can tell the maker from the last editor.
  const scout = { kind: "agent", name: "Scout" } as const;
  const ana = { kind: "person", name: "Ana" } as const;
  return {
    blocks: [
      note({
        id: "info-sticky",
        kind: "sticky",
        x: 0,
        y: 0,
        w: 220,
        h: 200,
        text: "Draft the plan",
        created: { ...scout, at: Date.UTC(2026, 9, 14, 9, 30) },
        edited: { ...ana, at: Date.UTC(2026, 9, 16, 3, 13) },
      }),
      note({
        id: "info-note",
        x: 300,
        y: 0,
        title: "Budget",
        created: { ...ana, at: Date.UTC(2026, 9, 1, 12, 0) },
        edited: { ...ana, at: Date.UTC(2026, 9, 1, 12, 5) },
      }),
      note({ id: "info-old", x: 700, y: 0, title: "Before stamps" }),
    ],
    connectors: [],
    results: [],
  };
}
