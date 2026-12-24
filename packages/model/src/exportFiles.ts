/**
 * @module
 *
 * The board an export reads, the files it adds beside the board, and the safe names the files are written under.
 */
import {
  type CommentThreadView,
  DEFAULT_LAYER,
  DEFAULT_LAYER_ID,
  isDeviceName,
  isPictureAsset,
  type Layer,
  type Tag,
} from "@notorious/protocol";
import type { Connector } from "./boardTypes.ts";
import type { Block } from "./blocks/block.ts";
import { type ExportLineResult } from "./blocks/exportParts.ts";
import { blockDefinition } from "./blocks/registry.ts";
import { IMAGE_FOLDER } from "./blocks/picture.ts";
import { ROW_FILE_FOLDER } from "./blocks/tableLayout.ts";
import { drawOrder } from "./blocks/stackOrder.ts";
import { layerRanks } from "./boardLayers.ts";
import { type ExportLinks } from "./blocks/links.ts";
import { EXPORT_PATH_SEPARATOR } from "./exportCollection.ts";

/**
 * A board as the export reads it.
 */
export interface ExportBoard {
  readonly name: string;
  readonly blocks: readonly Block[];
  /**
   * The whole board's blocks by id, when `blocks` is only a part of it (`selectedForExport`), so a
   * card still knows the frames around it that are not written. Left out, `blocks` is the board.
   */
  readonly holders?: ReadonlyMap<string, Block>;
  readonly connectors: readonly Connector[];
  /**
   * Each note's results by block id.
   */
  readonly results: ReadonlyMap<string, readonly ExportLineResult[]>;
  /**
   * The board's document id, which the board links of a project or vault export name it by.
   */
  readonly id?: string;
  /**
   * What each board link's target stands for in this export (links.ts); without it every link is
   * written as not found.
   */
  readonly links?: ExportLinks;
  /**
   * The file a pointing block's content was written as (#1676), as this board's files name it: from
   * the export's own folder in JSON Canvas, from the board's folder in Markdown. Null, or left out,
   * for a block whose content was not written.
   */
  readonly content?: (block: string) => string | null;
  /**
   * The board's tags (ADR-0123), which name the ids its blocks carry; without them no block is
   * written with tags.
   */
  readonly tags?: readonly Tag[];
  /**
   * The board's layers from the bottom up (ADR-0134), which name the ids its blocks name; without
   * them every block is on Default.
   */
  readonly layers?: readonly Layer[];
  /**
   * The board's comment threads (ADR-0192), written into JSON Canvas and quoted in Markdown.
   */
  readonly comments?: readonly CommentThreadView[];
}

/**
 * The board's blocks in the order they draw (ADR-0134): layer by layer from the bottom, each by
 * the frame rule and its stacking keys.
 */
export function stackedBlocks(board: ExportBoard, layered: ReadonlyMap<string, Layer>): Block[] {
  const ranks = layerRanks(board.layers ?? [DEFAULT_LAYER]);
  const rankOf = (id: string) => ranks.get(layered.get(id)?.id ?? DEFAULT_LAYER_ID) ?? 0;
  const byId = new Map(board.blocks.map((block) => [block.id, block]));
  return drawOrder(board.blocks, rankOf).flatMap((id) => {
    const block = byId.get(id);
    return block === undefined ? [] : [block];
  });
}

/**
 * One file of an export: its name in the destination folder and its text; or, for an image's
 * original (ADR-0117), the blob it is copied from, which the core reads from the vault, its text
 * empty.
 */
export interface ExportFile {
  readonly name: string;
  readonly text: string;
  readonly asset?: string;
}

/**
 * The pictures a board's images show and its tables' rows hold, each once, in the order the board
 * holds them.
 */
export function picturesOf(blocks: readonly Block[]): string[] {
  const assets = new Set<string>();
  for (const block of blocks) {
    if (block.image !== undefined && blockDefinition(block.kind)?.fields.image === true) {
      assets.add(block.image.asset);
    }
    // A table's pictures go with it, so its covers and attached pictures leave too (ADR-0331).
    for (const row of block.table?.rows ?? []) {
      for (const file of row.files ?? []) {
        if (isPictureAsset(file.asset)) assets.add(file.asset);
      }
    }
  }
  return [...assets];
}

