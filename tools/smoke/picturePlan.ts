/**
 * @module
 * What the everyday run's picture exports (#1414, ADR-0179) save and how each file is held to the
 * window, as data and pure checks, so they are tested apart from the app. The run exports the
 * board it made, then the note and the sticky selected, then a board of 10,000 stickies imported
 * from a JSON Canvas file (`tenThousandCanvas`), each as a PNG through Windows' save dialog into
 * the scratch profile's export folder. A file already holds the board's own name each time the
 * whole board is exported, so the export must take the next number and leave that file as it was.
 *
 * Each file must be the only new file in the folder, under the name the done line gives, with no
 * part file left; it must read whole (`pictureFile.ts`), be at most 8,192 pixels a side, and be
 * the size the blocks' bounds make at the dialog's scale, or, scaled down, keep their proportions
 * and say so in the done line. Its blocks must sit where the window shows them: each block's main
 * color, read inside its edges in the picture and in the window's screenshot at the same board
 * place, must agree (`blockColorProblems`); each edge of the board's and the selection's blocks
 * must lie where the window shows it (`edgeProblems`), which tells a dark note from the dark board
 * where their colors cannot; and between the 10,000 stickies, a few pixels each on screen, the
 * picture must show the board (`gapProblems`). The text inside a block is not compared: the
 * page's cards and the canvas's painter set it differently.
 *
 * ```mermaid
 * flowchart LR
 *   Blocks[blocks exported] --> Area[bounds and 16 units of room]
 *   Area --> Size[expected size at 2x, or scaled to fit]
 *   File[the new file] --> Read[read whole] --> Size
 *   Read --> Colors[each block's main color] & Edges[each block's edges]
 *   Window[window screenshot] --> Colors & Edges
 *   Colors & Edges --> Agree[agree within the tolerances]
 * ```
 */
import { numberedName } from "@notorious/vault";
import type { BlockRecord } from "./boardSnapshot.ts";
import { BOARD_NAME, type BoardView } from "./everydayPlan.ts";
import { type Picture, pixelAt } from "./pictureFile.ts";

/**
 * The room a picture leaves round its blocks, in board units: the canvas's `IMAGE_PADDING`
 * (`packages/canvas/src/selectionImage.ts`).
 */
export const PICTURE_PADDING = 16;

/**
 * The longest side a picture may have, in pixels (ADR-0179): the canvas's `MAX_IMAGE_SIDE`.
 */
export const MAX_PICTURE_SIDE = 8_192;

/**
 * The scale the export dialog opens on, in pixels a board unit.
 */
export const DIALOG_SCALE = 2;

/**
 * The most two colors of one block may differ, in any channel, and still agree: the window draws
 * a card with the kit's styles and the picture with the canvas's painter, from the same tokens,
 * and the built app drew them the same to the level. A dark sticky and the dark board differ by
 * 25, and two stickies of the grid side by side by 40 or more, so a block out of place disagrees.
 */
export const COLOR_TOLERANCE = 10;

/**
 * How far either side of where a block's edge should be the edge is looked for, in board units:
 * short of the 16 units a card keeps between its edge and its text.
 */
export const EDGE_SEARCH = 8;

/**
 * The step the edge is looked for in, in board units.
 */
export const EDGE_STEP = 0.5;

/**
 * The most an edge may lie from where the window shows it, in board units: a pixel or two at the
 * scales the run reads, and the width of a card's border.
 */
export const EDGE_TOLERANCE = 3;

/**
 * How many points along the middle half of an edge its lightness is averaged over.
 */
export const EDGE_POINTS = 24;

/**
 * The share of a block's width and height left out on each side when its color is read, so an
 * edge, a corner's rounding or a selection outline is not read.
 */
export const BLOCK_INSET = 0.15;

/**
 * The name of the board of 10,000 stickies, and of the JSON Canvas file it is imported from.
 */
export const TEN_THOUSAND_NAME = "Ten thousand";

/**
 * How many stickies the 10,000 block board has across and down.
 */
export const GRID_SIDE = 100;

/**
 * Each sticky's width and height on that board, in board units.
 */
export const STICKY_SIDE = 200;

/**
 * The board between two neighboring stickies, in board units.
 */
export const GRID_GAP = 40;

