/**
 * @module
 * Editing a text block where it sits, as the reference whiteboard does: the caret goes inside the
 * kit's TextBlock in the block's own type, with the editing frame round it and no handles. In auto
 * width the field grows with the longest line and wraps only at Enter; in fixed width it wraps at
 * the box. Its placeholder, "Type something", shows while it is empty.
 */
import { memo, type ReactNode } from "react";
import { TEXT_RICH } from "@notorious/model/blocks";
import { Nui } from "@notorious/ui/kit";
import type { BlockEditorProps } from "../shared/contract.ts";
import { bodyField } from "../shared/fieldBehaviors.ts";
import { TextField } from "../shared/textField.tsx";
import { autoWidth, textLook } from "./look.ts";

/**
 * The text of an auto-width text block: one line until Enter, however long.
 */
const AUTO_TEXT = bodyField("text.label", "text.tip", {
  slash: true,
  wraps: false,
  marks: TEXT_RICH.marks,
  lists: TEXT_RICH.lists,
});

/**
 * The text of a fixed-width text block, wrapping at its box.
 */
const FIXED_TEXT = bodyField("text.label", "text.tip", {
  slash: true,
  marks: TEXT_RICH.marks,
  lists: TEXT_RICH.lists,
});

/**
 * A text block being edited where it sits on the board.
 */
export const TextEditor = memo(
  function TextEditor(props: BlockEditorProps): ReactNode {
    const { block, link } = props;
    const look = textLook(block);
    // Whether the field wraps is fixed when it mounts; a block's width mode does not change while
    // it is edited, since an edit shows no handles.
    const behavior = autoWidth(block) ? AUTO_TEXT : FIXED_TEXT;
    return (
      <Nui.TextBlock
        className={look.className}
        style={look.style}
        align={look.align}
        handles={false}
      >
        <TextField link={link} field="text" behavior={behavior} />
      </Nui.TextBlock>
    );
  },
  (previous, next) =>
    previous.block.w === next.block.w && previous.block.style === next.block.style &&
    previous.link === next.link,
);
