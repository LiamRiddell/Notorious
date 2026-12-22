/**
 * @module
 * A sticky's card as the kit draws it: the kit's Sticky in the sticky's own color when it has
 * one (its fill, with the color's paired ink, #214), otherwise in the board's sticky tone
 * (tone.ts), holding its title, when it has one, as a bold first line of its text, laid out as
 * its style says (centered by default, as the reference whiteboard does). The sticky keeps its
 * stored width and height, and its text is fitted inside it (#106, shared/fittedText.ts): the
 * largest size that fits with font size Auto, the same size the canvas draws below 35%; text that
 * does not fit even at the smallest size is clipped with a fade, its whole text kept in the editor
 * and in exports. Its tags show as chips along its bottom edge (#231, ADR-0123), its text fitted in
 * the room above them.
 */
import { memo, type ReactNode, useContext } from "react";
import type { TextMark } from "@notorious/model/blocks";
import { Nui } from "@notorious/ui/kit";
import {
  type CardBodyProps,
  cardStyle,
  MarkedText,
  TagChips,
  useFontsVersion,
} from "@notorious/app/plugin";
import { STICKY } from "./stickyDefinition.ts";
import {
  fittedSticky,
  stickyAuthorBoxStyle,
  stickyBoxStyle,
  stickyTagLift,
  stickyTextHeight,
  stickyTextStyle,
} from "./stickyFittedText.ts";
import { StickyAuthorLine } from "./stickyAuthorLine.tsx";
import { stickyPaperStyle, StickyToneContext } from "./stickyTone.ts";

/**
 * The kit draws a sticky's text through its InlineText, which sets `text-align: start` on its
 * own box, so the alignment `cardStyle` puts on the card would stop there and the text would sit
 * at the start while its editor, the canvas and the style say centered. This class hands the
 * card's alignment on to that box, marked important because the kit's sheet is not in a cascade
 * layer and Tailwind's utilities are.
 */
export const STICKY_TEXT_FOLLOWS_CARD = "[&_.nui-inline-text]:[text-align:inherit]!";

/**
 * The sticky's marks counted in the text it is fitted with: after its title and the line break
 * that follows it when it has a title (ADR-0121).
 */
function bodyMarks(block: CardBodyProps["block"], titleEnd: number): readonly TextMark[] {
  const marks = block.marks ?? [];
  const shift = titleEnd === 0 ? 0 : titleEnd + 1;
  return shift === 0 ? marks : marks.map((mark) => ({
    ...mark,
    from: mark.from + shift,
    to: mark.to + shift,
  }));
}

/**
 * The sticky's read-only card.
 */
export const StickyCard = memo(function StickyCard(props: CardBodyProps): ReactNode {
  const { block } = props;
  const tone = useContext(StickyToneContext);
  // Fitted again when a font loads, so the text never keeps a fallback's widths (#613).
  useFontsVersion();
  const fit = fittedSticky(block);
  const css = cardStyle(STICKY, block.style);
  const title = fit.text.slice(0, fit.titleEnd);
  return (
    <Nui.Sticky
      width={block.w}
      tone={tone}
      className={STICKY_TEXT_FOLLOWS_CARD}
      style={{
        ...stickyPaperStyle(css, block.style),
        ...stickyBoxStyle(block),
        ...stickyAuthorBoxStyle(block),
      }}
      data-fit={fit.fits ? "fits" : "clipped"}
      data-font-size={fit.fontSize}
    >
      <div
        className="nui-sticky__fit"
        data-sticky-text=""
        {...(fit.fits ? {} : {
          "data-clip-reason":
            "text longer than the sticky holds at its smallest size is cut; the editor shows all of it",
        })}
        style={{ ...stickyTextStyle(fit, stickyTextHeight(block)), fontFamily: css.fontFamily }}
      >
        {title === "" ? null : <span className="font-semibold">{title}</span>}
        <MarkedText text={fit.text} marks={bodyMarks(block, fit.titleEnd)} from={fit.titleEnd} />
      </div>
      <TagChips chips={block.chips} lift={stickyTagLift(block)} />
      <StickyAuthorLine block={block} />
    </Nui.Sticky>
  );
});
