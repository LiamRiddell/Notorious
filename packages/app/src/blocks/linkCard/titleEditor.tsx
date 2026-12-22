/**
 * @module
 * Renaming a link card where its name sits (link-card.md section 18, criterion 2): the card's
 * block header above it becomes the header's pill with a one line field for the name
 * (`HeaderField`, design specification §3.5), the whole name selected so typing replaces it, as in
 * the reference whiteboard. The card stays drawn under the pill. Enter, Escape and a click away
 * keep the typed name; a name past 500 characters is refused with a note, never cut. The name is
 * the card's own title, plain text in its own direction, and it wins over the title a page or a
 * video's provider gives; emptied, the card is named by its site again.
 */
import { memo, type ReactNode } from "react";
import { LINK_CARD } from "@notorious/model/blocks";
import { HeaderField } from "../shared/boardHeader.tsx";
import type { BlockEditorProps } from "../shared/contract.ts";
import { titleField } from "../shared/fieldBehaviors.ts";
import { TextField } from "../shared/textField.tsx";
import { LinkCardBody } from "./card.tsx";

/**
 * The name field: Enter keeps the name and leaves.
 */
const NAME = titleField("link.nameLabel", "link.untitled", { enter: "leave" });

/**
 * The link card's header icon, from its interaction row.
 */
const LINK_ICON = LINK_CARD.interaction.header?.icon ?? "link";

/**
 * A link card's name being edited in its header's place, over the card.
 */
export const LinkCardTitleEditor = memo(function LinkCardTitleEditor(
  props: BlockEditorProps,
): ReactNode {
  const { block, link, results } = props;
  return (
    <div style={{ position: "relative", width: block.w }}>
      <HeaderField icon={LINK_ICON}>
        <TextField link={link} field="title" behavior={NAME} />
      </HeaderField>
      <LinkCardBody block={block} results={results} />
    </div>
  );
});
