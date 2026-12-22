/**
 * @module
 * Adding pictures the person chose (#176, ADR-0117): each file's header is read first, by its
 * bytes and never its name, and a file that is no picture Notorious shows, or past its limits, is
 * refused by name with the reason while the rest go on. Each picture is stored in the vault once by
 * its content, then every image is added in one change, one undo step, centered on the point the
 * person chose (the middle of the view without one): one picture there, several in a grid of
 * `ceil(sqrt(n))` columns 24 units apart in the order chosen. Each is placed at its own size, a
 * pixel to a unit, scaled down (never up) to fit half the view, and never under 16 units. At most
 * 50 files are added at once. The image kind is the images plugin's (ADR-0388): while it is off,
 * each picture is refused by name before it is read or stored, so nothing is written to the vault,
 * and the notes added with it are added as ever.
 */
import type { BoardMessage } from "./boardMessage.ts";
import { plainName, type Point } from "@notorious/canvas";
import {
  IMAGE_MINIMUM_SIZE,
  type ImageAsset,
  NOTE,
  readImageHeader,
  type Size,
} from "@notorious/model/blocks";
import { kindIsShown } from "./blocks/pluginRows.ts";
import type { CommandCall } from "./edits.ts";
import { translate } from "./language.ts";

/**
 * A file the person chose: its name, only ever shown, and its bytes.
 */
export interface PictureFile {
  readonly name: string;
  readonly bytes: Uint8Array;
}

/**
 * The most files added at once.
 */
export const MAX_PICTURES = 50;

/**
 * The gap between pictures added together, in board units.
 */
export const PICTURE_GAP = 24;

/**
 * The share of the view a picture is placed within, each way.
 */
export const VIEW_SHARE = 0.5;

/**
 * The longest a file name is shown in a refusal.
 */
const SHOWN_NAME = 60;

/**
 * What adding pictures needs: storing one in the vault, running the adds as one change, the view
 * in board units, new block ids, selecting what was added, saying what was refused, and showing a
 * picture from the bytes at hand before the vault is asked for it.
 */
export interface PictureAdding {
  store(bytes: Uint8Array): Promise<ImageAsset>;
  run(calls: readonly CommandCall[]): Promise<boolean>;
  view(): { readonly x: number; readonly y: number; readonly w: number; readonly h: number } | null;
  newId(): string;
  select(ids: readonly string[]): void;
  say(message: BoardMessage): void;
  prime?(image: ImageAsset, bytes: Uint8Array): void;
}

/**
 * What came of adding pictures: the images added, and each file refused with why.
 */
export interface PicturesAdded {
  readonly added: readonly string[];
  readonly refused: readonly { readonly name: string; readonly reason: string }[];
}

/**
 * The size a picture is placed at: its pixels as board units, scaled down (never up) to fit within
 * half of `view` each way, and never under the image's smallest.
 */
export function fittedSize(
  picture: Pick<ImageAsset, "width" | "height">,
  view: { readonly w: number; readonly h: number },
): Size {
  const room = (side: number) => Number.isFinite(side) && side > 0 ? side * VIEW_SHARE : Infinity;
  const scale = Math.min(1, room(view.w) / picture.width, room(view.h) / picture.height);
  return {
    w: Math.max(IMAGE_MINIMUM_SIZE.w, Math.round(picture.width * scale)),
    h: Math.max(IMAGE_MINIMUM_SIZE.h, Math.round(picture.height * scale)),
  };
}

/**
 * The middle of each of `sizes` laid out in order in a grid of `ceil(sqrt(n))` columns, `gap`
 * apart, each column as wide as its widest and each row as tall as its tallest, the grid centered
 * on `center`.
 */
