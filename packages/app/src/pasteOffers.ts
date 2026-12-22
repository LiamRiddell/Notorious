/**
 * @module
 * The chip a paste of text offers beside what it just made (#225, #1905, #1833): a pasted block
 * link offers to go to its blocks, Mermaid source pasted as a diagram offers to paste it as a note
 * instead, and a nested list that reads as an outline offers to make a mind map of it. The chip never blocks, and choosing it changes the board as one step the person can
 * undo. Split from the board's clipboard so the clipboard stays under the file size limit.
 */
import { pastedOutline } from "@notorious/commands";
import { blockDefinition, pastedMermaid } from "@notorious/model/blocks";
import { readBlockLink } from "@notorious/protocol";
import type { EditAction } from "./editing/editController/editTypes.ts";
import { translate } from "./language.ts";
import { MIND_MAPS_FEATURE, pageFeatureIsOn } from "./pagePlugins.ts";

/**
 * What the paste offers need of the board's clipboard ports.
 */
export interface PasteOfferPorts {
  offer?(message: string, action: EditAction): void;
  goTo?(board: string, blocks: readonly string[]): void;
}

/**
 * What a paste of text made it hold: the text, whether it was pasted as it is, or laid out some
 * way (`as`).
 */
export interface PastedTextContent {
  readonly text: string;
  readonly asIs?: boolean | undefined;
  readonly as?: string | undefined;
}

/**
 * Offers the way on from text just pasted, and answers whether it offered one: a block link
 * offers to go to its blocks; Mermaid source made into a diagram offers `asNote`, which pastes the
 * same text as a note in its place; a nested list of one root with branches under it offers
 * `asMindMap`, which makes the map of it (#1833) while the shapes and lines that make a map are
 * there to be made. Text pasted as it is or laid out as lines offers none of them.
 */
export function offerForText(
  ports: PasteOfferPorts,
  content: object,
  asNote: (again: { readonly text: string; readonly asIs: true }) => void,
  asMindMap?: (outline: string) => void,
): boolean {
  const offer = ports.offer;
  if (offer === undefined || !("text" in content) || typeof content.text !== "string") {
    return false;
  }
  // A block link goes to its blocks, Mermaid source to a note, a nested list to a mind map.
  const text = content.text;
  const link = readBlockLink(text);
  if (link !== undefined && ports.goTo !== undefined) {
    offer.call(ports, translate("boardClipboard.pastedBlockLink"), {
      label: translate("boardClipboard.goToBlock"),
      run: () => ports.goTo?.(link.board, link.blocks),
    });
    return true;
  }
  const plain = !("as" in content) && !("asIs" in content && content.asIs === true);
  if (plain && blockDefinition("mermaid") !== undefined && pastedMermaid(text) !== undefined) {
    offer.call(ports, translate("boardClipboard.pastedDiagram"), {
      label: translate("boardClipboard.pasteAsNote"),
      run: () => asNote({ text, asIs: true }),
    });
    return true;
  }
  // A list that reads as an outline offers the map of it, only for text pasted plain.
  if (plain && asMindMap !== undefined && offersMindMap(text)) {
    offer.call(ports, translate("boardClipboard.pastedList"), {
      label: translate("boardClipboard.pasteAsMindMap"),
      run: () => asMindMap(text),
    });
    return true;
  }
  return false;
}

/**
 * Whether a paste is a list worth offering as a mind map: it reads as an outline and the shapes
 * a map is made of are on this board (the shapes plugin is on), and mind maps are not held back for
 * quality (ADR-0549).
 */
function offersMindMap(text: string): boolean {
  return pageFeatureIsOn(MIND_MAPS_FEATURE) && blockDefinition("shape") !== undefined &&
    pastedOutline(text) >= 2;
}
