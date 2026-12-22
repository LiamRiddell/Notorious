/**
 * @module
 * A picture of blocks an agent asks for (#660, ADR-0142), as it crosses the Core API. The core
 * cannot paint, so it sends `board.image.request` on the board's topic, which only a window
 * showing that board follows; the window paints the blocks as Copy as image does (ADR-0098) and
 * answers with `board.image.answer`: the PNG as base64 with its size, or a refusal naming why.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Agent
 *   participant Core
 *   participant Window as Window showing the board
 *   Agent->>Core: board_clipboard_copy_image
 *   Core-->>Window: board.image.request (request, blocks, scale)
 *   Window->>Core: board.image.answer (the PNG, or a refusal)
 *   Core-->>Agent: the image, or refused
 * ```
 */
import { type InferReadonly, refine } from "@notorious/validation";
import { boolean, list, nullable, number, object, oneOf, optional, text } from "./schema.ts";
import { BOARD_ID_PATTERN, ITEM_ID_PATTERN } from "./collaboration.ts";
import { PICTURE_FILE_TYPES } from "./pictureTypes.ts";

/**
 * The longest picture an agent is answered, in characters of base64: 16 MB.
 */
export const MAX_RENDERED_IMAGE = 16 * 1024 * 1024;

/**
 * The widest or tallest picture a window paints, in pixels (selectionImage.ts, ADR-0098).
 */
export const MAX_RENDERED_SIDE = 8_192;

/**
 * A picture request's id, as the core gives it.
 */
export const IMAGE_REQUEST_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/**
 * The refusals a window may answer a picture request with: none of the blocks is on the board
 * (`missing`), the PNG is past MAX_RENDERED_IMAGE (`too_large`), or the window could not paint
 * (`invalid`, a page with no off-screen canvas).
 */
export const IMAGE_REFUSALS = Object.freeze(["missing", "too_large", "invalid"] as const);

/**
 * A request's id.
 */
const REQUEST = text({ max: 64, pattern: IMAGE_REQUEST_PATTERN });

/**
 * The most block ids one picture request names: a whole board of 10,000 blocks (ADR-0179), which
 * is more than a selection holds (MAX_LOCK_BLOCKS, what presence carries).
 */
export const MAX_PICTURE_BLOCKS = 10_000;

/**
 * The themes a picture may be painted in, whatever the screen shows (#236).
 */
export const PICTURE_THEMES = ["light", "dark"] as const;

/**
 * What a picture is painted on: the board's color, or nothing (#236).
 */
export const PICTURE_BACKGROUNDS = ["board", "transparent"] as const;

/**
 * How a picture looks, beside its blocks and its scale (#236): its theme and its background, each
 * the screen's or the board's when left out.
 */
export interface PictureLook {
  readonly theme?: (typeof PICTURE_THEMES)[number];
  readonly background?: (typeof PICTURE_BACKGROUNDS)[number];
  /**
   * Whether the comment pins are painted too (#208); never unless asked.
   */
  readonly comments?: boolean;
}

/**
 * A part of the board a picture shows, in board units: a corner within a billion of the origin
 * and sides from 1 to a million.
 */
export const PICTURE_AREA = object({
  x: number({ min: -1e9, max: 1e9 }),
  y: number({ min: -1e9, max: 1e9 }),
  w: number({ min: 1, max: 1e6 }),
  h: number({ min: 1, max: 1e6 }),
});

/**
 * What a picture request is answered with: a painted PNG (the default), a diagram's drawing as
 * SVG text (#1263), what is wrong with a Mermaid source, which names no block (#1905), or the
 * blocks themselves drawn as one SVG picture (`svg`, #1735). A `cancel` is no picture: it tells
 * the window to stop painting the request it names in `cancels`, and is answered with nothing.
 */
export const PICTURE_ANSWERS = ["png", "drawing", "check", "svg", "cancel"] as const;

/**
 * The most characters of Mermaid source a check request carries: the diagram block's own limit.
 */
export const MAX_CHECK_SOURCE = 50_000;

/**
 * What the core asks the window showing a board to paint: the request's id, the board, the
 * blocks and the scale, and whether the comment pins are painted too (#208), never unless asked.
 */