export function gridCenters(sizes: readonly Size[], center: Point, gap = PICTURE_GAP): Point[] {
  const columns = Math.max(1, Math.ceil(Math.sqrt(sizes.length)));
  const widths: number[] = [];
  const heights: number[] = [];
  sizes.forEach((size, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    widths[column] = Math.max(widths[column] ?? 0, size.w);
    heights[row] = Math.max(heights[row] ?? 0, size.h);
  });
  const total = (sides: readonly number[]) =>
    sides.reduce((sum, side) => sum + side, 0) + gap * Math.max(0, sides.length - 1);
  // Each column's and row's start from the grid's top left corner.
  const starts = (sides: readonly number[]) =>
    sides.map((_, at) => sides.slice(0, at).reduce((sum, side) => sum + side + gap, 0));
  const left = center.x - total(widths) / 2;
  const top = center.y - total(heights) / 2;
  const columnStarts = starts(widths);
  const rowStarts = starts(heights);
  return sizes.map((_, index) => {
    const column = index % columns;
    const row = Math.floor(index / columns);
    return {
      x: left + (columnStarts[column] ?? 0) + (widths[column] ?? 0) / 2,
      y: top + (rowStarts[row] ?? 0) + (heights[row] ?? 0) / 2,
    };
  });
}

/**
 * A file's name as a refusal shows it: plain text, cut short.
 */
function shownName(name: string): string {
  const plain = plainName(name);
  const shown = plain === "" ? "A file" : plain;
  return shown.length > SHOWN_NAME ? `${shown.slice(0, SHOWN_NAME - 1)}…` : shown;
}

/**
 * The longest name an image keeps, in characters: a file system's own limit.
 */
export const MAX_PICTURE_NAME = 255;

/**
 * The name an image takes from the file it came from (#1898, ADR-0450): the last part of the
 * name with any folder before it dropped (a path with `/` or `\`), plain text with control and
 * invisible characters taken out, at most `MAX_PICTURE_NAME` characters, or "" for a name with
 * nothing to keep, which leaves the image unnamed. Never a path, never markup: it is stored as
 * text and drawn as text.
 */
export function pictureName(name: unknown): string {
  if (typeof name !== "string") return "";
  const last = name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("\\")) + 1);
  return [...plainName(last)].slice(0, MAX_PICTURE_NAME).join("").trim();
}

/**
 * Stores each file that is a picture, refusing the rest by name, and answers the pictures stored
 * with their bytes, in the order chosen.
 */
async function storePictures(
  files: readonly PictureFile[],
  adding: PictureAdding,
  refused: { name: string; reason: string }[],
): Promise<{ readonly image: ImageAsset; readonly bytes: Uint8Array }[]> {
  const stored: { image: ImageAsset; bytes: Uint8Array }[] = [];
  // With the images plugin off no picture is read or kept, and the person is told why.
  const off = files.length > 0 && !kindIsShown("image");
  for (const file of files) {
    if (off) {
      refused.push({ name: shownName(file.name), reason: translate("pic.imagesOff") });
      continue;
    }
    const header = readImageHeader(file.bytes);
    if (!header.ok) {
      refused.push({ name: shownName(file.name), reason: header.message });
      continue;
    }
    try {
      stored.push({ image: await adding.store(file.bytes), bytes: file.bytes });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "it could not be kept";
      refused.push({ name: shownName(file.name), reason });
    }
  }
  return stored;
}

/**
 * A note made from text dropped on the board (#195): what it is called, only ever shown, and its
 * text.
 */
export interface DroppedNote {
  readonly name: string;
  readonly note: string;
}

/**
 * Something added together with other things: a picture file, or a note's text.
 */
export type AddedItem = PictureFile | DroppedNote;

/**
 * Where added things go: centered on a point (the middle of the view without one), inside a frame
 * or on the board.
 */
export interface AddPlace {
  readonly at: Point | null;
  readonly parent: string | null;
}

/**
 * Says the first refusal by name, and how many more there were.
 */
function sayRefused(
  refused: readonly { readonly name: string; readonly reason: string }[],
  adding: PictureAdding,
): void {
  const [first] = refused;
  if (first === undefined) return;
  const more = refused.length > 1 ? ` (and ${refused.length - 1} more)` : "";
  adding.say(`${first.name}: ${first.reason}${more}`);
}

/**
 * Adds the pictures among `files` centered on `at`, or the middle of the view, as one change,
 * selects them and says which files were refused and why.
 */
