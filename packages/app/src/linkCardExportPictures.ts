/**
 * @module
 * The pictures an image, PDF or copied picture of blocks paints on its link cards (#1881,
 * docs/product/blocks/link-card.md section 14): the page's picture this device keeps for each
 * card's address (ADR-0433), read in `cached` mode so an export never makes the device fetch,
 * checked against the type it says it is, decoded, handed to the painter and let go once the
 * picture is painted.
 *
 * - **Nothing with previews off.** While Link previews is off no address is read at all.
 * - **Never a fetch.** Every read is `cached`: the core answers only what this device keeps.
 * - **Never a failed export.** A read that fails, an answer with no picture, or bytes that are
 *   not the picture they say are a card painted with no picture; the failure goes to the log as a
 *   typed error.
 * - **Bounded.** Each address is read once an export, at most `EXPORT_PICTURE_READS` at a time,
 *   and only for cards with room for a picture inside the part painted.
 *
 * ```mermaid
 * flowchart LR
 *   SOURCE["Image source"] --> CARDS["Link cards with room for a picture"]
 *   CARDS --> READ["app.link.preview, cached"]
 *   READ --> CHECK["header matches its type"] --> DECODE["decoded picture"]
 *   DECODE --> PAINT["selectionPng"] --> RELEASE["pictures let go"]
 * ```
 */
import { nextTimerTurn } from "@notorious/common";
import {
  type ImageSize,
  type ImageSource,
  linkCardPicturePlace,
  type PaintedPicture,
  type Rect,
  type SceneBlock,
  selectionPicture,
  selectionPng,
  selectionSvg,
  type SvgPicture,
} from "@notorious/canvas";
import { readImageHeader } from "@notorious/model/blocks";
import { LINK_PREVIEW_READ, type LinkPreviewView } from "@notorious/protocol/linkPreview";
import { FormatError } from "@notorious/validation/errors";
import { logFailure } from "@notorious/validation/errorReports";
import { base64ToBytes } from "./base64.ts";
import type { Bridge } from "./bridge.ts";
import type { PaintAs, PicturePorts } from "./agentPictures.ts";

/**
 * The most addresses read at once for one export.
 */
export const EXPORT_PICTURE_READS = 8;

/**
 * A picture decoded for an export, and how it is let go.
 */
export interface ExportPicture extends PaintedPicture {
  release(): void;
}

/**
 * What the pictures need: whether Link previews is on, a `cached` read of an address's preview,
 * and decoding checked bytes into a picture a 2D canvas draws.
 */
export interface ExportPicturePorts {
  on(): boolean;
  read(href: string): Promise<LinkPreviewView | null>;
  decode(bytes: Uint8Array, type: string): Promise<ExportPicture>;
}

/**
 * A source with its link cards' pictures, and how they are let go once it is painted.
 */
export interface HeldSource {
  readonly source: ImageSource;
  release(): void;
}

/**
 * The media type each header the page reads stands for.
 */
const HEADER_TYPES: Readonly<Record<string, string>> = Object.freeze({
  png: "image/png",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
});

/**
 * Whether `bytes` begin as the picture `type` says they are.
 */
export function picturesAgree(bytes: Uint8Array, type: string): boolean {
  const header = readImageHeader(bytes);
  return header.ok && HEADER_TYPES[header.format] === type;
}

/**
 * Whether a block crosses `area`, or any block when there is none.
 */
function within(block: SceneBlock, area: Rect | null): boolean {
  if (area === null) return true;
  return block.x < area.x + area.w && block.x + block.w > area.x &&
    block.y < area.y + area.h && block.y + block.h > area.y;
}

/**
 * The addresses of the link cards in `blocks` that have room for a picture inside `area`, each
 * once, in the order they come.
 */
export function pictureAddresses(
  blocks: readonly SceneBlock[],
  area: Rect | null = null,
): readonly string[] {
  const addresses = new Set<string>();
  for (const block of blocks) {
    if (block.href === undefined || block.href === "") continue;
    if (linkCardPicturePlace(block) === null || !within(block, area)) continue;
    addresses.add(block.href);
  }
  return [...addresses];
}

/**
 * The picture kept for `href`, decoded, or null for none; a failure is logged and is none.
 */
async function pictureFor(href: string, ports: ExportPicturePorts): Promise<ExportPicture | null> {
  try {
    const view = await ports.read(href);
    if (view === null || view.picture === null) return null;
    const bytes = base64ToBytes(view.picture.data);
    if (bytes === null || !picturesAgree(bytes, view.picture.type)) {
      throw new FormatError({
        code: "page.preview-picture-unreadable",
        message: "a kept link preview picture is not the picture its type says",
        part: "page",
      });
    }
    return await ports.decode(bytes, view.picture.type);
  } catch (error) {
    // The card is painted with no picture; what went wrong is kept in the log.
    logFailure(error, "page");
    return null;
  }
}

/**
 * Reads every address's picture, at most `EXPORT_PICTURE_READS` at a time.
 */
async function readAll(
  addresses: readonly string[],
  ports: ExportPicturePorts,
): Promise<Map<string, ExportPicture>> {
  const held = new Map<string, ExportPicture>();
  let next = 0;
  const worker = async () => {
    while (next < addresses.length) {
      const href = addresses[next++];
      if (href === undefined) continue;
      const picture = await pictureFor(href, ports);
      if (picture !== null) held.set(href, picture);
    }
  };
  const workers = Math.min(EXPORT_PICTURE_READS, addresses.length);
  await Promise.all(Array.from({ length: workers }, worker));
  return held;
}

