/**
 * @module
 *
 * The shapes the scene overlay is given and draws: the frame, its locks, hover, handles, ghost, labels and style.
 */
import { type MeasureLine } from "@notorious/model/blocks";
import type { Camera, Rect } from "../camera.ts";
import { type SizeReadout } from "../sizeReadout.ts";
import { type DraftPaint } from "../draftPreview.ts";
import { type OverlayConnectors } from "../overlayConnectors.ts";
import type { SelectionGesture } from "../inputDecorations.ts";
import { type Handle, type HandlePoint } from "../selectionGeometry.ts";
import type { LineTokens } from "../lineTokens.ts";
import type { OverlayTokens } from "../sceneTheme.ts";
import type { SnapGuide } from "../snapping.ts";
import type { SizeGuide } from "../sizeGuides.ts";
import type { SpacingGuide } from "../spacingGuides.ts";
import type { FoldBadge } from "../foldBadges.ts";
import type { StatusChip } from "../statusChips.ts";
import { type MarkedFrame } from "../overlayMarks.ts";
import { type ReactionHover, type ReactionRow } from "../reactionPills.ts";
import type { Reactor } from "@notorious/model/blocks";
import { type OverlayPeerSelection } from "../peerSelections.ts";
import { type GrownDot } from "../quickCreateMarks.ts";
import type { ChipFocusFrame } from "../overlayRegions.ts";
import type { HaloPlan } from "../haloHighlight.ts";
import { type OutlineRect } from "../overlayLines.ts";
import { type FoundFade } from "../overlayRings.ts";
import type { OutlineRing } from "../blocks/drawing.ts";

/**
 * A lock someone else holds, as the overlay draws it.
 */
export interface OverlayLock {
  readonly rect: Rect;
  readonly color: number;
  readonly name: string;
  /**
   * Whether an agent holds it: drawn in `assistant` with the agent mark, breathing while the
   * agent works (#1809). A person's when absent.
   */
  readonly agent?: boolean;
  /**
   * The block's corner radius in board units, which the outline follows; square when absent.
   */
  readonly radius?: number;
  /**
   * How many screen pixels the name chip stands higher than the ring's corner, so it clears the
   * header the block draws above itself (a frame's name, a note's title) and both read; 0 when
   * absent, for a block with no header.
   */
  readonly chipRaise?: number;
}

/**
 * The outline of the block under the pointer: on its edge, `width` screen pixels wide (two on a
 * frame, one on a card), in `color` (the selection blue, or the color of whoever else holds the
 * block).
 */
export interface OverlayHover {
  readonly rect: Rect;
  readonly width: number;
  readonly color: number;
  /**
   * How far the block is turned, in degrees about its middle (ADR-0104); absent when it is not.
   */
  readonly turn?: number;
  /**
   * How opaque the line is while it fades in or out (#1724), 0 to 1; 1 when absent.
   */
  readonly alpha?: number;
  /**
   * The radius in board units of the block's corners, which the line follows (ADR-0418); square
   * when absent.
   */
  readonly radius?: number;
  /**
   * Whether the line is dashed, 4 pixels on and 4 off: a group's box, which says a group is
   * there (rule G3, ADR-0417); solid when absent.
   */
  readonly dashed?: boolean;
  /**
   * The block's true edge when it is not its box (#1825): the line follows it, outside it by
   * `selection-offset-outset` when the ring is `thin`. The box when absent.
   */
  readonly ring?: OutlineRing | undefined;
}

/**
 * The selection's handle that grows (#1724): the one under the pointer. A resize draws no
 * handles, as the reference whiteboard does not (#3327), so a held handle has no look of its own.
 */
export interface OverlayHandle {
  readonly name: Handle;
  /**
   * How far it has grown from `handle-size` to `handle-size-hover`, 0 to 1.
   */
  readonly growth: number;
}

/**
 * Everything the overlay draws in one frame, in board units.
 */
