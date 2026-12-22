/**
 * @module
 * A board's preview picture as it travels (#160, ADR-0264): a small PNG of the whole board that
 * the page paints when the board has settled and the core keeps in this device's app data folder,
 * so the next open can show it within 100 ms, before the board's first block is on the canvas.
 * The page saves one with `app.board.preview.save` and reads it back with
 * `app.board.preview.read`. It is the device's own cache, rebuilt by opening the board, never in
 * the vault and never synced.
 *
 * ```mermaid
 * flowchart LR
 *   SETTLED["Board quiet, fully loaded"] -->|"app.board.preview.save"| CORE["App data: previews/vault/board.look"]
 *   CORE -->|"app.board.preview.read"| OPEN["Next open: image under the Loading pill"]
 * ```
 */
import {
  boolean,
  type InferReadonly,
  nullable,
  number,
  object,
  oneOf,
  refine,
  text,
} from "@notorious/validation";

/**
 * The longest side a preview may have, in pixels. The page paints at 640; the limit leaves room
 * for a denser screen and refuses anything that is not a small picture.
 */
export const MAX_PREVIEW_SIDE = 1_024;

/**
 * The most bytes one preview file may hold.
 */
export const MAX_PREVIEW_BYTES = 512 * 1024;

/**
 * The longest a preview's bytes are as base64.
 */
export const MAX_PREVIEW_BASE64 = Math.ceil(MAX_PREVIEW_BYTES / 3) * 4;

/**
 * The looks a preview is painted in: the colors of the theme on screen. A board keeps one
 * picture for each, so the theme the person is in never opens on the other's colors.
 */
export const PREVIEW_LOOKS = Object.freeze(["light", "dark"] as const);

/**
 * One of the looks a preview is painted in.
 */
export type PreviewLook = (typeof PREVIEW_LOOKS)[number];

/**
 * A preview's look.
 */
export const PREVIEW_LOOK = oneOf(PREVIEW_LOOKS);

/**
 * A preview's bytes as base64, as they cross between the page and the core.
 */
export const PREVIEW_DATA = refine(
  text({
    min: 4,
    max: MAX_PREVIEW_BASE64,
    pattern: /^[A-Za-z0-9+/]+={0,2}$/,
    description: "The preview PNG's bytes in base64, at most 512 KB",
  }),
  (data) => data.length % 4 === 0,
  "must be base64, padded to a multiple of four characters",
);

/**
 * The board rectangle a preview shows, in board units: where its top left corner is and how far
 * it reaches.
 */
export const PREVIEW_AREA = object({
  x: number({ min: -1e9, max: 1e9, description: "Board units from the origin" }),
  y: number({ min: -1e9, max: 1e9, description: "Board units from the origin" }),
  w: number({ min: 1e-6, max: 4e9, description: "Board units across" }),
  h: number({ min: 1e-6, max: 4e9, description: "Board units down" }),
});

/**
 * A picture side in pixels.
 */
const PREVIEW_SIDE = number({ min: 1, max: MAX_PREVIEW_SIDE, whole: true });

/**
 * A change counter: how many changes a board had when the preview was painted.
 */
const PREVIEW_SEQ = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * What the page saves (`app.board.preview.save`), beside the board's id.
 */
export const BOARD_PREVIEW_FIELDS = {
  look: PREVIEW_LOOK,
  seq: PREVIEW_SEQ,
  area: PREVIEW_AREA,
  width: PREVIEW_SIDE,
  height: PREVIEW_SIDE,
  data: PREVIEW_DATA,
} as const;

/**
 * A preview as `app.board.preview.read` answers it: the picture, its size in pixels, the board
 * rectangle it shows, the look it was painted in and the change counter it was painted at. The
 * core has checked the picture's bytes against these before it answers.
 */
export const BOARD_PREVIEW = object({ ...BOARD_PREVIEW_FIELDS });

/**
 * A preview, typed from `BOARD_PREVIEW`.
 */
export type BoardPreviewView = InferReadonly<typeof BOARD_PREVIEW>;

/**
 * What `app.board.preview.read` answers: the preview this device kept for the board in the look
 * asked for, or null when it has none or what it kept did not pass its checks.
 */
export const BOARD_PREVIEW_READ = object({ preview: nullable(BOARD_PREVIEW) });

/**
 * What `app.board.preview.save` answers: whether the preview was kept. A board the open vault
 * does not hold, a picture that is not the PNG its fields say, a preview older than the one kept
 * and a disk that cannot be written are not.
 */
export const BOARD_PREVIEW_SAVED = object({ saved: boolean() });

/**
 * What `app.board.preview.paint` answers: whether the board was put among those the core paints a
 * preview of in the background (ADR-0280). False for a board the shown vault does not hold, a
 * vault with no render window, or when the session's limit is reached.
 */
export const BOARD_PREVIEW_QUEUED = object({ queued: boolean() });