/**
 * `source` with each link card painted with the picture this device keeps for its address,
 * inside `area` when one is given, over whatever pictures it already hands; `source` itself when
 * Link previews is off or no card has room for a picture. Release it once it is painted.
 */
export async function withLinkCardPictures(
  source: ImageSource,
  ports: ExportPicturePorts,
  area: Rect | null = null,
): Promise<HeldSource> {
  const unchanged = { source, release: () => {} };
  // Nothing is read at all while Link previews is off.
  if (!ports.on()) return unchanged;
  const addresses = pictureAddresses(source.blocks, area);
  if (addresses.length === 0) return unchanged;
  const held = await readAll(addresses, ports);
  if (held.size === 0) return unchanged;
  // A link card takes its kept picture; every other block keeps the picture it was handed.
  const earlier = source.pictures;
  const pictures = (block: SceneBlock): PaintedPicture | null => {
    const kept = block.href === undefined ? undefined : held.get(block.href);
    if (kept !== undefined && linkCardPicturePlace(block) !== null) return kept;
    return earlier?.(block) ?? null;
  };
  return {
    source: { ...source, pictures },
    release: () => {
      for (const picture of held.values()) picture.release();
      held.clear();
    },
  };
}

/**
 * Paints `source` with what `held` adds to it (the source as it is when there is nothing held),
 * and lets the held pictures go once it is painted, whether or not the painting succeeds.
 */
export async function paintHeld<Painted>(
  held: Promise<HeldSource> | undefined,
  source: ImageSource,
  paint: (source: ImageSource) => Promise<Painted>,
): Promise<Painted> {
  const pictured = await (held ?? Promise.resolve({ source, release: () => {} }));
  try {
    return await paint(pictured.source);
  } finally {
    pictured.release();
  }
}

/**
 * The ports over the core through `bridge`: a `cached` read of `app.link.preview`, which never
 * fetches, and a picture decoded by the browser off the main thread from the checked bytes.
 */
export function bridgeExportPictures(
  bridge: Pick<Bridge, "command">,
  on: () => boolean,
): ExportPicturePorts {
  return {
    on,
    read: async (href) =>
      (await bridge.command("app.link.preview", { href, mode: "cached" }, LINK_PREVIEW_READ))
        .preview,
    decode: async (bytes, type) => {
      const bitmap = await createImageBitmap(new Blob([bytes.slice().buffer], { type }));
      return {
        image: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      };
    },
  };
}

/**
 * What an export does with its link cards' pictures: paints a PNG with them, and holds a source
 * with them for a painting of its own (Copy as image).
 */
export interface LinkPictureExports {
  png(
    source: ImageSource,
    scale: number,
    area: Rect | null,
    signal?: AbortSignal | null,
  ): Promise<{ readonly png: Blob; readonly size: ImageSize } | null>;
  /**
   * A PNG or a JPEG at a scale or a width, of a part of the board (#1735).
   */
  as(
    source: ImageSource,
    options: PaintAs,
  ): Promise<{ readonly png: Blob; readonly size: ImageSize } | null>;
  /**
   * The blocks drawn as one SVG of a part of the board, each link card with its kept picture
   * embedded (#1735).
   */
  svg(
    source: ImageSource,
    area: Rect | null,
    signal?: AbortSignal | null,
  ): Promise<SvgPicture | "too_large" | null>;
  hold(source: ImageSource): Promise<HeldSource>;
  /**
   * What an agent's picture request is painted with: the three paintings above, as the picture
   * ports take them.
   */
  readonly painting: Pick<PicturePorts, "paint" | "paintAs" | "svg">;
}

/**
 * The board's link card pictures for its exports, read through the bridge `bridge` gives while
 * `on` says Link previews is on, the PNG painted a slice a timer turn.
 */
export function linkPictureExports(
  bridge: () => Pick<Bridge, "command">,
  on: () => boolean,
): LinkPictureExports {
  const ports = (): ExportPicturePorts => bridgeExportPictures(bridge(), on);
  // Each painting holds the link cards' kept pictures while it paints and lets them go after.
  const png: LinkPictureExports["png"] = (source, scale, area, signal = null) =>
    paintHeld(
      withLinkCardPictures(source, ports(), area),
      source,
      (pictured) => selectionPng(pictured, { scale, area, signal, nextFrame: nextTimerTurn }),
    );
  const as: LinkPictureExports["as"] = (source, options) =>
    paintHeld(
      withLinkCardPictures(source, ports(), options.area),
      source,
      async (pictured) => {
        const made = await selectionPicture(pictured, { ...options, nextFrame: nextTimerTurn });
        return made === null ? null : { png: made.blob, size: made.size };
      },
    );
  const svg: LinkPictureExports["svg"] = (source, area, signal = null) =>
    paintHeld(
      withLinkCardPictures(source, ports(), area),
      source,
      (pictured) => selectionSvg(pictured, { area, signal, nextFrame: nextTimerTurn }),
    );
  return {
    png,
    as,
    svg,
    hold: (source) => withLinkCardPictures(source, ports()),
    painting: { paint: png, paintAs: as, svg },
  };
}