export interface OverlayFrame extends FoundFade, ChipFocusFrame, MarkedFrame {
  readonly camera: Camera;
  /**
   * A one pixel line round each selected block, drawn over the kit's cards too: on its edge
   * following its corners, or `selection-offset-outset` outside it, as its kind says (ADR-0418).
   */
  readonly outlines: readonly OutlineRect[];
  /**
   * The box around the whole selection, a one pixel line, or null: outside the box by
   * `selection-offset-outset` when `boxOutset`, so it rounds every member's line.
   */
  readonly box: Rect | null;
  readonly boxOutset?: boolean;
  /**
   * Whether every selected block is locked in place (#136): the lines are drawn in the muted
   * color, as the reference whiteboard draws a locked block's gray outline, and no handles show.
   */
  readonly locked?: boolean;
  readonly handles: readonly HandlePoint[];
  /**
   * How far the outline, box and handles of a block selected alone are turned, in degrees about
   * its middle (#97); absent when it is not turned.
   */
  readonly turn?: number;
  /**
   * Where the rotate handle of a block that turns, selected alone, sits (#97), or the handle of
   * the box of several selected blocks that turn together (#103), on the board; absent when none
   * is offered.
   */
  readonly rotateHandle?: { readonly x: number; readonly y: number };
  readonly hover: OverlayHover | null;
  /**
   * The box of the group the selection has entered (#189), outlined dashed; none when absent.
   */
  readonly entered?: Rect | null;
  readonly marquee: Rect | null;
  /**
   * Whether the marquee is a long press's precise one, stroked dashed (#162); not when absent.
   */
  readonly preciseMarquee?: boolean;
  /**
   * The loop a lasso is drawing, in board units (#169), stroked dashed and closed; not when absent.
   */
  readonly lasso?: readonly { readonly x: number; readonly y: number }[];
  /**
   * How opaque an agent's outlines are while it works (#1809): breathing from 1 to 0.5 and back
   * over `duration-breath`, 1 at rest and under reduced motion. 1 when absent.
   */
  readonly breath?: number;
  readonly chipFocus?: Rect | null;
  readonly guides: readonly SnapGuide[];
  /**
   * The distances Alt measures from the selection to the block or frame under the pointer
   * (#164), each a line with its length in board units in a pill; none when absent.
   */
  readonly measures?: readonly MeasureLine[];
  /**
   * The equal gaps a move holds (#986), each marked with a measuring line and its size; none when
   * absent.
   */
  readonly spacing?: readonly SpacingGuide[];
  /**
   * The sizes a resize shares with other blocks, each marked on every block that holds it (#1818).
   */
  readonly sizes?: readonly SizeGuide[];
  readonly dropTarget: Rect | null;
  /**
   * The blocks a connector being dragged crosses (#519), each tinted and outlined in the
   * selection color; none when absent.
   */
  readonly crossed?: readonly Rect[];
  /**
   * The chat's highlight (agent chat 5.27): a halo outside each box, or one outline; none when absent.
   */
  readonly halo?: HaloPlan;
  readonly locks: readonly OverlayLock[];
  /**
   * Other people's and agents' selections, each outlined in their color with their name (#84,
   * ADR-0148); none when absent.
   */
  readonly peerSelections?: readonly OverlayPeerSelection[];
  /**
   * The copies an Alt drag would drop, where the pointer has them (#192); none when absent.
   */
  readonly copies?: readonly Rect[];
  /**
   * The blocks on screen locked in place, each drawn with a padlock badge just outside its top
   * right corner (#136); none when absent.
   */
  readonly badges?: readonly Rect[];
  /**
   * The blocks on screen that link somewhere (#226), where they are drawn, each with a link
   * badge at its bottom right corner; none when absent.
   */
  readonly linkBadges?: readonly Rect[];
  /**
   * The folded blocks on screen (#550, ADR-0139), each with how many blocks its fold puts away,
   * drawn as a count under its bottom edge; none when absent.
   */
  readonly foldBadges?: readonly FoldBadge[];
  /**
   * The chips the selected blocks carry inside their bottom start corners (#1898, blocks K12), each
   * with the word it says; none when absent.
   */
  readonly statusChips?: readonly StatusChip[];
  /**
   * The blocks on screen that show reactions (#232, ADR-0184), where they are drawn, each with its
   * emoji and who chose them, drawn as pills under its bottom left corner; none when absent.
   */
  readonly reactionRows?: readonly ReactionRow[];
  /**
   * Who the viewer is, which marks their own reactions; null when not known.
   */
  readonly reactionSelf?: Reactor | null;
  /**
   * The pill the pointer rests on, whose tooltip names who reacted; null for none.
   */
  readonly reactionHover?: ReactionHover | null;
  /**
   * The box a drag with an add tool draws, dashed (a text block's width, #171); none when absent.
   */
  readonly draft?: Rect | null;
  /**
   * The draft's fill, drawn see-through under its dashed line: a sticky about to be placed
   * (#150); none for an outline alone.
   */
  readonly draftFill?: number;
  /**
   * Paints the block an add tool's drag is drawing at the draft, see-through (ADR-0417 P2).
   */
  readonly paintDraft?: DraftPaint | null;
  /**
   * A short label beside the pointer while a handle is dragged: a text block's width, or its
   * type size while a corner scales it (#171); none when absent.
   */
  readonly label?: OverlayLabel | null;
  /**
   * The width and height of the box being resized, in a pill under it (#72); none when absent.
   */
  readonly size?: SizeReadout | null;
  /**
   * Blocks a link went to (#225), each ringed in the selection color at `strength`, from 1 down
   * to 0 over a second; none when absent.
   */
  readonly flashes?: readonly FlashRing[];
  /**
   * The find bar's matches on screen (#210), each outlined in the find color, the current one
   * heavier; none when absent.
   */
  readonly found?: readonly FoundRing[];
  /**
   * The selected connectors and the one under the pointer, drawn in the selection blue (#44);
   * none when absent.
   */
  readonly connectors?: OverlayConnectors | null;
  /**
   * The points a dragged connector end snaps to on the block under it (#48); none when absent.
   */
  readonly snapPoints?: readonly { readonly x: number; readonly y: number }[];
  /**
   * The connection dots of the hovered block and the block selected alone (#113); none when
   * absent.
   */
  readonly dots?: readonly { readonly x: number; readonly y: number }[];
  /**
   * The plus circles of a mind map's node hovered or selected alone (#1902), drawn in place of its
   * connection dots; none when absent.
   */
  readonly mapPluses?: readonly { readonly x: number; readonly y: number }[];
  /**
   * Where a click on the connection dot under the pointer would add a connected copy, and the
   * line to it (#79), drawn faintly; none when absent.
   */
  readonly ghost?: OverlayGhost | null;
  /**
   * The connection dot under the pointer, growing (#1726); none when absent.
   */
  readonly grownDot?: GrownDot | null;
  /**
   * How opaque the selection's lines and handles are while they fade in (#1724), 0 to 1; 1 when
   * absent.
   */
  readonly selectionAlpha?: number;
  /**
   * How opaque the alignment guides and spacing marks are while they fade in or pulse on a snap
   * (#1724), 0 to 1; 1 when absent.
   */
  readonly guideAlpha?: number;
  /**
   * The handle that grows, or none.
   */
  readonly handle?: OverlayHandle | null;
}

