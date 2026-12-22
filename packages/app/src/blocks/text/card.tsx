/**
 * @module
 * A text block's card as the kit draws it: the kit's TextBlock holding the block's text in its
 * own type size, typeface, color and alignment, as wide as its text in auto width or wrapping at
 * its box in fixed width (look.ts), with "Type something" in the subtle color while it is empty.
 * Its marks and lists are drawn as its editor draws them (ADR-0121), and a checklist line's box
 * takes a press at rest: it runs `board.text.check`, one change and one undo step (#1740).
 */
import { memo, type ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "../shared/worded.ts";
import type { CardBodyProps } from "../shared/contract.ts";
import { textLook } from "./look.ts";
import { ListedText } from "../shared/listedText.tsx";
import { useCheckLine } from "../shared/checkLine.ts";

/**
 * The text block's read-only card.
 */
export const TextCard = memo(function TextCard(props: CardBodyProps): ReactNode {
  const { block } = props;
  const translate = useTranslate();
  const look = textLook(block);
  const onCheck = useCheckLine(block.id);
  return (
    <Nui.TextBlock
      className={look.className}
      style={look.style}
      align={look.align}
      placeholder={translate("text.tip")}
    >
      {block.text === ""
        ? block.text
        : (
          <ListedText text={block.text} marks={block.marks} lines={block.lines} onCheck={onCheck} />
        )}
    </Nui.TextBlock>
  );
});
