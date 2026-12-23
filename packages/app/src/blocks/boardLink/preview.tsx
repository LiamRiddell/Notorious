/**
 * @module
 * A linked board's preview on its card (ADR-0072): the board's tiles, laid out by the page in
 * the canvas's 160 by 100 frame (`PREVIEW_FRAME`, linkLook.ts), drawn as SVG on the canvas's own
 * color, each tile in its kit tone, or in its own color when it stands for a sticky. The frame is cropped to the card's shape (`slice`), never
 * stretched, as the scene crops its texture of the same frame. A card whose board was deleted
 * draws it grayed. It is decorative: the card's name says which board it is.
 *
 * While the page has not read the board's tiles yet the box is a skeleton in the kit's `skeleton`
 * color, in its final size and with no spinner (board-link.md section 5). When the tiles arrive
 * the picture fades in over it in `duration-swap` on `ease-standard` (none under reduced motion)
 * and the skeleton leaves once the fade is over, so nothing in the card moves.
 */
import { memo, type ReactNode, useEffect, useState } from "react";
import type { LinkPreview, PreviewTone } from "@notorious/canvas";
import { isHexColor, isStickyColor } from "@notorious/model/blocks";
import { DURATION } from "@notorious/ui/motion";

/**
 * The width of a tile's edge in the preview's view box, the canvas's `TILE_EDGE_WIDTH`: a kind's
 * view imports the canvas for types only, so the number is written here and a test holds the two
 * equal.
 */
export const TILE_EDGE_WIDTH = 0.5;

/**
 * The frame the page lays a preview out in, the canvas's `PREVIEW_FRAME`, as an SVG view box.
 */
export const PREVIEW_VIEW_BOX = Object.freeze({ width: 160, height: 100 });

/**
 * Each tile tone's fill and edge, as the kit's tone tokens.
 */
const TONE_PAINT: Readonly<Record<PreviewTone, { readonly fill: string; readonly edge: string }>> =
  Object.freeze({
    neutral: { fill: "var(--tone-neutral-bg)", edge: "var(--tone-neutral-border)" },
    amber: { fill: "var(--tone-amber-bg)", edge: "var(--tone-amber-border)" },
    blue: { fill: "var(--tone-blue-bg)", edge: "var(--tone-blue-border)" },
  });

/**
 * The custom property a sticky color's paper is declared as, `--board-sticky-light-yellow` for
 * `light_yellow`: the canvas's `stickyPaperToken` with its leading dashes, written here for the
 * same reason as TILE_EDGE_WIDTH, and held equal to it by a test.
 */
export function stickyPaperProperty(name: string): string {
  return `--board-sticky-${name.replaceAll("_", "-")}`;
}

/**
 * A tile's fill and edge: its own color when it has one (a sticky color in the theme's paper, a
 * custom color as stored, edged in the same color as paper has no edge), else its tone's, the
 * canvas's `tileColor` for the card. A color that is neither a sticky color nor a hex color reads
 * as none, so a stored word never reaches a style, and the paper's property falls back to the
 * tone's fill.
 */
export function tilePaint(
  tile: { readonly tone: PreviewTone; readonly color?: string | undefined },
): { readonly fill: string; readonly edge: string } {
  const tone = TONE_PAINT[tile.tone];
  const own = tile.color;
  if (isHexColor(own)) return { fill: own, edge: own };
  if (!isStickyColor(own)) return tone;
  const paper = `var(${stickyPaperProperty(own)}, ${tone.fill})`;
  return { fill: paper, edge: paper };
}

/**
 * The classes of the picture and of the skeleton under it: opacity over `duration-swap` on
 * `ease-standard`, none under reduced motion.
 */
const FADE = "transition-opacity duration-[var(--duration-swap)] ease-[var(--ease-standard)] " +
  "motion-reduce:transition-none [:root[data-reduced-motion]_&]:transition-none";

/**
 * The preview, filling its box: a skeleton while the board's tiles are not read yet, the picture
 * once they are. A picture there when the card mounts shows at once; one that arrives later
 * fades in over the skeleton, which then leaves.
 */
export const LinkPreviewImage = memo(function LinkPreviewImage(
  props: { readonly preview: LinkPreview | null; readonly grayed: boolean },
): ReactNode {
  const { width, height } = PREVIEW_VIEW_BOX;
  const known = props.preview !== null;
  const [arrived, setArrived] = useState(known);
  const [skeleton, setSkeleton] = useState(!known);
  useEffect(() => {
    if (!known) return;
    setArrived(true);
    // The skeleton stays under the picture for the fade, then leaves.
    const timer = setTimeout(() => setSkeleton(false), DURATION["duration-swap"]);
    return () => clearTimeout(timer);
  }, [known]);
  return (
    <>
      {skeleton
        ? (
          <div
            aria-hidden="true"
            data-link-skeleton=""
            className={`absolute inset-0 ${FADE}`}
            style={{ background: "var(--skeleton)", opacity: arrived ? 0 : 1 }}
          />
        )
        : null}
      <svg
        aria-hidden="true"
        data-link-preview={known ? "tiles" : "none"}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid slice"
        className={`absolute inset-0 h-full w-full ${FADE}`}
        style={{
          opacity: !arrived ? 0 : props.grayed ? "var(--opacity-dimmed)" : 1,
          ...(props.grayed ? { filter: "grayscale(1)" } : {}),
        }}
      >
        <rect width={width} height={height} fill="var(--canvas)" />
        {(props.preview?.tiles ?? []).map((tile, index) => {
          const paint = tilePaint(tile);
          return (
            <rect
              key={index}
              x={tile.x}
              y={tile.y}
              width={tile.w}
              height={tile.h}
              rx={1.5}
              fill={paint.fill}
              stroke={paint.edge}
              strokeWidth={TILE_EDGE_WIDTH}
            />
          );
        })}
      </svg>
    </>
  );
});