/**
 * The sticky colors of the grid, in the order the pattern cycles through them: a sticky's color
 * differs from each of its neighbors', so a sticky out of place shows as a color that disagrees.
 */
export const GRID_COLORS = Object.freeze(["yellow", "green", "blue", "pink", "violet", "orange"]);

/**
 * How many of the 10,000 stickies are skipped between two that are compared with the window.
 */
export const SAMPLE_EVERY = 37;

/**
 * The fewest stickies of the 10,000 that must be compared with the window: the ones the window
 * shows uncovered, of those sampled.
 */
export const MIN_COMPARED = 100;

/**
 * A rectangle on the board, in board units.
 */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/**
 * How board points land on an image's pixels: a pixel is the board point less the origin, times
 * the scale.
 */
export interface Mapping {
  /**
   * The board x at the image's left edge.
   */
  readonly x: number;
  /**
   * The board y at the image's top edge.
   */
  readonly y: number;
  /**
   * The image's pixels a board unit.
   */
  readonly scale: number;
}

/**
 * A color, red, green and blue, each 0 to 255, and when it is not fully opaque a fourth number, its
 * alpha, 0 (clear) to 254. An opaque color has three numbers, as a person writes it in CSS.
 */
export type Color = readonly [number, number, number] | readonly [number, number, number, number];

/**
 * One export the run makes: the file name it types in the save dialog, the file it must end up
 * as, and whether a file already holds the typed name.
 */
export interface ExportPlan {
  /**
   * A short name for the export, which names the window's screenshot kept beside the run's
   * report (`window-<key>.png`).
   */
  readonly key: string;
  /**
   * What the picture is of, for the run's steps and problems.
   */
  readonly what: string;
  /**
   * The file name typed in the save dialog, inside the export folder.
   */
  readonly typed: string;
  /**
   * The file the export must write: the typed name, or the next number when it is taken.
   */
  readonly written: string;
  /**
   * True when the run puts a file under the typed name first.
   */
  readonly taken: boolean;
}

/**
 * The three exports: the whole board (its name taken), the selection, and the 10,000 stickies
 * (their name taken).
 */
export const EXPORT_PLANS: Readonly<Record<"board" | "selection" | "grid", ExportPlan>> = Object
  .freeze({
    board: {
      key: "board",
      what: "the board",
      typed: `${BOARD_NAME}.png`,
      written: numberedName(`${BOARD_NAME}.png`, 2),
      taken: true,
    },
    selection: {
      key: "selection",
      what: "the selection",
      typed: `${BOARD_NAME} selection.png`,
      written: `${BOARD_NAME} selection.png`,
      taken: false,
    },
    grid: {
      key: "grid",
      what: "the 10,000 stickies",
      typed: `${TEN_THOUSAND_NAME}.png`,
      written: numberedName(`${TEN_THOUSAND_NAME}.png`, 2),
      taken: true,
    },
  });

/**
 * What the run puts under a taken name before the export, so it can tell it was left alone.
 */
export const TAKEN_FILE_TEXT = "A file that was here before the export. It must not change.\n";

/**
 * The JSON Canvas file the 10,000 stickies are imported from: `GRID_SIDE` rows of `GRID_SIDE`
 * stickies, each `STICKY_SIDE` units with `GRID_GAP` between them, numbered 1 to 10,000, each in a
 * color of `GRID_COLORS` none of its neighbors has.
 */
export function tenThousandCanvas(): string {
  const nodes = [];
  for (let row = 0; row < GRID_SIDE; row++) {
    for (let column = 0; column < GRID_SIDE; column++) nodes.push(gridNode(row, column));
  }
  return JSON.stringify({ nodes, edges: [] });
}

/**
 * The JSON Canvas node of the sticky at `row` and `column`: a text node Notorious reads as a sticky
 * in its color.
 */
function gridNode(row: number, column: number) {
  const style = { fill: gridColor(row, column) };
  return {
    id: `sticky-${row}-${column}`,
    type: "text",
    text: String(row * GRID_SIDE + column + 1),
    x: column * (STICKY_SIDE + GRID_GAP),
    y: row * (STICKY_SIDE + GRID_GAP),
    width: STICKY_SIDE,
    height: STICKY_SIDE,
    notorious: { kind: "sticky", style },
  };
}

