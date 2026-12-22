/**
 * @module
 * The words the image and note cards say on their own (ADR-0309, #1057): an image whose picture is
 * not shown, and a note's placeholder and Total label, which a picture of the board paints too
 * (#1227); the frame card's are the frames plugin's (ADR-0387). A kind's view may reach only
 * `blocks/shared/` by a relative path, so the catalog is reached from here. Each is asked when the
 * card draws, so it follows the language shown and never holds English in a constant.
 */
import { translate } from "../../language.ts";

/**
 * What an image with no alt text says while its picture is not shown.
 */
export function imagePlaceholderText(): string {
  return translate("imageCard.placeholder");
}

/**
 * What an image whose picture is not in this vault yet says, as the canvas draws it.
 */
export function imageWaitingText(): string {
  return translate("imageCard.waiting");
}

/**
 * What an image whose picture the webview cannot show says, as the canvas draws it.
 */
export function imageFailedText(): string {
  return translate("imageCard.failed");
}

/**
 * What a note with no title shows in its header.
 */
export function untitledNote(): string {
  return translate("note.untitled");
}

/**
 * The label of a note's Total strip.
 */
export function noteTotalLabel(): string {
  return translate("note.total");
}