/**
 * The files a board's tables' rows hold that are not pictures, each once, in the order the board
 * holds them (#1411): what an export writes in `files/` beside the tables.
 */
export function rowFilesOf(blocks: readonly Block[]): string[] {
  const assets = new Set<string>();
  for (const block of blocks) {
    for (const row of block.table?.rows ?? []) {
      for (const file of row.files ?? []) {
        if (!isPictureAsset(file.asset)) assets.add(file.asset);
      }
    }
  }
  return [...assets];
}

/**
 * The export's copies of `blocks`' pictures and their tables' files in `folder` (empty for the
 * export's own folder): one file each, `images/<blob>` for a picture and `files/<blob>` for any
 * other file, where the image's JSON Canvas node and the Markdown links point.
 */
export function pictureFiles(blocks: readonly Block[], folder: string): ExportFile[] {
  const prefix = folder === "" ? "" : `${folder}${EXPORT_PATH_SEPARATOR}`;
  const copy = (place: string) => (asset: string): ExportFile => ({
    name: `${prefix}${place}${EXPORT_PATH_SEPARATOR}${asset}`,
    text: "",
    asset,
  });
  return [
    ...picturesOf(blocks).map(copy(IMAGE_FOLDER)),
    ...rowFilesOf(blocks).map(copy(ROW_FILE_FOLDER)),
  ];
}

/**
 * The longest file name an export writes, before its extension.
 */
export const MAX_FILE_STEM = 100;

/**
 * Control characters, zero-width characters and the bidirectional controls that can disguise a
 * name (`evil` then a right-to-left override then `gnp.exe`), as code point ranges.
 */
const INVISIBLE_RANGES: readonly (readonly [number, number])[] = [
  [0x0, 0x1f],
  [0x7f, 0x9f],
  [0x200b, 0x200f],
  [0x202a, 0x202e],
  [0x2066, 0x2069],
  [0xfeff, 0xfeff],
];

/**
 * Every character in INVISIBLE_RANGES.
 */
const INVISIBLE = new RegExp(
  `[${
    INVISIBLE_RANGES.map(([first, last]) =>
      `${String.fromCodePoint(first)}-${String.fromCodePoint(last)}`
    ).join("")
  }]`,
  "g",
);

/**
 * A name the export had to change so every system accepts it (#1381): the board's, note's,
 * project's or template's name as it is (`from`, its hidden characters shown as U+FFFD and cut to
 * MAX_RENAMED_FROM characters) and the file or folder name it was written under (`to`). Numbering
 * a name taken twice is not a change of this kind.
 */
export interface ExportRename {
  readonly from: string;
  readonly to: string;
}

/**
 * The most characters of a renamed name the done line shows.
 */
export const MAX_RENAMED_FROM = 120;

/**
 * `name` as the done line may show it: hidden and control characters, which could disguise it, as
 * U+FFFD, and cut to MAX_RENAMED_FROM characters, never through a pair.
 */
export function shownName(name: string): string {
  const shown = name.toWellFormed().replace(INVISIBLE, "\uFFFD");
  const cut = [...shown].slice(0, MAX_RENAMED_FROM).join("");
  return cut.length < shown.length ? `${cut}\u2026` : cut;
}

/**
 * The most characters of a card's first words a file is named by.
 */
const MAX_NAME_WORDS = 40;

/**
 * The marks a line opens with, its spaces already single: a heading's, a quote's or a list item's
 * with its task box. A mark counts only with a space after it, or alone on its line, so `-12%` and
 * `#1` stay whole.
 */