/**
 * The color of the sticky at `row` and `column`: two steps along the colors a column, one a row,
 * so no two neighbors across, down or corner to corner share one.
 */
export function gridColor(row: number, column: number): string {
  const index = (((row + 2 * column) % GRID_COLORS.length) + GRID_COLORS.length) %
    GRID_COLORS.length;
  return GRID_COLORS[index] ?? "yellow";
}

/**
 * The part of the board a picture of `blocks` shows: their bounds with `PICTURE_PADDING` round
 * them, or null for no block with a place.
 */
export function pictureArea(blocks: readonly BlockRecord[]): Rect | null {
  const placed = blocks.filter((block) =>
    [block.x, block.y, block.w, block.h].every(Number.isFinite)
  );
  if (placed.length === 0) return null;
  const left = Math.min(...placed.map((block) => block.x));
  const top = Math.min(...placed.map((block) => block.y));
  const right = Math.max(...placed.map((block) => block.x + block.w));
  const bottom = Math.max(...placed.map((block) => block.y + block.h));
  return {
    x: left - PICTURE_PADDING,
    y: top - PICTURE_PADDING,
    w: right - left + PICTURE_PADDING * 2,
    h: bottom - top + PICTURE_PADDING * 2,
  };
}

/**
 * The size of a picture of `area` at `scale`, the scale lowered so its longest side is at most
 * `MAX_PICTURE_SIDE`, as the canvas's `imageSize` makes it.
 */
export function pictureSize(area: Rect, scale: number): { width: number; height: number } {
  const fitting = Math.min(scale, MAX_PICTURE_SIDE / Math.max(area.w, area.h));
  return {
    width: Math.max(1, Math.min(MAX_PICTURE_SIDE, Math.round(area.w * fitting))),
    height: Math.max(1, Math.min(MAX_PICTURE_SIDE, Math.round(area.h * fitting))),
  };
}

/**
 * The words the done line says a scaled down picture in, after the file it wrote.
 */
export function scaledWords(width: number, height: number): string {
  return `Scaled down to ${width} by ${height} pixels`;
}

/**
 * What is wrong with a picture's size, for `area` exported at `DIALOG_SCALE`: a side past
 * `MAX_PICTURE_SIDE`; or, at the full scale, any other size than `pictureSize`; or, scaled down
 * (the export paints a picture too large to carry again, smaller), proportions that are not the
 * area's or a done line that does not say so.
 */
export function sizeProblems(
  picture: { readonly width: number; readonly height: number },
  area: Rect,
  doneLine: string,
): string[] {
  const { width, height } = picture;
  const problems: string[] = [];
  if (width > MAX_PICTURE_SIDE || height > MAX_PICTURE_SIDE) {
    problems.push(`the picture is ${width} by ${height}, past ${MAX_PICTURE_SIDE} pixels a side`);
  }
  const full = pictureSize(area, DIALOG_SCALE);
  if (width === full.width && height === full.height) return problems;
  const proportional = Math.round(area.h * width / area.w);
  // Smaller than the full scale's width and in the area's proportions is a picture scaled down.
  if (width >= full.width || Math.abs(height - proportional) > 1) {
    problems.push(
      `the picture is ${width} by ${height}, not ${full.width} by ${full.height} or that ` +
        "scaled down",
    );
  } else if (!doneLine.includes(scaledWords(width, height))) {
    problems.push(`the done line does not say the picture was scaled down: "${doneLine}"`);
  }
  return problems;
}

/**
 * How board points land on a picture of `area` that is `width` pixels wide.
 */
export function pictureMapping(area: Rect, width: number): Mapping {
  return { x: area.x, y: area.y, scale: width / area.w };
}

/**
 * How board points land on the window's screenshot, for the board at `view` on the page and
 * `ratio` screenshot pixels a page pixel.
 */
export function windowMapping(view: BoardView, ratio: number): Mapping {
  return { x: -view.left / view.zoom, y: -view.top / view.zoom, scale: view.zoom * ratio };
}

/**
 * A block's inside, `BLOCK_INSET` of its width and height in from each side.
 */
