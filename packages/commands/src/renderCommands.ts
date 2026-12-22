/**
 * @module
 * The commands the window showing a board answers for an agent (#660, ADR-0142): a picture of
 * blocks on that board, painted by the window as a person's Copy as image paints it (ADR-0098).
 * The core has no 2D canvas and no fonts, so it asks the window that has the board open and
 * answers with what the window sends back; with no window showing the board the agent is refused
 * `no_board`.
 *
 * The inputs here are the core's, since the core reads them before it asks a window for any
 * picture, its own exports' included. The commands an agent calls for a picture of blocks, the
 * board's PNG and its PDF are the export extras plugin's (`@notorious/plugin-export-extras`,
 * ADR-0364), and the Mermaid diagram's export is the diagrams plugin's
 * (`@notorious/plugin-diagrams`, ADR-0391); each hands its commands in.
 */
import {
  DIAGRAM_ANSWER_FORMATS,
  MAX_PICTURE_BLOCKS,
  MAX_RENDERED_SIDE,
  PICTURE_BACKGROUNDS,
  PICTURE_THEMES,
} from "@notorious/protocol";
import { PICTURE_FILE_TYPES } from "@notorious/protocol/pictureTypes";
import { FIELDS } from "./boardCommandInputs.ts";
import { refine } from "@notorious/validation";
import { MAX_MERMAID_PASTE, mermaidSourceProblem } from "@notorious/model/blocks";
import { boolean, type Infer, list, number, object, oneOf, optional, text } from "./schema.ts";

/**
 * The scales a picture is painted at: 1, 2 or 3 pixels a board unit.
 */
export const IMAGE_SCALES = Object.freeze({ min: 1, max: 4, default: 2 });

/**
 * The optional theme a picture is painted in (#236).
 */
export const IMAGE_THEME = optional(
  oneOf(PICTURE_THEMES, "light or dark, whatever the screen shows; the screen's when left out"),
);

/**
 * The optional background a picture is painted on (#236).
 */
export const IMAGE_BACKGROUND = optional(
  oneOf(
    PICTURE_BACKGROUNDS,
    "board for the board's color behind the blocks (the default; its background color when it " +
      "has one), transparent for none",
  ),
);

/**
 * The optional scale a picture is painted at.
 */
const IMAGE_SCALE = optional(
  number({
    min: IMAGE_SCALES.min,
    max: IMAGE_SCALES.max,
    whole: true,
    description: "Pixels a board unit: 1, 2 (the default), 3 or 4",
  }),
);

/**
 * The part of the board an export shows (#1735), in board units with no room round it: a corner
 * within a billion of the origin and sides from 1 to a million. A part holding none of the board's
 * blocks is refused by the core, which knows the board.
 */
export const EXPORT_AREA = optional(object(
  {
    x: FIELDS.coordinate,
    y: FIELDS.coordinate,
    w: FIELDS.size,
    h: FIELDS.size,
  },
  "Only this part of the board, in board units, with no room round it (the area a person " +
    "draws); the blocks' own bounds and 16 units round them when left out",
));

/**
 * The picture's width in pixels (#1735), at most the widest a window paints; the height follows
 * the area's shape. Named instead of `scale`, never with it.
 */
export const IMAGE_WIDTH = optional(
  number({
    min: 1,
    max: MAX_RENDERED_SIDE,
    whole: true,
    description: "The picture's width in pixels, 1 to 8,192, instead of `scale`; the height " +
      "follows the area's shape and is held to 8,192 too",
  }),
);

/**
 * The input of `board.clipboard.copy_image`: the blocks to paint (what their frames hold comes
 * with them) and the scale.
 */
export const COPY_IMAGE_BLOCKS_INPUT = object({
  blocks: list(FIELDS.block, {
    min: 1,
    max: MAX_PICTURE_BLOCKS,
    unique: true,
    description: "The blocks to paint; what their frames hold comes with them",
  }),
  scale: IMAGE_SCALE,
  theme: IMAGE_THEME,
  background: IMAGE_BACKGROUND,
  area: EXPORT_AREA,
  comments: optional(boolean("Whether to paint the comment pins too; none when left out (#208)")),
});

