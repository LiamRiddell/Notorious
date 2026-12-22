/**
 * @module
 * Renaming a frame where its name sits: the frame's block header above it becomes the header's
 * pill with a one line field for the name (`HeaderField`, design specification §3.5), the whole
 * name selected so typing replaces it, as in the reference whiteboard. The pill is the same size on
 * screen at every zoom, as the header the board draws there: the card layer keeps the zoom in the
 * edited card's
 * `--board-zoom` variable, and the pill divides by it, 32 pixels high and 8 above the frame. When
 * the frame's corner is off screen the card layer pins the field to the visible board, so the
 * caret stays in view (#1116). The field scrolls past the title's room rather than wrapping;
 * Enter, Escape and a click away keep the typed name, and a name past 500 characters is refused
 * with a note, never cut. Only the pill is drawn while it is edited, over the header the board
 * draws there and nothing inside the frame.
 */
import { type CSSProperties, memo, type ReactNode } from "react";
import { FRAME } from "@notorious/model/blocks";
import { type BlockEditorProps, HeaderField, titleField } from "@notorious/app/plugin";
import { TextField } from "@notorious/app/fieldEditor";
import { KIT_FRAME_BAND } from "./frameCard.tsx";
import { translate } from "./framesWords.ts";

/**
 * The name field: Enter keeps the name and leaves.
 */
const NAME = titleField(() => translate("frame.nameLabel"), () => translate("frame.untitled"), {
  enter: "leave",
});

/**
 * The frame's header icon, from its interaction row.
 */
const FRAME_ICON = FRAME.interaction.header?.icon ?? "frame";

/**
 * The box the pill is drawn from: the frame's top left corner, as wide as the frame. The card
 * element starts at the kit Frame's name band, `KIT_FRAME_BAND` units above the region, so the
 * box is moved down by it, and the pill sits above the frame's corner where the header does.
 */
function boxOf(width: number): CSSProperties {
  return { position: "relative", top: KIT_FRAME_BAND, width };
}

/**
 * A frame's name being edited in its header's place.
 */
export const FrameNameEditor = memo(function FrameNameEditor(props: BlockEditorProps): ReactNode {
  const { block, link } = props;
  return (
    <div style={boxOf(block.w)}>
      <HeaderField icon={FRAME_ICON}>
        <TextField link={link} field="title" behavior={NAME} />
      </HeaderField>
    </div>
  );
}, (previous, next) => previous.block.w === next.block.w && previous.link === next.link);