export function innerRect(block: Rect): Rect {
  return {
    x: block.x + block.w * BLOCK_INSET,
    y: block.y + block.h * BLOCK_INSET,
    w: block.w * (1 - 2 * BLOCK_INSET),
    h: block.h * (1 - 2 * BLOCK_INSET),
  };
}

/**
 * The main color of `rect` in `picture`: the most common color among its kept pixels, each
 * channel counted in steps of eight, as the average of the pixels of that color. Text, lines and
 * edges take less of a block than its fill, so this is the block's fill. Null when the rectangle
 * holds none of the picture's kept pixels.
 */
export function mainColor(picture: Picture, mapping: Mapping, rect: Rect): Color | null {
  const left = Math.ceil((rect.x - mapping.x) * mapping.scale);
  const top = Math.ceil((rect.y - mapping.y) * mapping.scale);
  const right = Math.floor((rect.x + rect.w - mapping.x) * mapping.scale);
  const bottom = Math.floor((rect.y + rect.h - mapping.y) * mapping.scale);
  const counts = new Map<number, [number, number, number, number, number]>();
  // Every kept pixel inside, never more than one a kept step.
  const step = picture.step;
  for (let y = Math.ceil(top / step) * step; y <= bottom; y += step) {
    for (let x = Math.ceil(left / step) * step; x <= right; x += step) {
      const pixel = pixelAt(picture, x, y);
      if (pixel === null) continue;
      // A clear pixel is a color of its own (it has no red, green or blue to speak of), so the
      // alpha is part of the key and a clear area is never counted as a black one.
      const key = ((pixel[0] >> 3) << 15) | ((pixel[1] >> 3) << 10) | ((pixel[2] >> 3) << 5) |
        (pixel[3] >> 3);
      const sum = counts.get(key) ?? [0, 0, 0, 0, 0];
      counts.set(key, [
        sum[0] + 1,
        sum[1] + pixel[0],
        sum[2] + pixel[1],
        sum[3] + pixel[2],
        sum[4] + pixel[3],
      ]);
    }
  }
  let best: [number, number, number, number, number] | null = null;
  for (const sum of counts.values()) if (best === null || sum[0] > best[0]) best = sum;
  if (best === null) return null;
  const [count, red, green, blue, alpha] = best;
  const average = Math.round(alpha / count);
  const channels: [number, number, number] = [
    Math.round(red / count),
    Math.round(green / count),
    Math.round(blue / count),
  ];
  return average >= 255 ? channels : [...channels, average];
}

/**
 * The most two colors differ in any one channel.
 */
export function colorDistance(left: Color, right: Color): number {
  return Math.max(
    Math.abs(left[0] - right[0]),
    Math.abs(left[1] - right[1]),
    Math.abs(left[2] - right[2]),
    Math.abs((left[3] ?? 255) - (right[3] ?? 255)),
  );
}

/**
 * A color as CSS writes it, for a problem a person reads.
 */
export function colorWords(color: Color): string {
  const alpha = color[3] ?? 255;
  // A clear pixel has no color: it is named so, never as the black its empty channels read as.
  if (alpha === 0) return "clear";
  const hex = color.slice(0, 3).map((channel) => channel.toString(16).padStart(2, "0")).join("");
  return alpha === 255 ? `#${hex}` : `#${hex} at ${Math.round((alpha / 255) * 100)} percent`;
}

/**
 * What one image holds, for a comparison: the picture and how board points land on it.
 */
export interface MappedPicture {
  readonly picture: Picture;
  readonly mapping: Mapping;
}

/**
 * Where the exported picture and the window disagree about `blocks`: a block whose main color,
 * read inside its edges (`innerRect`) at the same board place in both, differs by more than
 * `COLOR_TOLERANCE`, or that one of them does not hold. Answers how many blocks were compared, and
 * the most two colors of one block differed, for the run's report.
 */