export function addPictures(
  files: readonly PictureFile[],
  at: Point | null,
  adding: PictureAdding,
): Promise<PicturesAdded> {
  return addItems(files, { at, parent: null }, adding);
}

/**
 * Adds pictures and notes together (#195), in the order given, in one grid centered on the place
 * and inside its frame, as one change: each picture kept in the vault first and placed within half
 * the view, each note at a new note's size. Selects what was added and says what was refused.
 */
export async function addItems(
  items: readonly AddedItem[],
  place: AddPlace,
  adding: PictureAdding,
): Promise<PicturesAdded> {
  // Refusals in the order given: the first 50's, then each one past them.
  const refused: { name: string; reason: string }[] = [];
  const kept = items.slice(0, MAX_PICTURES);
  const pictures = kept.flatMap((item) => "bytes" in item ? [item] : []);
  const stored = await storePictures(pictures, adding, refused);
  for (const item of items.slice(MAX_PICTURES)) {
    refused.push({
      name: shownName(item.name),
      reason: translate("pic.tooMany", { count: MAX_PICTURES }),
    });
  }
  // The pictures stored and the notes, in the order given, each with its size.
  const view = adding.view() ?? { x: 0, y: 0, w: Infinity, h: Infinity };
  const placed = placedItems(kept, stored, view);
  const center = place.at ?? { x: view.x + view.w / 2, y: view.y + view.h / 2 };
  const centers = gridCenters(
    placed.map((item) => item.size),
    Number.isFinite(center.x) ? center : { x: 0, y: 0 },
  );
  const ids = placed.map(() => adding.newId());
  const calls = placed.map((item, index) =>
    addCall(item, ids[index] ?? "", centers[index] ?? { x: 0, y: 0 }, place.parent)
  );
  for (const { image, bytes } of stored) adding.prime?.(image, bytes);
  const added = calls.length > 0 && await adding.run(calls) ? ids : [];
  if (added.length > 0) adding.select(added);
  sayRefused(refused, adding);
  return { added, refused };
}

/**
 * One thing to add, with its size: a picture stored, or a note's text.
 */
type PlacedItem =
  | {
    readonly kind: "picture";
    readonly image: ImageAsset;
    readonly size: Size;
    readonly name: string;
  }
  | { readonly kind: "note"; readonly text: string; readonly size: Size };

/**
 * The pictures stored and the notes among `items`, in their order, each with its size: a picture
 * within half the view, a note at a new note's size. A picture that was refused is left out.
 */
function placedItems(
  items: readonly AddedItem[],
  stored: readonly { readonly image: ImageAsset; readonly bytes: Uint8Array }[],
  view: { readonly w: number; readonly h: number },
): PlacedItem[] {
  const images = new Map(stored.map(({ image, bytes }) => [bytes, image]));
  return items.flatMap((item): PlacedItem[] => {
    if (!("bytes" in item)) return [{ kind: "note", text: item.note, size: NOTE.defaultSize }];
    const image = images.get(item.bytes);
    return image === undefined ? [] : [{
      kind: "picture",
      image,
      size: fittedSize(image, view),
      name: pictureName(item.name),
    }];
  });
}

/**
 * The command that adds one thing centered on `center`, inside `parent` when it is a frame.
 */
function addCall(item: PlacedItem, id: string, center: Point, parent: string | null): CommandCall {
  const inFrame = parent === null ? {} : { parent };
  // A picture is placed by its middle and its width; a note by its box.
  if (item.kind === "picture") {
    return {
      command: "board.image.add",
      input: {
        id,
        image: item.image,
        x: Math.round(center.x),
        y: Math.round(center.y),
        w: item.size.w,
        // The file's name is the image's name (ADR-0450); none for a name with nothing to keep.
        ...(item.name === "" ? {} : { title: item.name }),
        ...inFrame,
      },
    };
  }
  return {
    command: "board.block.add",
    input: {
      block: {
        id,
        kind: NOTE.kind,
        x: Math.round(center.x - item.size.w / 2),
        y: Math.round(center.y - item.size.h / 2),
        w: item.size.w,
        h: item.size.h,
        text: item.text,
        ...inFrame,
      },
    },
  };
}
