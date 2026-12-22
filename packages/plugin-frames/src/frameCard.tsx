/**
 * @module
 * A frame's card as the kit draws it: the kit's Frame, the region the block covers. Its name is
 * drawn by the board above the card at one size on screen at every zoom (the canvas's name
 * labels, as the reference whiteboard and a design tool draw a frame's name), so the kit's own band
 * keeps its place above the region but is not shown: it would grow and shrink with the zoom. It
 * still names the region for assistive technology, as a group rather than the kit's landmark: a
 * board may hold many frames of one name (a frame and its duplicate, #192), and landmarks must be
 * told apart. A frame hiding its contents shows a cover saying so (#128).
 */
import { memo, type ReactNode } from "react";
import { FRAME } from "@notorious/model/blocks";
import { Nui } from "@notorious/ui/kit";
import { type CardBodyProps, FRAME_REGION_BORDER, frameStyle } from "@notorious/app/plugin";
import { COVER_MARK_LARGEST } from "./frameDrawing.ts";
import { translate } from "./framesWords.ts";

/**
 * The height of the kit Frame's own name band, in board units: the card starts this far above the
 * frame's region, which is where the block is, so a frame's card element is this much taller on
 * top than the block. The band is not shown (the header above is the board's), but it still takes
 * its room.
 */
export const KIT_FRAME_BAND = 24;

/**
 * What a frame with no name shows in its band.
 */
function untitledFrame(): string {
  return translate("frameCard.untitled");
}

/**
 * What a frame hiding its contents says on its cover (#128).
 */
function contentHidden(): string {
  return translate("frameCard.hidden");
}

/**
 * The class that hides the kit Frame's own name band, which the board draws instead: the band
 * is the Frame's first child when it carries no state pill, as a card's never does. Written
 * with Tailwind's child variant, since the kit drops a class name holding `>` (kit 19).
 */
export const BAND_DRAWN_BY_BOARD = "*:first:invisible";

/**
 * The frame's read-only card.
 */
export const FrameCard = memo(function FrameCard(props: CardBodyProps): ReactNode {
  const { block } = props;
  const title = block.title === ""
    ? <span style={{ color: "var(--subtle-foreground)" }}>{untitledFrame()}</span>
    : block.title;
  // A frame's own fill takes the place of the kit's region color, so No color is transparent and
  // an opacity shows the board through it, as the canvas draws it (#215).
  const covered = block.contentHidden === true;
  return (
    <Nui.Frame
      title={title}
      width={block.w}
      height={block.h}
      className={`${BAND_DRAWN_BY_BOARD} ${FRAME_REGION_BORDER}`}
      style={frameStyle(FRAME, block.style, covered)}
      role="group"
    >
      {block.contentHidden === true ? <HiddenCover w={block.w} h={block.h} /> : null}
      {block.collapsed ? <CollapsedMark /> : null}
    </Nui.Frame>
  );
});

/**
 * What a collapsed frame says on its header strip (#3511): a chevron and "Content collapsed" at the
 * strip's start, so the empty strip reads as folded and not as an empty frame. The scene answers
 * the press that opens it; the card takes none.
 */
function CollapsedMark(): ReactNode {
  return (
    <div
      data-frame-collapsed=""
      style={{
        position: "absolute",
        insetBlockStart: 0,
        insetInline: 0,
        display: "flex",
        alignItems: "center",
        gap: "var(--space-2)",
        padding: "var(--space-4)",
        color: "var(--subtle-foreground)",
        pointerEvents: "none",
      }}
    >
      <Nui.Icon name="chevron-right" size={16} />
      <span>{translate("frameCard.collapsed")}</span>
    </div>
  );
}

/**
 * The cover of a frame hiding its contents: an eye struck through and "Content hidden" in the
 * middle of its region, a fifth of its smaller side across and never over 96 board units, as the
 * canvas draws the mark when it draws the frame itself.
 */
function HiddenCover(props: { readonly w: number; readonly h: number }): ReactNode {
  const size = Math.max(1, Math.min(COVER_MARK_LARGEST, Math.min(props.w, props.h) / 5));
  return (
    <div
      data-frame-cover=""
      role="img"
      aria-label={contentHidden()}
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: size / 6,
        color: "var(--subtle-foreground)",
        fontSize: Math.max(4, size / 4),
        // A line a little taller than the glyphs, so the label's box holds its text at every frame size.
        lineHeight: 1.25,
        pointerEvents: "none",
      }}
    >
      <Nui.Icon name="eye-off" size={size} />
      <span aria-hidden="true">{contentHidden()}</span>
    </div>
  );
}
