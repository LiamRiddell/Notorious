/**
 * @module
 * The stamp block kind (#1310, ADR-0330): a small round mark from a fixed set (a thumbs up or
 * down, a +1, a check, a cross, a heart, a star, a question or an exclamation mark, or a number
 * from 1 to 9) placed anywhere on the board, over a card or on the empty board, as the reference
 * whiteboard's stamp tool places one. It holds no text and never turns; which stamp it is lives in
 * its style (`style.stamp`), so `board.block.style` changes it and Select similar groups stamps by
 * it. Who placed it is the block's `created` stamp, which the collaboration server writes
 * (ADR-0226).
 *
 * It is written to JSON Canvas as a `text` node holding its emoji, in its tone, with its kind and
 * style under `notorious`; to Markdown as a list item of its emoji and its words with who placed
 * it, `Thumbs up (by Ana)` after a thumbs up, in a "Stamps" file; and to CSV as a row with its
 * name, its emoji and who placed it. The image export draws it from the canvas's drawing.
 *
 * The definition is the stamps plugin's (#1590, ADR-0368): data and pure functions with no I/O,
 * handed to the model in every process that reads a board through `STAMPS_MODEL`
 * (`stampsModel.ts`), which the app joins before anything reads a block. A process composed
 * without it keeps a stored stamp byte for byte as a kind it does not know.
 *
 * ```mermaid
 * flowchart LR
 *   STYLE["style.stamp: thumbs_up"] --> FACE["STAMP_FACES: emoji, words, tone"]
 *   CREATED["created: who placed it"] --> EXPORTS
 *   FACE --> DRAWN["Canvas and card: a disc with its mark"]
 *   FACE --> EXPORTS["Markdown, CSV, JSON Canvas: its emoji"]
 * ```
 */
import { type Stamp, STAMPS } from "@notorious/protocol";
import {
  authorExportName,
  type Block,
  canvasKind,
  canvasNodeStyle,
  defineBlock,
  readStyle,
  type Size,
  type StyleDeclarations,
} from "@notorious/model/blocks";

export { type Stamp, STAMPS } from "@notorious/protocol";

/**
 * The stamp's nouns.
 */
export const STAMP_NOUN = Object.freeze({
  bare: "stamp",
  indefinite: "a stamp",
  plural: "stamps",
});

/**
 * How a stamp's mark is drawn: as its emoji on a disc of the card's color ringed in its tone, or
 * as a short label in white on a disc of its tone (a +1, a number), as the reference whiteboard
 * draws its numbers.
 */
export type StampDrawn = "emoji" | "label";

/**
 * One stamp's face: the emoji every export writes, the mark drawn on the board, how it is drawn,
 * its English words for the exports, and its tone as `#rrggbb`, the same in both themes.
 */
export interface StampFace {
  readonly emoji: string;
  readonly mark: string;
  readonly drawn: StampDrawn;
  readonly words: string;
  readonly tone: string;
}

/**
 * The tones the stamps are drawn in: a vote's gold, a check's green, a cross's and a heart's reds,
 * a question's violet, an exclamation's orange and a count's blue.
 */
const TONES = Object.freeze({
  gold: "#f5b400",
  green: "#1f9d55",
  red: "#e03e3e",
  rose: "#e8456b",
  violet: "#7b61ff",
  orange: "#f08c00",
  blue: "#2d6cdf",
});

/**
 * An emoji stamp's face.
 */
function emojiFace(emoji: string, words: string, tone: string): StampFace {
  return Object.freeze({ emoji, mark: emoji, drawn: "emoji", words, tone });
}

/**
 * A numbered stamp's face: the number drawn in white on blue, and written as its keycap emoji.
 */
function numberFace(digit: number): StampFace {
  const mark = String(digit);
  return Object.freeze({
    emoji: `${mark}\uFE0F\u20E3`,
    mark,
    drawn: "label",
    words: `Number ${mark}`,
    tone: TONES.blue,
  });
}

/**
 * Every stamp's face, by name. Read through `stampFace`, which takes any value, never by a
 * property read on a name from outside.
 */
export const STAMP_FACES: { readonly [Name in Stamp]: StampFace } = Object.freeze({
  thumbs_up: emojiFace("\u{1F44D}", "Thumbs up", TONES.gold),
  thumbs_down: emojiFace("\u{1F44E}", "Thumbs down", TONES.gold),
  plus_one: Object.freeze({
    emoji: "+1",
    mark: "+1",
    drawn: "label",
    words: "Plus one",
    tone: TONES.blue,
  }),
  check: emojiFace("\u2705", "Check", TONES.green),
  cross: emojiFace("\u274C", "Cross", TONES.red),
  heart: emojiFace("\u2764\uFE0F", "Heart", TONES.rose),
  star: emojiFace("\u2B50", "Star", TONES.gold),
  question: emojiFace("\u2753", "Question", TONES.violet),
  exclamation: emojiFace("\u2757", "Exclamation", TONES.orange),
  number_1: numberFace(1),
  number_2: numberFace(2),
  number_3: numberFace(3),
  number_4: numberFace(4),
  number_5: numberFace(5),
  number_6: numberFace(6),
  number_7: numberFace(7),
  number_8: numberFace(8),
  number_9: numberFace(9),
});

