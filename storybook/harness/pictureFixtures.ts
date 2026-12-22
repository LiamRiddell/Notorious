/// <reference lib="dom" />
/**
 * @module
 * The picture files a story's vault holds (#176, ADR-0117), standing in for the core's
 * `image.read`. Each is drawn on the spot from its blob name: a PNG in the picture's proportions,
 * a diagonal of two colors the name picks, so every picture differs and none needs a file in the
 * repository. A name starting `d4` is a picture not in this vault yet (a collaborator's, on its
 * way), and one starting `e5` holds bytes that are no picture.
 */
import type { ImageAsset } from "@notorious/model/blocks";
import { NotFoundError, NotSupportedError } from "@notorious/validation/errors";

/**
 * The longest side a story's picture is drawn at, in pixels.
 */
const DRAWN_SIDE = 480;

/**
 * Two colors for a picture, from its name.
 */
function colorsOf(asset: string): readonly [string, string] {
  const hue = (parseInt(asset.slice(0, 4), 16) || 0) % 360;
  return [`hsl(${hue} 70% 55%)`, `hsl(${(hue + 140) % 360} 65% 35%)`];
}

/**
 * The bytes of the picture `image` names, as the vault would answer them.
 */
export async function fixturePicture(image: ImageAsset): Promise<Uint8Array> {
  if (image.asset.startsWith("d4")) {
    throw new NotFoundError({ message: "the picture is not in this vault yet" });
  }
  if (image.asset.startsWith("e5")) {
    return new TextEncoder().encode("MZ this is no picture");
  }
  const scale = DRAWN_SIDE / Math.max(image.width, image.height);
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new NotSupportedError({ message: "no canvas to draw the picture on" });
  }
  const [from, to] = colorsOf(image.asset);
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, from);
  gradient.addColorStop(1, to);
  context.fillStyle = gradient;
  context.fillRect(0, 0, width, height);
  // A sun in the top third, so the picture reads as one.
  context.fillStyle = "rgba(255, 255, 255, 0.8)";
  context.beginPath();
  context.arc(
    width * 0.7,
    height * 0.3,
    Math.min(width, height) * 0.12,
    0,
    Math.PI * 2,
  );
  context.fill();
  const blob = await canvas.convertToBlob({ type: "image/png" });
  return new Uint8Array(await blob.arrayBuffer());
}