/**
 * The input of `board.export.image` (#563): the blocks to paint, or the whole board when left out,
 * and the scale.
 */
export const EXPORT_IMAGE_INPUT = object({
  blocks: optional(list(FIELDS.block, {
    min: 1,
    max: MAX_PICTURE_BLOCKS,
    unique: true,
    description: "The blocks to paint; what their frames hold comes with them. The whole " +
      "board when left out",
  })),
  scale: IMAGE_SCALE,
  width: IMAGE_WIDTH,
  type: optional(oneOf(
    PICTURE_FILE_TYPES,
    "png (the default) or jpg, which has no transparency and so needs the board's background",
  )),
  area: EXPORT_AREA,
  theme: IMAGE_THEME,
  background: IMAGE_BACKGROUND,
});

/**
 * The input of `board.export.pdf` (#236, #1735): `board.export.image`'s blocks, scale, area, theme
 * and background, with no file type or width, since a PDF's pages hold the pictures at their scale.
 */
export const EXPORT_PDF_INPUT = object({
  blocks: optional(list(FIELDS.block, {
    min: 1,
    max: MAX_PICTURE_BLOCKS,
    unique: true,
    description: "The blocks to paint: a page for each frame among them; the board's frames " +
      "when left out",
  })),
  scale: IMAGE_SCALE,
  area: EXPORT_AREA,
  theme: IMAGE_THEME,
  background: IMAGE_BACKGROUND,
});

/**
 * The input of `board.export.svg` (#1735, ADR-0513): the blocks to draw, or the whole board, an
 * optional area, and the theme and background. It has no scale: an SVG has none.
 */
export const EXPORT_SVG_INPUT = object({
  blocks: optional(list(FIELDS.block, {
    min: 1,
    max: MAX_PICTURE_BLOCKS,
    unique: true,
    description: "The blocks to draw; what their frames hold comes with them. The whole board " +
      "when left out",
  })),
  area: EXPORT_AREA,
  theme: IMAGE_THEME,
  background: IMAGE_BACKGROUND,
});

/**
 * The input of `board.mermaid.export` (#1263): one Mermaid diagram, the format to answer it in,
 * and for SVG and PNG the theme it is drawn in, for PNG its scale and background.
 */
export const EXPORT_DIAGRAM_INPUT = object({
  block: FIELDS.block,
  format: oneOf(
    DIAGRAM_ANSWER_FORMATS,
    "svg for its drawing as SVG text, png for a picture of its card, mmd for its source",
  ),
  scale: IMAGE_SCALE,
  theme: IMAGE_THEME,
  background: IMAGE_BACKGROUND,
});

/**
 * The input of `board.mermaid.check` (#1905, ADR-0466): the Mermaid source to read, at most 50,000
 * characters. A source that is empty, past the limit or holds a script tag, a `javascript:` address
 * or an event attribute is refused by name before any window is asked.
 */
export const CHECK_DIAGRAM_INPUT = object({
  source: refine(
    text({
      max: MAX_MERMAID_PASTE + 1,
      description: "The Mermaid source to check, at most 50,000 characters, as a diagram's text " +
        "is written; nothing is placed on the board",
    }),
    (source) => mermaidSourceProblem(source) === null,
    "must be a Mermaid source of 1 to 50,000 characters holding no script tag, javascript: " +
      "address or event attribute",
  ),
});

/**
 * What `board.mermaid.check` reads.
 */
export type CheckDiagramInput = Infer<typeof CHECK_DIAGRAM_INPUT>;

/**
 * What `board.mermaid.export` reads.
 */
export type ExportDiagramInput = Infer<typeof EXPORT_DIAGRAM_INPUT>;

/**
 * What `board.export.pdf` reads.
 */
export type ExportPdfInput = Infer<typeof EXPORT_PDF_INPUT>;

/**
 * What `board.export.svg` reads.
 */
export type ExportSvgInput = Infer<typeof EXPORT_SVG_INPUT>;

/**
 * What `board.export.image` reads.
 */
export type ExportImageInput = Infer<typeof EXPORT_IMAGE_INPUT>;

/**
 * What `board.clipboard.copy_image` reads.
 */
export type CopyImageBlocksInput = Infer<typeof COPY_IMAGE_BLOCKS_INPUT>;