export const IMAGE_REQUEST = object({
  request: REQUEST,
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  // Empty only for a source check (`answer` check), which names no block; every other request
  // names at least one, which the window answers `missing` when none is on the board.
  blocks: list(text({ max: 64, pattern: ITEM_ID_PATTERN }), { max: MAX_PICTURE_BLOCKS }),
  scale: number({ min: 1, max: 4, whole: true }),
  /**
   * The theme the picture is painted in (#236); the one on screen when left out.
   */
  theme: optional(oneOf(PICTURE_THEMES)),
  /**
   * `transparent` leaves the board's color out, so only the blocks are painted (#236); the
   * board's color when left out.
   */
  background: optional(oneOf(PICTURE_BACKGROUNDS)),
  /**
   * Only this part of the board, in board units, painted with no room round it: a tile of a page
   * too large for one picture (#236). The blocks' own bounds when left out.
   */
  area: optional(PICTURE_AREA),
  /**
   * Whether the comment pins are painted too (#208); never unless asked.
   */
  comments: optional(boolean()),
  /**
   * Set for a board preview (#160): the window chooses the scale so the longest side is the
   * preview's size, halved this many times, and `scale` is not used.
   */
  preview: optional(number({ min: 0, max: 2, whole: true })),
  /**
   * `drawing` asks for the drawing of the one Mermaid diagram named as SVG text (#1263,
   * ADR-0334), in the theme asked, instead of a painted PNG; `scale` is not used. A PNG when left
   * out.
   */
  answer: optional(oneOf(PICTURE_ANSWERS)),
  /**
   * For `answer` cancel only (#1735): the id of the request the window stops painting; the person
   * pressed Cancel in the Export dialog. Left out otherwise.
   */
  cancels: optional(REQUEST),
  /**
   * The picture's width in pixels in place of `scale` (#1735): the window chooses the scale that
   * makes the area this wide, at most MAX_RENDERED_SIDE; `scale` is not used when it is given.
   */
  width: optional(number({ min: 1, max: MAX_RENDERED_SIDE, whole: true })),
  /**
   * The file type a painted picture is made as (#1735); a PNG when left out. A JPEG is painted on
   * the board's color whatever `background` says, since it holds no transparency.
   */
  fileType: optional(oneOf(PICTURE_FILE_TYPES)),
  /**
   * The Mermaid source a `check` answer reads (#1905, ADR-0466), at most MAX_CHECK_SOURCE
   * characters; the window never draws it onto the board.
   */
  source: optional(text({ max: MAX_CHECK_SOURCE })),
  /**
   * The only boards the reader of this picture may see (ADR-0072 addendum): a board link card
   * that points at any other is painted as hidden, with no name, no project and no preview of the
   * board. Left out for a reader who sees every board, such as the person.
   */
  visible: optional(
    list(text({ max: 26, pattern: BOARD_ID_PATTERN }), { max: MAX_PICTURE_BLOCKS }),
  ),
});

/**
 * A picture request, typed from its schema.
 */
export type ImageRequest = InferReadonly<typeof IMAGE_REQUEST>;

/**
 * A painted picture: the PNG as padded base64, its size in pixels, the scale it was painted at
 * (lower than asked when it was scaled down to fit) and whether it was scaled down.
 */
export const RENDERED_IMAGE = object({
  data: refine(
    text({ max: MAX_RENDERED_IMAGE, min: 4, pattern: /^[A-Za-z0-9+/]+={0,2}$/ }),
    (data) => data.length % 4 === 0,
    "must be base64, padded to a multiple of four characters",
  ),
  width: number({ min: 1, max: MAX_RENDERED_SIDE, whole: true }),
  height: number({ min: 1, max: MAX_RENDERED_SIDE, whole: true }),
  scale: number({ min: 0, max: MAX_RENDERED_SIDE }),
  scaledDown: boolean(),
  /**
   * The file type of `data`; a PNG when left out (#1735).
   */
  fileType: optional(oneOf(PICTURE_FILE_TYPES)),
  /**
   * The part of the board the picture shows, in board units: the blocks' bounds and the room round
   * them, which a board preview keeps so it can be put where the camera shows it (#160).
   */
  area: optional(PICTURE_AREA),
});

/**
 * A painted picture, typed from its schema.
 */
export type RenderedImage = InferReadonly<typeof RENDERED_IMAGE>;

/**
 * A diagram's drawing as the window answers it (#1263, ADR-0334): SVG text that holds no script
 * and reaches no outside address, with its natural size in CSS pixels.
 */
export const RENDERED_DRAWING = object({
  svg: text({ max: MAX_RENDERED_IMAGE, min: 5, pattern: /^\s*<svg[\s>]/ }),
  width: number({ min: 1, max: 100_000, whole: true }),
  height: number({ min: 1, max: 100_000, whole: true }),
});

/**
 * A diagram's drawing, typed from its schema.
 */
export type RenderedDrawing = InferReadonly<typeof RENDERED_DRAWING>;

/**
 * What the window found in a Mermaid source (#1905): the words for the type of diagram it opens
 * with, and each problem's words, cut short, with its line and column counted from 1, or null when
 * Mermaid names none. A source that reads has no problem.
 */
export const RENDERED_CHECK = object({
  type: text({ max: 100, min: 1 }),
  problems: list(
    object({
      message: text({ max: 500, min: 1 }),
      line: nullable(number({ min: 1, max: 1_000_000, whole: true })),
      column: nullable(number({ min: 1, max: 1_000_000, whole: true })),
    }),
    { max: 20 },
  ),
});

/**
 * A source check's answer, typed from its schema.
 */
export type RenderedCheck = InferReadonly<typeof RENDERED_CHECK>;

/**
 * The window's answer: the request it answers, and the picture or why there is none. Exactly one
 * of `image`, `drawing`, `check` and `refusal` is set; the core refuses an answer with more or
 * none. `drawing` answers a request for a diagram's drawing (#1263) and `check` a request to read
 * a source (#1905), and each is left out otherwise.
 */
export const IMAGE_ANSWER = object({
  request: REQUEST,
  image: nullable(RENDERED_IMAGE),
  drawing: optional(RENDERED_DRAWING),
  check: optional(RENDERED_CHECK),
  refusal: nullable(object({ code: oneOf(IMAGE_REFUSALS), message: text({ max: 500 }) })),
});

/**
 * The window's answer, typed from its schema.
 */
export type ImageAnswer = InferReadonly<typeof IMAGE_ANSWER>;
