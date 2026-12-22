/**
 * @module
 * Builds the Windows app icon (`apps/desktop/icons/notorious.ico`) from the brand's
 * Windows PNGs, so the icon is generated from `packages/ui/brand/` and never edited by
 * hand. An ICO file is a small directory of images; each entry here holds a PNG, which
 * every supported Windows version reads. Run with `deno task icons`.
 */
import { printLine } from "./terminal.ts";
import { ArgumentError, ArgumentOutOfRangeError, FormatError } from "@notorious/validation/errors";

/**
 * The sizes Windows asks an app icon for. ICO entries stop at 256 px.
 */
export const ICO_SIZES: readonly number[] = [16, 32, 48, 64, 128, 256];

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * Reads a PNG's width and height from its header, refusing anything that is not a PNG.
 */
export function pngSize(bytes: Uint8Array): { width: number; height: number } {
  if (bytes.length < 24 || PNG_SIGNATURE.some((byte, i) => bytes[i] !== byte)) {
    throw new FormatError({ message: "not a PNG file" });
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== "IHDR") {
    throw new FormatError({ message: "PNG has no IHDR header first" });
  }
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/**
 * Builds an ICO file holding the given square PNGs, from 1 to 256 px each.
 */
export function buildIco(pngs: readonly Uint8Array[]): Uint8Array {
  if (pngs.length === 0 || pngs.length > 64) {
    throw new ArgumentOutOfRangeError({ message: "an icon holds 1 to 64 images" });
  }
  const seen = new Set<number>();
  const sizes = pngs.map((png) => {
    const { width, height } = pngSize(png);
    if (width !== height) {
      throw new ArgumentError({ message: `icon images must be square, not ${width}x${height}` });
    }
    if (width < 1 || width > 256) {
      throw new ArgumentOutOfRangeError({ message: `icon images are 1 to 256 px, not ${width}` });
    }
    if (seen.has(width)) throw new ArgumentError({ message: `two icon images are ${width} px` });
    seen.add(width);
    return width;
  });
  const headerLength = 6 + 16 * pngs.length;
  const total = headerLength + pngs.reduce((sum, png) => sum + png.length, 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  // The header is a reserved zero, the type (1 for an icon) and the image count; each
  // 16-byte entry then points at its PNG, and the PNGs follow the entries in the same order.
  view.setUint16(0, 0, true);
  view.setUint16(2, 1, true);
  view.setUint16(4, pngs.length, true);
  let offset = headerLength;
  pngs.forEach((png, i) => {
    const entry = 6 + 16 * i;
    const size = sizes[i] ?? 0;
    out[entry] = size === 256 ? 0 : size;
    out[entry + 1] = size === 256 ? 0 : size;
    view.setUint16(entry + 4, 1, true);
    view.setUint16(entry + 6, 32, true);
    view.setUint32(entry + 8, png.length, true);
    view.setUint32(entry + 12, offset, true);
    out.set(png, offset);
    offset += png.length;
  });
  return out;
}

/**
 * The brand's Windows icon PNGs, in ICO order.
 */
export async function brandIcoImages(root: URL): Promise<Uint8Array[]> {
  return await Promise.all(
    ICO_SIZES.map((size) =>
      Deno.readFile(new URL(`packages/ui/brand/png/app-icon/win-${size}.png`, root))
    ),
  );
}

if (import.meta.main) {
  const root = new URL("../", import.meta.url);
  const ico = buildIco(await brandIcoImages(root));
  await Deno.writeFile(new URL("apps/desktop/icons/notorious.ico", root), ico);
  printLine(`wrote apps/desktop/icons/notorious.ico (${ico.length} bytes)`);
}