const OPENING_MARKS = /^(?:(?:#{1,6}|>+|[-*+](?: \[[ xX]\])?)(?: |$))+/;

/**
 * A Markdown link or picture, its words the one group.
 */
const LINK = /!?\[([^[\]]+)\]\((?:[^()\s]|\([^()\s]*\))*(?: "[^"]*")?\)/g;

/**
 * A line with no words: nothing, or marks alone, such as a rule.
 */
const MARKS_ALONE = /^[ #>*+=_-]*$/;

/**
 * The words of one line of a card, without its opening marks and its links' addresses; empty when
 * it has none.
 */
function wordsOfLine(line: string): string {
  const words = line.replace(/\s+/g, " ").trim()
    .replace(OPENING_MARKS, "").replace(LINK, "$1").trim();
  return MARKS_ALONE.test(words) ? "" : words;
}

/**
 * What a card with no title is named by: the words of the first line of its text that has any
 * (`wordsOfLine`), cut to `MAX_NAME_WORDS` characters at a word's end where it can be, never
 * through a character. Empty when the text has no words, which `safeFileName` then calls Untitled.
 */
export function firstWords(text: string): string {
  let line = "";
  for (const candidate of text.split("\n")) {
    line = wordsOfLine(candidate);
    if (line !== "") break;
  }
  const letters = [...line];
  if (letters.length <= MAX_NAME_WORDS) return line;
  const cut = letters.slice(0, MAX_NAME_WORDS).join("");
  // A cut inside a word goes back to the last space, unless that leaves almost nothing.
  const space = cut.lastIndexOf(" ");
  return (space > MAX_NAME_WORDS / 2 ? cut.slice(0, space) : cut).trimEnd();
}

/**
 * The next number to try for a name given out before, by the set of names it was given out from. A
 * board of thousands of untitled cards asks for the same name thousands of times, and counting up
 * from 2 for each held the core's thread for seconds. Names are only ever added to a set, so a
 * number passed once is never free again.
 */
const NEXT_NUMBERS: WeakMap<ReadonlySet<string>, Map<string, number>> = new WeakMap();

/**
 * `stem` with `extension`, or the first of `stem (2)`, `stem (3)` and on that is not one of
 * `taken`, compared without case.
 */
function freeName(stem: string, extension: string, taken: ReadonlySet<string>): string {
  const plain = `${stem}${extension}`;
  const key = plain.toLowerCase();
  if (!taken.has(key)) return plain;
  const numbers = NEXT_NUMBERS.get(taken) ?? new Map<string, number>();
  NEXT_NUMBERS.set(taken, numbers);
  let number = numbers.get(key) ?? 2;
  let candidate = `${stem} (${number})${extension}`;
  while (taken.has(candidate.toLowerCase())) {
    number += 1;
    candidate = `${stem} (${number})${extension}`;
  }
  numbers.set(key, number + 1);
  return candidate;
}

/**
 * A file name Windows, macOS and Linux all accept, made from `name` with `extension`, and not
 * one of `taken` (compared without case, as Windows does): characters a name may not hold
 * become spaces, control and invisible characters go, leading and trailing dots and spaces go, a
 * device name gets an underscore, a long name is cut, and a taken one gets " (2)", " (3)" and on.
 * A name changed so a system accepts it is told to `renamed` (#1381); one only cut short,
 * numbered, or blank and so named Untitled is not.
 */
export function safeFileName(
  name: string,
  extension: string,
  taken: Set<string>,
  renamed?: ExportRename[],
): string {
  // A broken character (a lone surrogate) cannot be a file name on any system: it becomes U+FFFD.
  const given = name.toWellFormed().normalize("NFC");
  const cleaned = given
    // Invisible and control characters, and the bidirectional controls that disguise names.
    .replace(INVISIBLE, "")
    .replace(/[<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    // A leading dot hides a file on macOS and Linux; a trailing one Windows drops.
    .replace(/^[. ]+/, "")
    .replace(/[. ]+$/, "");
  // Cut at the limit in UTF-16 units, which the export worker also counts (200 with the extension),
  // but never through an emoji: a pair cut in half is dropped whole.
  const cut = cleaned.slice(0, MAX_FILE_STEM);
  // The cut may leave a dot or space last, which Windows drops and the export worker refuses.
  let stem = (cut.isWellFormed() ? cut : cut.slice(0, -1)).replace(/[. ]+$/, "");
  if (stem === "" || /^\.+$/.test(stem)) stem = "Untitled";
  // A name Windows keeps for a device, whatever follows its first dot (#799).
  const device = isDeviceName(stem);
  if (device) stem = `_${stem}`;
  const candidate = freeName(stem, extension, taken);
  taken.add(candidate.toLowerCase());
  // A name a system would refuse is told; one only cut short, numbered or left blank is not.
  if (renamed !== undefined && given.trim() !== "" && (device || cleaned !== given)) {
    renamed.push({ from: shownName(name), to: candidate });
  }
  return candidate;
}