/**
 * A quick create's preview: the copy's box and the line from the dot's side to it, in board
 * units.
 */
export interface OverlayGhost {
  readonly rect: Rect;
  /**
   * The dashed line to it; none for a dropped line's block, whose line is drawn already (#528).
   */
  readonly line?: readonly [
    { readonly x: number; readonly y: number },
    { readonly x: number; readonly y: number },
  ];
  /**
   * How opaque it is while it fades in (#1726), 0 to 1; 1 when absent.
   */
  readonly alpha?: number;
}

/**
 * A label the overlay draws in a pill, its top left corner at a board point.
 */
export interface OverlayLabel {
  readonly text: string;
  readonly at: { readonly x: number; readonly y: number };
}

/**
 * The colors and font the overlay draws with, as 0xRRGGBB numbers.
 */
export interface OverlayStyle {
  readonly selection: number;
  /**
   * The find bar's outline (#210); the selection's color when absent.
   */
  readonly find?: number;
  /**
   * The agent's color, the edge line of the chat's highlight; the selection's color when absent.
   */
  readonly assistant?: number;
  readonly guide: number;
  readonly handleFill: number;
  readonly font: string;
  /**
   * The canvas's own color, drawn one pixel wide just inside each selection and hover line, so
   * the line shows on any fill, the selection blue included (ADR-0055).
   */
  readonly halo: number;
  /**
   * A padlock badge's disc, and its edge and padlock (#136).
   */
  readonly lockFill: number;
  readonly lockInk: number;
  /**
   * The selection outlines' width in pixels: 1, or 2 for more contrast (#230). 1 when absent.
   */
  readonly lineWidth?: number;
  /**
   * The handles', fills' and previews' tokens (#1724); the light theme's when absent.
   */
  readonly marks?: OverlayTokens;
  /**
   * The sizes of a selected line's stretch marks (#1831); the light theme's when absent.
   */
  readonly line?: LineTokens;
  /**
   * The card's color, the ink on a pill of the guide color; the padlock's disc when absent.
   */
  readonly card?: number;
  /**
   * A connector's color, the ghost's dashed line (4.14); the selection's when absent.
   */
  readonly connector?: number;
  /**
   * The ink of the rotate handle's arrow, the card's foreground; the padlock's ink when absent.
   */
  readonly ink?: number;
  /**
   * The monospace typeface an equal gap's size is written in (#1818); `font` when absent.
   */
  readonly mono?: string;
  /**
   * The edge of a mind map node's plus circles, `border` (#1902); the guide's color when absent.
   */
  readonly border?: number;
  /**
   * The plus in a mind map node's plus circles, `muted-foreground` (#1902); the padlock's ink when
   * absent.
   */
  readonly muted?: number;
}