export function blockColorProblems(
  blocks: readonly BlockRecord[],
  exported: MappedPicture,
  window: MappedPicture,
): { readonly compared: number; readonly largest: number; readonly problems: readonly string[] } {
  const problems: string[] = [];
  let compared = 0;
  let largest = 0;
  for (const block of blocks) {
    const inside = innerRect(block);
    const inPicture = mainColor(exported.picture, exported.mapping, inside);
    const onScreen = mainColor(window.picture, window.mapping, inside);
    if (inPicture === null || onScreen === null) {
      const where = inPicture === null ? "the picture" : "the window";
      problems.push(`the ${block.kind} ${block.id} is not in ${where}`);
      continue;
    }
    compared += 1;
    const distance = colorDistance(inPicture, onScreen);
    largest = Math.max(largest, distance);
    if (distance > COLOR_TOLERANCE) {
      problems.push(
        `the ${block.kind} ${block.id} is ${colorWords(inPicture)} in the picture and ` +
          `${colorWords(onScreen)} in the window`,
      );
    }
  }
  return { compared, largest, problems };
}

/**
 * The lightness of the kept pixel at the board point (`x`, `y`) of an image, 0 to 255, or null
 * outside it.
 */
function lightnessAt(image: MappedPicture, x: number, y: number): number | null {
  const pixel = pixelAt(
    image.picture,
    Math.floor((x - image.mapping.x) * image.mapping.scale),
    Math.floor((y - image.mapping.y) * image.mapping.scale),
  );
  return pixel === null ? null : 0.2126 * pixel[0] + 0.7152 * pixel[1] + 0.0722 * pixel[2];
}

/**
 * One side of a block: which way across it the edge is crossed, and where along it.
 */
export type Side = "left" | "right" | "top" | "bottom";

/**
 * The four sides, in the order problems name them.
 */
export const SIDES: readonly Side[] = Object.freeze(["left", "right", "top", "bottom"]);

/**
 * The lightness across `side` of `block` at `offset` board units out from where its edge should
 * be (inward when negative), averaged over `EDGE_POINTS` points along the middle half of the side,
 * or null when the image does not hold them all.
 */
function lightnessAcross(image: MappedPicture, block: Rect, side: Side, offset: number) {
  const across = side === "left" || side === "right";
  let total = 0;
  for (let i = 0; i < EDGE_POINTS; i++) {
    const along = 0.25 + 0.5 * (i + 0.5) / EDGE_POINTS;
    const x = across
      ? (side === "left" ? block.x - offset : block.x + block.w + offset)
      : block.x + block.w * along;
    const y = across
      ? block.y + block.h * along
      : (side === "top" ? block.y - offset : block.y + block.h + offset);
    const value = lightnessAt(image, x, y);
    if (value === null) return null;
    total += value;
  }
  return total / EDGE_POINTS;
}

/**
 * Where an image shows `side` of `block`: the offset from where the edge should be, within
 * `EDGE_SEARCH`, at which its lightness changes most across the side. Null when the image does
 * not hold the side, or shows no change there at all.
 */
export function edgeOffset(image: MappedPicture, block: Rect, side: Side): number | null {
  let best: { offset: number; change: number } | null = null;
  for (let offset = -EDGE_SEARCH; offset <= EDGE_SEARCH; offset += EDGE_STEP) {
    const outside = lightnessAcross(image, block, side, offset + EDGE_STEP);
    const inside = lightnessAcross(image, block, side, offset - EDGE_STEP);
    if (outside === null || inside === null) return null;
    const change = Math.abs(outside - inside);
    if (best === null || change > best.change) best = { offset, change };
  }
  return best !== null && best.change > 0 ? best.offset : null;
}

/**
 * Where the exported picture and the window disagree about where `blocks` sit: a side of a block
 * whose edge lies more than `EDGE_TOLERANCE` from where the window shows it, or that one of them
 * does not show. Answers the farthest an edge lay, for the run's report.
 */
export function edgeProblems(
  blocks: readonly BlockRecord[],
  exported: MappedPicture,
  window: MappedPicture,
): { readonly farthest: number; readonly problems: readonly string[] } {
  const problems: string[] = [];
  let farthest = 0;
  for (const block of blocks) {
    for (const side of SIDES) {
      const inPicture = edgeOffset(exported, block, side);
      const onScreen = edgeOffset(window, block, side);
      if (inPicture === null || onScreen === null) {
        const where = inPicture === null ? "the picture" : "the window";
        problems.push(`${where} shows no ${side} edge of the ${block.kind} ${block.id}`);
        continue;
      }
      const apart = Math.abs(inPicture - onScreen);
      farthest = Math.max(farthest, apart);
      if (apart > EDGE_TOLERANCE) {
        problems.push(
          `the ${side} edge of the ${block.kind} ${block.id} is ${inPicture} units out in the ` +
            `picture and ${onScreen} in the window`,
        );
      }
    }
  }
  return { farthest, problems };
}

