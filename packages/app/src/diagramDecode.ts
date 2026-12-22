/// <reference lib="dom" />
/**
 * @module
 * Decoding a diagram's drawing in the page (#1263, ADR-0334). The SVG the diagram interface
 * answered is only ever shown as a picture: from a `blob:` address the page makes, in an `img`,
 * where no script runs and nothing loads, the same as an image's picture (`pictureDecode.ts`).
 * The browser decodes it (`HTMLImageElement.decode`) and makes the canvas's copy at most
 * `PICTURE_COPY_SIDE` long; the decoded image itself is kept for a picture of the board, which
 * draws an SVG crisp at any scale.
 */
import type { DecodedDiagram } from "./boardDiagrams.ts";
import { copySize } from "./pictureDecode.ts";

/**
 * Decodes `svg`, `width` by `height` CSS pixels at its natural size: its address, its copy for
 * the canvas and the decoded image. Rejects with the browser's `DOMException` for a drawing it
 * cannot decode, letting the address go first.
 */
export async function decodeDiagram(
  svg: string,
  width: number,
  height: number,
): Promise<DecodedDiagram> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const element = new Image(width, height);
    element.decoding = "async";
    element.src = url;
    await element.decode();
    const size = copySize({ width, height });
    const bitmap = await createImageBitmap(element, {
      resizeWidth: size.width,
      resizeHeight: size.height,
      resizeQuality: "high",
    });
    return { bitmap, url, image: element, width, height };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/**
 * Lets a decoded drawing's address and copy go.
 */
export function releaseDiagram(decoded: DecodedDiagram): void {
  URL.revokeObjectURL(decoded.url);
  decoded.bitmap.close();
}