/**
 * The stamps by name, for names from outside: a `Map`, so `__proto__`, `constructor` or a name
 * with a look-alike letter finds nothing.
 */
const FACES_BY_NAME: ReadonlyMap<string, StampFace> = new Map(
  STAMPS.map((name) => [name, STAMP_FACES[name]]),
);

/**
 * The stamp a new stamp block is, and the one a stored name this build does not know reads as.
 */
export const DEFAULT_STAMP: Stamp = "thumbs_up";

/**
 * Whether a value names a stamp: one of `STAMPS` exactly, never an emoji or a look-alike.
 */
export function isStamp(value: unknown): value is Stamp {
  return typeof value === "string" && FACES_BY_NAME.has(value);
}

/**
 * The face of a stamp named by any value: its own for a stamp's name, the default's for anything
 * else.
 */
export function stampFace(name: unknown): StampFace {
  return (typeof name === "string" ? FACES_BY_NAME.get(name) : undefined) ??
    STAMP_FACES[DEFAULT_STAMP];
}

/**
 * The share of a stamp's disc, across, its mark's type size takes, the same on the canvas, on the
 * card and in an image: an emoji fills a little more of it than a label of two figures can.
 */
export function stampMarkShare(face: Pick<StampFace, "drawn" | "mark">): number {
  if (face.drawn === "emoji") return 0.56;
  return face.mark.length > 1 ? 0.44 : 0.52;
}

/**
 * The stamp's style: which stamp it is, a thumbs up unless chosen. It takes no fill, border or
 * text: its tone is its stamp's.
 */
const STAMP_STYLE: StyleDeclarations = Object.freeze<StyleDeclarations>({
  stamp: { type: "choice", group: "block", choices: STAMPS, default: DEFAULT_STAMP },
});

/**
 * The stamp a block is: its stored stamp read through the kind's declaration, so a name this build
 * does not know, or one a hostile writer left, reads as the default and is never rewritten.
 */
export function stampOf(block: Pick<Block, "style">): Stamp {
  return readStyle({ style: STAMP_STYLE, noun: STAMP_NOUN }, block.style).stamp ?? DEFAULT_STAMP;
}

/**
 * The size a stamp is placed at and goes back to with Scale to original size (#78): a small
 * square, as the reference whiteboard's stamps are.
 */
export const STAMP_SIZE: Size = Object.freeze({ w: 48, h: 48 });

/**
 * The Markdown section a board's stamps are written under.
 */
export const STAMPS_SECTION = "Stamps";

/**
 * A stamp's Markdown line: its emoji and words, and who placed it when the board knows, the name
 * with what Markdown would read as markup escaped.
 */
export function stampMarkdown(block: Pick<Block, "style" | "created">): string {
  const face = stampFace(stampOf(block));
  const name = authorExportName(block.created);
  const escaped = name.replace(/[\\[\]<>*_`]/g, (char) => `\\${char}`);
  return `- ${face.emoji} ${face.words}${name === "" ? "" : ` (by ${escaped})`}`;
}

/**
 * The stamp's definition.
 */
export const STAMP = defineBlock({
  kind: "stamp",
  noun: STAMP_NOUN,
  defaultSize: STAMP_SIZE,
  minimumSize: { w: 16, h: 16 },
  resize: "keep-ratio",
  layer: "card",
  marquee: "touch",
  fields: { title: "none", body: false, collapsible: false, target: false, stamp: true },
  style: STAMP_STYLE,
  canContain: false,
  rotatable: false,
  flips: false,
  originalSize: () => STAMP_SIZE,
  solve: false,
  defaultTitle: () => "",
  // Its row of the interaction model (design specification §4.23.21, ADR-0417).
  interaction: Object.freeze({
    textInPlace: "none",
    typing: "none",
    activation: "nothing",
    onCreate: "select",
    drawToAdd: "none",
    dots: "hover",
    handles: "all",
    kindRows: Object.freeze([]),
  }),
  formats: {
    jsonCanvas: {
      // Every tool shows its emoji in its tone; Notorious reads its kind and stamp back.
      write: (block) => ({
        type: "text",
        text: stampFace(stampOf(block)).emoji,
        color: stampFace(stampOf(block)).tone,
        notorious: { kind: "stamp", style: { stamp: stampOf(block) } },
      }),
      read: (node, place) =>
        node.type === "text" && canvasKind(node, undefined) === "stamp"
          ? {
            ...place,
            kind: "stamp",
            ...canvasNodeStyle(node, { style: STAMP_STYLE, noun: STAMP_NOUN }),
          }
          : null,
    },
    markdown: { section: STAMPS_SECTION, entry: (block) => stampMarkdown(block) },
    csv: {
      columns: ["stamp", "emoji", "placed_by"],
      row: (block) => {
        const stamp = stampOf(block);
        return [stamp, stampFace(stamp).emoji, authorExportName(block.created)];
      },
    },
  },
});