/**
 * The board between `block` and its right neighbor on the grid: the middle half of the gap, on
 * the middle half of the block's height.
 */
export function gapRight(block: Rect): Rect {
  return {
    x: block.x + block.w + GRID_GAP / 4,
    y: block.y + block.h / 4,
    w: GRID_GAP / 2,
    h: block.h / 2,
  };
}

/**
 * Where the picture of the grid shows a block in a gap it should show the board in: the main
 * color right of each of `blocks` (but the last column) differs from the board's, read in the
 * picture's room at its top left corner.
 */
export function gapProblems(blocks: readonly BlockRecord[], exported: MappedPicture): string[] {
  const corner = { x: exported.mapping.x, y: exported.mapping.y, w: 8, h: 8 };
  const board = mainColor(exported.picture, exported.mapping, corner);
  if (board === null) return ["the picture has no room round its blocks"];
  const right = Math.max(...blocks.map((block) => block.x));
  const problems: string[] = [];
  for (const block of blocks) {
    if (block.x >= right) continue;
    const between = mainColor(exported.picture, exported.mapping, gapRight(block));
    if (between === null || colorDistance(between, board) > COLOR_TOLERANCE) {
      problems.push(
        `the picture shows ${between === null ? "nothing" : colorWords(between)} right of the ` +
          `${block.kind} ${block.id}, not the board's ${colorWords(board)}`,
      );
    }
  }
  return problems;
}

/**
 * Every `every`th of `items`, from the first.
 */
export function sampled<Item>(items: readonly Item[], every: number): Item[] {
  const stride = Number.isFinite(every) && every >= 1 ? Math.floor(every) : 1;
  return items.filter((_item, index) => index % stride === 0);
}

/**
 * One file in the export folder: its name and its size in bytes.
 */
export interface FolderEntry {
  readonly name: string;
  readonly size: number;
}

/**
 * What is wrong with the export folder after an export of `plan`, from its files before and
 * after: the one new file must be `plan.written`; no part file may be left; and every file that
 * was there before must still be there at its size.
 */
export function writtenProblems(
  before: readonly FolderEntry[],
  after: readonly FolderEntry[],
  plan: ExportPlan,
): string[] {
  const earlier = new Map(before.map((entry) => [entry.name, entry.size]));
  const problems: string[] = [];
  const fresh = after.filter((entry) => !earlier.has(entry.name));
  for (const entry of fresh.filter((file) => /\.part$/i.test(file.name))) {
    problems.push(`a part file was left: ${entry.name}`);
  }
  const written = fresh.filter((file) => !/\.part$/i.test(file.name)).map((file) => file.name);
  if (written.length !== 1 || written[0] !== plan.written) {
    problems.push(
      `exporting ${plan.what} wrote ${written.length === 0 ? "nothing" : written.join(", ")}, ` +
        `not ${plan.written}`,
    );
  }
  for (const [name, size] of earlier) {
    const now = after.find((entry) => entry.name === name);
    if (now === undefined) problems.push(`${name} was there before the export and is gone`);
    else if (now.size !== size) problems.push(`${name} was ${size} bytes and is ${now.size}`);
  }
  return problems;
}

/**
 * Why the done line does not say `plan.written` was exported to `folder`, or null when it does.
 */
export function doneLineProblem(line: string, plan: ExportPlan, folder: string): string | null {
  const wanted = `Exported ${plan.written} to ${folder}`;
  return line === wanted || line.startsWith(`${wanted}. `)
    ? null
    : `the done line says "${line}", not "${wanted}"`;
}

/**
 * Why the file left under a taken name changed, or null when it holds `TAKEN_FILE_TEXT` still.
 */
export function takenProblem(found: string | null, plan: ExportPlan): string | null {
  if (found === TAKEN_FILE_TEXT) return null;
  return found === null
    ? `${plan.typed}, there before the export, is gone`
    : `${plan.typed}, there before the export, was written over`;
}
