/**
 * @module
 * Renaming an image where its name sits (#1898, ADR-0450): the image's block header above it
 * becomes the header's pill with a one line field for the name, the whole name selected so typing
 * replaces it, from F2 and a double press on the header's name, as the frame's is. The pill is the
 * same size on screen at every zoom, as the header the board draws there. Enter, Escape and a click
 * away keep the typed name; a name past the title's limit is refused with a note, never cut.
 */
import { type CSSProperties, memo, type ReactNode } from "react";
import { IMAGE } from "./imageDefinition.ts";
import { type BlockEditorProps, HeaderField, titleField } from "@notorious/app/plugin";
import { TextField } from "@notorious/app/fieldEditor";
import { translate } from "./imagesWords.ts";

/**
 * The name field: Enter keeps the name and leaves.
 */
const NAME = titleField(() => translate("image.nameLabel"), () => translate("image.untitled"), {
  enter: "leave",
});

/**
 * The image's header icon, from its interaction row.
 */
const IMAGE_ICON = IMAGE.interaction.header?.icon ?? "image";

/**
 * The box the pill is drawn from: the image's top left corner, as wide as the image.
 */
function boxOf(width: number): CSSProperties {
  return { position: "relative", width };
}

/**
 * An image's name being edited in its header's place.
 */
export const ImageNameEditor = memo(function ImageNameEditor(props: BlockEditorProps): ReactNode {
  const { block, link } = props;
  return (
    <div style={boxOf(block.w)}>
      <HeaderField icon={IMAGE_ICON}>
        <TextField link={link} field="title" behavior={NAME} />
      </HeaderField>
    </div>
  );
}, (previous, next) => previous.block.w === next.block.w && previous.link === next.link);
