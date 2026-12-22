/**
 * @module
 * What the page knows of an image's picture (#176, ADR-0117), as the scene and the card layer draw
 * it. The board holds only the picture's blob name; the page reads the file from the vault through
 * the core, decodes a small copy off the main thread for the canvas, and makes a `blob:` address
 * the close-up card shows the original from. Until then the image is a placeholder of its size.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["image.read: the file, base64"] --> PAGE["Page: blob: address and a decoded copy"]
 *   PAGE --> SCENE["Scene: a texture from the copy"]
 *   PAGE --> CARD["Card layer: an img of the original"]
 * ```
 */

/**
 * Where a picture stands on this device: being read and decoded, shown, not in this vault yet
 * (a collaborator's picture still on its way), or not a picture the webview can show.
 */
export type PictureState = "loading" | "ready" | "missing" | "failed";

/**
 * The longest side of the copy the canvas draws a picture from, in pixels: a copy each picture
 * holds once, small enough that 500 pictures on a board fit in memory, large enough for the middle
 * level of detail, where a picture is at most 35 percent of its size. Close up the card layer
 * shows the original.
 */
export const PICTURE_COPY_SIDE = 512;

/**
 * A decoded picture the canvas makes a texture from.
 */
export type PictureBitmap = ImageBitmap;

/**
 * What an image shows of its picture: where it stands, the copy the canvas draws (null until
 * decoded), the address the card shows the original from (null until made), and the picture's
 * average color as 0xRRGGBB, its tile far out (null until known). One object per picture for as
 * long as nothing about it changes, so an image is drawn again only when its picture is.
 */
export interface ScenePicture {
  readonly state: PictureState;
  readonly bitmap: PictureBitmap | null;
  readonly url: string | null;
  readonly color: number | null;
  /**
   * Why a picture the page makes cannot be shown, when the page knows: a Mermaid diagram's source
   * that Mermaid cannot draw, in Mermaid's words, and the line and column it is on (#1263,
   * #1412). On a ready picture, the drawing is the diagram's last good one and the problem is
   * its source's now (the drawing stays on the board while the source cannot be drawn). Left
   * out for every other picture.
   */
  readonly problem?: {
    readonly message: string;
    readonly line: number | null;
    readonly column?: number | null;
  };
}

/**
 * The pictures a table's rows show as their covers (#1411), by the blob holding each.
 */
export type TableCovers = ReadonlyMap<string, ScenePicture>;

/**
 * The look of a picture being read.
 */
export const LOADING_PICTURE: ScenePicture = Object.freeze({
  state: "loading",
  bitmap: null,
  url: null,
  color: null,
});
