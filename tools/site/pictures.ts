/**
 * @module
 * The pictures on the pages are crops of the real UI, captured at twice their size in light and
 * dark and kept in `site/media/ui/`: `name.png` and `name.webp` in light, `name-dark.webp` in
 * dark. A page asks for one with `<site-picture name="approval-card" alt="..."></site-picture>`
 * and the build draws a `picture` element that follows the person's color scheme, sized from the
 * PNG's own header so the page never jumps. A page also says the widest it shows the picture
 * (`shown`, in CSS pixels, 1000 when left out), and the build refuses a picture with more pixels
 * than twice that, so no page decodes a big image to draw a small one. A name with no file draws nothing, so a card waits
 * for its picture without a gap or a drawing.
 */
import { join } from "@std/path";
import { ArgumentError } from "@notorious/validation/errors";
import { escapeHtml } from "./escape.ts";

/**
 * What the build knows about one picture's files.
 */
export interface PictureDetails {
  /**
   * The width in CSS pixels (half the PNG's pixels).
   */
  readonly width: number;
  /**
   * The height in CSS pixels.
   */
  readonly height: number;
  /**
   * Whether `name.webp` exists.
   */
  readonly hasWebp: boolean;
  /**
   * Whether `name-dark.webp` exists.
   */
  readonly hasDark: boolean;
  /**
   * Whether `name-backdrop.webp`, the pre-blurred copy for the media panel, exists.
   */
  readonly hasBackdrop?: boolean;
}

/**
 * The widest a picture may be shown when its page says nothing: the page column.
 */
const DEFAULT_SHOWN = 1000;
const NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const TAG = /<site-picture((?:\s+[a-z][a-z0-9-]*="[^"]*")*)\s*><\/site-picture>/g;
const ATTRIBUTE = /([a-z][a-z0-9-]*)="([^"]*)"/g;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];

/**
 * The pixel size from a PNG's header, or `null` when the bytes are not a PNG.
 */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 24 || PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

async function exists(path: string): Promise<boolean> {
  return await Deno.stat(path).then(() => true, (error) => {
    // A missing file is the answer, not a failure.
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  });
}

/**
 * Reads `site/media/ui/` and answers each picture by name.
 */
export async function readPictures(siteFolder: string): Promise<Map<string, PictureDetails>> {
  const folder = join(siteFolder, "media", "ui");
  const found = new Map<string, PictureDetails>();
  const entries = await Array.fromAsync(Deno.readDir(folder)).catch((error) => {
    // No picture folder yet means no pictures.
    if (error instanceof Deno.errors.NotFound) return [];
    throw error;
  });
  for (const entry of entries) {
    const name = entry.name.endsWith(".png") ? entry.name.slice(0, -".png".length) : "";
    if (!NAME.test(name) || name.endsWith("-dark")) continue;
    const size = pngSize(await Deno.readFile(join(folder, entry.name)));
    if (size === null) continue;
    found.set(name, {
      width: Math.round(size.width / 2),
      height: Math.round(size.height / 2),
      hasWebp: await exists(join(folder, `${name}.webp`)),
      hasDark: await exists(join(folder, `${name}-dark.webp`)),
      hasBackdrop: await exists(join(folder, `${name}-backdrop.webp`)),
    });
  }
  return found;
}

function drawPicture(
  name: string,
  alt: string,
  className: string,
  loading: "eager" | "lazy",
  details: PictureDetails,
): string {
  const base = `{{root}}media/ui/${name}`;
  const sources = [
    details.hasDark
      ? `<source srcset="${base}-dark.webp" media="(prefers-color-scheme: dark)" type="image/webp">`
      : "",
    details.hasWebp ? `<source srcset="${base}.webp" type="image/webp">` : "",
  ].join("");
  const classes = className === "" ? "" : ` class="${escapeHtml(className)}"`;
  return `<picture${classes}>${sources}<img src="${base}.png" width="${details.width}" height="${details.height}" alt="${
    escapeHtml(alt)
  }" loading="${loading}" decoding="async"${
    loading === "eager" ? ' fetchpriority="high"' : ""
  }></picture>`;
}

/**
 * Replaces every `<site-picture>` tag with its `picture` element, or with nothing when the
 * picture has no files yet. A name that is not a plain lowercase name is an error.
 */
export function renderPictures(
  html: string,
  pictures: ReadonlyMap<string, PictureDetails>,
): string {
  return html.replaceAll(TAG, (_whole, attributes: string) => {
    const given = new Map<string, string>();
    for (const match of attributes.matchAll(ATTRIBUTE)) given.set(match[1] ?? "", match[2] ?? "");
    const name = given.get("name") ?? "";
    if (!NAME.test(name)) {
      throw new ArgumentError({ message: `picture name "${name}" is not a plain name` });
    }
    const details = pictures.get(name);
    if (details === undefined) return "";
    const shown = Number(given.get("shown") ?? DEFAULT_SHOWN);
    if (!Number.isInteger(shown) || shown < 1 || details.width > shown) {
      throw new ArgumentError({
        message: `picture "${name}" is ${
          details.width * 2
        } px wide but is shown at most ${shown} px wide`,
      });
    }
    const loading = given.get("loading") === "eager" ? "eager" : "lazy";
    return drawPicture(name, given.get("alt") ?? "", given.get("class") ?? "", loading, details);
  });
}
