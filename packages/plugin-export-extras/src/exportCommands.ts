/**
 * @module
 * The export extras plugin's commands (#236, #563, #660, ADR-0142, ADR-0362): a picture of blocks
 * for an agent, the board's PNG and its PDF, which the window showing the board paints and the
 * core answers, and the person's Copy as image. They are data only, read by the core, its MCP
 * gateway and the page alike, so this file imports nothing but the command interface. The inputs
 * the render commands read are the core's (`@notorious/commands`), since the core reads them
 * before it asks a window for any picture, its own exports' included.
 */
import {
  type CommandPlugin,
  COPY_IMAGE_BLOCKS_INPUT,
  EXPORT_IMAGE_INPUT,
  EXPORT_PDF_INPUT,
  EXPORT_SVG_INPUT,
  type KeyBinding,
  object,
  oneOf,
  optional,
  type RenderCommand,
  type ViewCommand,
} from "@notorious/commands";

/**
 * The input of `app.selection.copy_image`: the theme the image is painted in (#130), the one on
 * screen when left out.
 */
export const COPY_IMAGE_INPUT = object({
  theme: optional(
    oneOf(["light", "dark", "current"] as const, "The theme the image is painted in"),
  ),
});

/**
 * The render commands: each answers a picture the window showing the board paints.
 */
export const RENDER_EXTRAS: readonly RenderCommand[] = Object.freeze([
  {
    kind: "render",
    name: "board.clipboard.copy_image",
    title: "Copy blocks as an image",
    description: "Answers a PNG picture of the blocks named, what their frames hold included, " +
      "and the connectors whose two ends are both in it, as the person's Copy as image paints " +
      "it. The window showing the board paints it: with no window showing the board this is " +
      "refused no_board. A picture wider or taller than 8,192 pixels is scaled down to fit, " +
      "which the answer says; one still larger than 16 MB after two repaints at a smaller scale is refused too_large.",
    effect: "read",
    input: COPY_IMAGE_BLOCKS_INPUT,
  },
  {
    kind: "render",
    name: "board.export.image",
    title: "Export the board as an image",
    description: "Answers the PNG a person's Export board saves as a picture: the blocks named, " +
      "or the whole board when none are, what their frames hold and the connectors between them " +
      "included, painted by the window showing the board. It writes no file: a person chooses " +
      "the folder. With `area` only that part of the board is painted, as a person draws it; " +
      "with `width` the picture is that many pixels wide in place of `scale` (never both); with " +
      "`type` jpg it is a JPEG, painted on the board's color (a transparent background is " +
      "refused invalid). With no window showing the board this is refused no_board; a picture " +
      "wider or taller than 8,192 pixels is scaled down to fit, which the answer says; one " +
      "larger than 16 MB after two repaints at a smaller scale (the answer says it was scaled " +
      "down) is refused too_large; more than 10,000 top level blocks are refused invalid; an " +
      "area that holds none of the board's blocks is refused missing.",
    effect: "read",
    input: EXPORT_IMAGE_INPUT,
  },
  {
    kind: "render",
    name: "board.export.svg",
    title: "Export the board as an SVG picture",
    description: "Answers the SVG a person's Export board saves as an SVG picture (#1735): the " +
      "blocks named, or the whole board when none are, with `area` only that part, drawn by " +
      "the window showing the board with the same painter as the PNG, so shapes, lines, " +
      "drawings and text stay vector and pictures are embedded as images. The text keeps its " +
      "font names, so a viewer without the fonts shows another face. It writes no file: a " +
      "person chooses the folder. With no window showing the board this is refused no_board; " +
      "an SVG past 16 MB is refused too_large; more than 10,000 top level blocks are refused " +
      "invalid; an area that holds none of the board's blocks is refused missing.",
    effect: "read",
    input: EXPORT_SVG_INPUT,
  },
  {
    kind: "render",
    name: "board.export.pdf",
    title: "Export frames as a PDF",
    description: "Answers the PDF a person's Export board saves (#236): a page for each frame " +
      "among the blocks named, in the board's order of frames, the rest of them on one page; " +
      "with none named, a page for each frame on the board, or one page of the board when it " +
      "has no frame. Each page is the picture the window showing the board paints, what its " +
      "frame holds included, hidden content too. It writes no file: a person chooses the " +
      "folder. With no window showing the board this is refused no_board; a page wider or " +
      "taller than 8,192 pixels is scaled down to fit, which the answer counts; more than 500 " +
      "pages, or a PDF past 16 MB, is refused too_large. With `area` one page shows that part " +
      "of the board.",
    effect: "read",
    input: EXPORT_PDF_INPUT,
  },
]);

/**
 * Copy as image's key, kept from the webview's inspector whatever has the focus.
 */
const COPY_IMAGE_KEY: KeyBinding = Object.freeze({ keys: "Ctrl+Shift+C", when: "always" });

/**
 * `app.selection.copy_image`, the person's Copy as image (#197), a view command the window runs.
 */
export const COPY_IMAGE_VIEW: ViewCommand = Object.freeze({
  kind: "view",
  name: "app.selection.copy_image",
  title: "Copy as image",
  description: "Copies a PNG of the selection to the system clipboard: its bounds and 16 units " +
    "round them at twice the board's scale, on the board's color, at most 8,192 pixels on its " +
    "longest side, in the theme on screen, or in light or dark with `theme`. With nothing " +
    "selected it says to select items first; while an edit is open it does nothing, and the key " +
    "is still kept from the webview's inspector.",
  effect: "write",
  input: COPY_IMAGE_INPUT,
  keys: Object.freeze([COPY_IMAGE_KEY]),
});

/**
 * What the export extras plugin hands the command registry of every process (ADR-0364).
 */
export const EXPORT_EXTRAS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "exportExtras",
  commands: Object.freeze([...RENDER_EXTRAS, COPY_IMAGE_VIEW]),
});