/**
 * What the selection is drawn from in one frame.
 */
export interface SelectionInput {
  /**
   * The selected blocks' rectangles as drawn now, a dragged block where the drag has it.
   */
  readonly selected: readonly Rect[];
  /**
   * The box around `selected` when the caller already has it (#1105), else worked out from them.
   */
  readonly bounds?: Rect | undefined;
  /**
   * The gesture under way that changes how the selection is drawn, or null.
   */
  readonly gesture: SelectionGesture | null;
  /**
   * Whether handles may show: the select tool, with no edit open.
   */
  readonly handlesAllowed: boolean;
  /**
   * The board on screen, in board units: blocks outside it are not outlined.
   */
  readonly view: Rect;
  /**
   * The handles the selection's box shows, from its kinds' rules and its size on screen.
   */
  readonly handlesOf: (bounds: Rect) => readonly HandlePoint[];
}

/**
 * What the hover is drawn from in one frame.
 */
export interface HoverInput {
  /**
   * The block under the pointer's rectangle as drawn, or undefined for none.
   */
  readonly rect: Rect | undefined;
  /**
   * Whether that block is selected, or being edited: neither is outlined again.
   */
  readonly selected: boolean;
  readonly edited: boolean;
  /**
   * Whether the select tool is in use; other tools outline nothing.
   */
  readonly selectTool: boolean;
  /**
   * Whether the block holds others (a frame), whose outline is two pixels wide; its rules' layer
   * 0 says so too.
   */
  readonly container?: boolean;
  /**
   * The block's kind's rules, when the scene has them: a layer of 0 holds others, and
   * `hoverOutline` false outlines nothing on hover (ADR-0442). Left out, a card that is outlined.
   */
  readonly rules?: {
    readonly layer: number;
    readonly hoverOutline: boolean;
    readonly gathers?: boolean;
  } | undefined;
  /**
   * The color of whoever else holds the block, or null when nobody else does.
   */
  readonly holderColor: number | null;
  /**
   * The selection blue.
   */
  readonly selection: number;
}

/**
 * Where the overlay puts its canvas: a page element, or anything that takes a child the same
 * way.
 */
export interface OverlayHost {
  appendChild(canvas: HTMLCanvasElement): unknown;
}

/**
 * A board rectangle in screen pixels, snapped to half pixels so one pixel lines are crisp.
 */
export type ToScreen = (rect: Rect) => Rect;

/**
 * A block a link went to, ringed while it flashes (#225).
 */
export interface FlashRing {
  readonly rect: Rect;
  readonly strength: number;
}

/**
 * A match of the find bar (#210), outlined where it is drawn; the current one has the heavier line.
 */
export interface FoundRing {
  readonly rect: Rect;
  readonly current: boolean;
  /**
   * The block's corner radius in board units, which the ring follows (#1809); square when absent.
   */
  readonly radius?: number;
  /**
   * The block's true edge when it is not its box (#1825): the ring follows it. The box when absent.
   */
  readonly ring?: OutlineRing | undefined;
}

/**
 * How far outside a flashing block its ring is drawn, and how wide, in screen pixels.
 */
export const FLASH_RING = Object.freeze({ gap: 4, width: 3 });
