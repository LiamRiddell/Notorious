/**
 * @module
 * What a gesture of the scene's input (`sceneInput.ts`) draws over the board while it goes on:
 * the marquee, the lasso's loop, the guides, the hover, the draft of an add tool and the labels
 * beside the pointer. The overlay draws them (`overlay.ts`).
 */
import type { BlockKind, ConnectorSide, Size } from "@notorious/model/blocks";
import type { Point, Rect } from "./camera.ts";
import type { Handle } from "./selectionGeometry.ts";
import type { SnapGuide } from "./snapping.ts";
import type { SizeGuide } from "./sizeGuides.ts";
import type { SpacingGuide } from "./spacingGuides.ts";
import type { SizeReadout } from "./sizeReadout.ts";

/**
 * The gestures that change how the selection is drawn while they go on: a move hides it, a
 * resize shows only the box line, and a marquee shows each block it takes without the box.
 */
export type SelectionGesture = "move" | "resize" | "marquee" | "draw" | "rotate";

/**
 * What a gesture draws over the board while it goes on: the marquee, the alignment guides, the
 * block under the pointer, the frame whose empty inside the pointer is over, the frame a dragged
 * card will join, and the gesture under way.
 */
export interface Decorations {
  readonly marquee: Rect | null;
  /**
   * Whether the marquee is a long press's precise one, drawn dashed (#162).
   */
  readonly preciseMarquee?: boolean;
  /**
   * The loop a lasso is drawing, in board units (#169); none when no lasso is under way.
   */
  readonly lasso?: readonly Point[];
  readonly guides: readonly SnapGuide[];
  /**
   * The equal gaps a move holds, each marked with its size (#986); none when absent.
   */
  readonly spacing?: readonly SpacingGuide[];
  /**
   * The widths and heights a resize shares with other blocks, each marked on every block that
   * holds it (#1818); none when absent.
   */
  readonly sizes?: readonly SizeGuide[];
  /**
   * The block a press under the pointer would take, outlined; null over the empty board.
   */
  readonly hover: string | null;
  /**
   * The innermost frame whose empty inside the pointer is over, whose name turns the
   * selection blue, or null.
   */
  readonly inside: string | null;
  readonly dropTarget: string | null;
  /**
   * The gesture that changes how the selection is drawn, or null with none under way.
   */
  readonly gesture: SelectionGesture | null;
  /**
   * The box a drag with an add tool draws, dashed, or null (a text block's width, #171).
   */
  readonly draft: Rect | null;
  /**
   * The fill the draft is drawn in, see-through: a sticky the tool is about to place (#150);
   * none for an outline.
   */
  readonly draftFill?: number;
  /**
   * The kind an add tool's drag is drawing, painted as the real block at the draft (ADR-0417 P2).
   */
  readonly draftKind?: BlockKind;
  /**
   * A label beside the pointer, or null: a text block's width while a side is dragged, and its
   * type size while a corner scales it (#171).
   */
  readonly label: { readonly text: string; readonly at: Point } | null;
  /**
   * The width and height of the box being resized, read under it (#72); none when no resize is
   * under way.
   */
  readonly size?: SizeReadout | null;
  /**
   * The connector a press under the pointer would take, drawn a pixel wider in the selection
   * blue (#44), or null.
   */
  readonly hoverConnector: string | null;
  /**
   * The points a dragged connector end snaps to on the block under it (#48): its middle and its
   * sides' middles; none when no end is dragged.
   */
  readonly snapPoints: readonly Point[];
  /**
   * The connection dot under the pointer, whose click adds a connected copy (#79), or null.
   */
  readonly hoverDot: { readonly block: string; readonly side: ConnectorSide } | null;
  /**
   * The selection's handle under the pointer, or the one a resize drags (#1724), which grows;
   * none when absent.
   */
  readonly handle?: Handle | null;
  /**
   * The block or frame the selection is measured to while Alt is held over it (#164), or null.
   */
  readonly measure?: string | null;
}

/**
 * What a click with an add tool places, shown at the pointer before the click: its size, about
 * the pointer when `centered`, else with its top left corner there, in `fill` (a color number,
 * drawn see-through) when it has one, else outlined (#86, #150).
 */
export interface PlacePreview extends Size {
  readonly centered?: boolean;
  readonly fill?: number;
}

/**
 * Nothing drawn over the board.
 */
export const NO_DECORATIONS: Decorations = Object.freeze({
  marquee: null,
  guides: Object.freeze([]),
  hover: null,
  inside: null,
  dropTarget: null,
  gesture: null,
  draft: null,
  label: null,
  hoverConnector: null,
  snapPoints: Object.freeze([]),
  hoverDot: null,
});

/**
 * The optional marks of a gesture's decorations, for the overlay frame: a precise marquee, the
 * lasso's loop, the equal gaps and the same sizes, each only when it is set.
 */
export function decorationMarks(
  decorations: Pick<Decorations, "preciseMarquee" | "lasso" | "spacing" | "sizes">,
): Pick<Decorations, "preciseMarquee" | "lasso" | "spacing" | "sizes"> {
  return {
    ...(decorations.preciseMarquee === true ? { preciseMarquee: true } : {}),
    ...(decorations.lasso === undefined ? {} : { lasso: decorations.lasso }),
    ...(decorations.spacing === undefined ? {} : { spacing: decorations.spacing }),
    ...(decorations.sizes === undefined ? {} : { sizes: decorations.sizes }),
  };
}
