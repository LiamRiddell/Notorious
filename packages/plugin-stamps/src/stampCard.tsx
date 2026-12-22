/**
 * @module
 * A stamp's card close up (#1310, ADR-0330): the same disc the canvas draws further out, as the
 * DOM draws it at 35% and above. An emoji stamp is its emoji on the card's color ringed in its
 * tone; a label stamp (a +1, a number) is its label in white on its tone. The mark is the stamp's
 * own fixed text, never anything a writer typed. The card is inert: a press reaches the board,
 * which selects it. It names the stamp and who placed it for a screen reader, from the server's
 * stamp (ADR-0226), cleaned as a sticky's author is.
 */
import { memo, type ReactNode } from "react";
import { authorLabel } from "@notorious/model/blocks";
import { stampFace, stampMarkShare, stampOf } from "./stampDefinition.ts";
import { type CardBodyProps, side } from "@notorious/app/plugin";
import { translate } from "./stampsWords.ts";
import { STAMP_LOOKS, stampValues } from "./stampLooks.ts";

/**
 * The stamp's read-only card.
 */
export const StampCard = memo(function StampCard(props: CardBodyProps): ReactNode {
  const { block } = props;
  const stamp = stampOf(block);
  const face = stampFace(stamp);
  const diameter = Math.min(side(block.w), side(block.h));
  const ring = Math.max(1, diameter / 12);
  const label = face.drawn === "label";
  const name = translate(STAMP_LOOKS[stamp].words, stampValues(stamp));
  const placer = authorLabel(block.created);
  return (
    <div
      data-stamp-card={stamp}
      role="img"
      aria-label={translate("stamp.cardLabel", { stamp: name, name: placer })}
      style={{
        width: side(block.w),
        height: side(block.h),
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        pointerEvents: "none",
      }}
    >
      <div
        aria-hidden="true"
        style={{
          width: diameter,
          height: diameter,
          boxSizing: "border-box",
          borderRadius: "50%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: label ? face.tone : "var(--card)",
          border: label ? "none" : `${ring}px solid ${face.tone}`,
          color: label ? "var(--foreground-on-color)" : "var(--card-foreground)",
          fontFamily: "var(--font-sans)",
          fontWeight: 600,
          fontSize: diameter * stampMarkShare(face),
          lineHeight: 1,
          userSelect: "none",
        }}
      >
        {face.mark}
      </div>
    </div>
  );
});
