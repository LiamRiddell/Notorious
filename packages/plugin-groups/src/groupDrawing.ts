/**
 * @module
 * The group's drawing (#188, ADR-0126): nothing. A group has no content of its own; its members
 * draw themselves, and the selection outline around them is the overlay's. It is never hit, so a
 * press in the gap between members falls through to the board, as in the reference whiteboard and a
 * design tool. The groups plugin hands it to the page with the group's view (ADR-0392).
 */
import {
  type BlockDrawing,
  canvasWords,
  headerLabel,
  type MapLook,
  type SceneTheme,
  type TextLook,
} from "@notorious/canvas/plugin";
import { GROUP } from "@notorious/model/blocks";

/**
 * A group has no title or text to lay out.
 */
const NO_TEXT: TextLook = Object.freeze({ title: null, body: null });

/**
 * The group's drawing.
 */
export const GROUP_DRAWING: BlockDrawing = Object.freeze({
  kind: GROUP.kind,
  // Its selection box stands off its members by `selection-offset-outset`, as the reference
  // whiteboard pads a group's (parity pass 9, ADR-0418).
  selectionOffset: "outset",
  grip: null,
  // Its header, drawn only while it is selected or hovered: a group has no name of its own.
  nameLabel: headerLabel(GROUP, () => canvasWords().groupName()),
  clickEdits: false,
  drawShape: () => {},
  textLook: (): TextLook => NO_TEXT,
  originalSize: () => null,
  // The minimap leaves a group out; this answers only if something asks.
  mapLook: (_block: unknown, theme: SceneTheme): MapLook => ({
    color: theme.selection,
    outline: false,
  }),
  hits: () => false,
});
