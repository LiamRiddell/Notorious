/**
 * @module
 * The sticky's own toolbar sections (#116, ADR-0116): its shape first, as the reference
 * whiteboard's sticky bar starts, a menu naming the shape the selection has (Square, Rectangle,
 * Mixed) whose choices run
 * `board.sticky.shape` on every selected sticky as one change, each keeping its height and its
 * middle. Then its size (#43), a menu naming the letter every selected sticky is, S, M or L,
 * and nothing when they differ or one was resized by hand, whose choices run `board.sticky.size`
 * the same way. Then Show author (#206, ADR-0185), a toggle that is on when every selected sticky
 * shows who last changed its text, off when none does and mixed between, running
 * `board.block.style` with `showAuthor`. Then its tags (#231, ADR-0123): a button opening the tags popover,
 * the board's tags as a checklist over the selected stickies with a field to search or make one.
 * Each is an agent's tool too.
 */
import {
  HANDWRITTEN_FONT_FAMILY,
  STICKY_SHAPES,
  STICKY_SIZE_NAMES,
  type StickyShape,
  type StickySizeName,
  stickySizeNameOf,
} from "@notorious/model/blocks";
import {
  type ControlChoice,
  type ControlState,
  SECTION_GROUP,
  SECTION_ORDER,
  selectionToggle,
  selectionValue,
  selectionValues,
  type SelectionView,
  type ToolbarControl,
  type ToolbarSection,
} from "@notorious/app/plugin";
import { type StickyWordId, worded } from "./stickyWords.ts";
import { stickyShapeOfBlock } from "./stickyDefinition.ts";

/**
 * Each shape's words (as a message) and glyph: the kit's square, and the rectangle the shapes'
 * outlines register with the kit when the page starts.
 */
const SHAPE_LOOKS: Readonly<Record<StickyShape, { name: StickyWordId; icon: string }>> = Object
  .freeze({
    square: Object.freeze({ name: "bar.sticky.square", icon: "square" }),
    rectangle: Object.freeze({ name: "bar.sticky.rectangle", icon: "ms:shape_rectangle" }),
  });

/**
 * The shape every selected sticky has, or `mixed` when they differ.
 */
export function stickyShapeState(selection: SelectionView): ControlState {
  return selectionValue(selection.blocks, "stickyShape");
}

/**
 * The one input giving every selected sticky `shape`, or none for no sticky.
 */
function shapeInputs(shape: StickyShape): (selection: SelectionView) => readonly unknown[] {
  return (selection) => {
    const ids = selection.blocks.map((block) => block.id);
    return ids.length === 0 ? [] : [{ ids, shape }];
  };
}

/**
 * Each shape as a choice of the shape menu.
 */
export const STICKY_SHAPE_CHOICES: readonly ControlChoice[] = Object.freeze(
  STICKY_SHAPES.map((shape): ControlChoice =>
    worded<ControlChoice>(SHAPE_LOOKS[shape].name, {
      id: shape,
      icon: SHAPE_LOOKS[shape].icon,
      command: "board.sticky.shape",
      inputs: shapeInputs(shape),
    })
  ),
);

/**
 * The sticky's shape: a menu drawn as the shape the selection has, Mixed over stickies of both.
 */
export const STICKY_SHAPE_SECTION: ToolbarSection = Object.freeze({
  id: "sticky.shape",
  order: SECTION_ORDER.shapeType,
  priority: 35,
  group: SECTION_GROUP.shape,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.sticky.shape", {
      id: "shape",
      kind: "menu",
      icon: "square",
      action: Object.freeze({ choices: STICKY_SHAPE_CHOICES, shows: "chosen" }),
      state: stickyShapeState,
      enabled: () => true,
    }),
  ]),
});

/**
 * The size letter every selected sticky is exactly, for its shape; undefined when they differ,
 * when one was resized by hand, or for none.
 */
export function stickySizeState(selection: SelectionView): ControlState {
  let found: StickySizeName | undefined;
  for (const block of selection.blocks) {
    const shape = stickyShapeOfBlock(block);
    const name = stickySizeNameOf(shape, block);
    if (name === null || (found !== undefined && found !== name)) return undefined;
    found = name;
  }
  return found;
}

/**
 * The one input giving every selected sticky the size `size`, or none for no sticky.
 */
function sizeInputs(size: StickySizeName): (selection: SelectionView) => readonly unknown[] {
  return (selection) => {
    const ids = selection.blocks.map((block) => block.id);
    return ids.length === 0 ? [] : [{ ids, size }];
  };
}

/**
 * Each size as a choice of the size menu.
 */
export const STICKY_SIZE_CHOICES: readonly ControlChoice[] = Object.freeze(
  STICKY_SIZE_NAMES.map((size): ControlChoice =>
    Object.freeze({
      id: size,
      label: size,
      icon: "maximize",
      command: "board.sticky.size",
      inputs: sizeInputs(size),
    })
  ),
);

/**
 * The sticky's size: a menu naming the letter, or Size when there is none.
 */
export const STICKY_SIZE_SECTION: ToolbarSection = Object.freeze({
  id: "sticky.size",
  order: SECTION_ORDER.shapeType,
  priority: 34,
  group: SECTION_GROUP.shape,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.sticky.size", {
      id: "size",
      kind: "menu",
      icon: "maximize",
      action: Object.freeze({ choices: STICKY_SIZE_CHOICES }),
      state: stickySizeState,
      enabled: () => true,
    }),
  ]),
});

/**
 * The one input setting `showAuthor` to `shown` on every selected sticky, or none for no sticky.
 */
function authorInputs(shown: boolean): (selection: SelectionView) => readonly unknown[] {
  return (selection) => {
    const ids = selection.blocks.map((block) => block.id);
    return ids.length === 0 ? [] : [{ ids, patch: { showAuthor: shown } }];
  };
}

/**
 * Whether the selected stickies show their author: on when all do, off when none does, mixed when
 * they differ, nothing for none.
 */
export function stickyAuthorState(selection: SelectionView): ControlState {
  return selectionToggle(selection.blocks, "showAuthor");
}

/**
 * Show author: a toggle turning the name at every selected sticky's foot on, or off while all
 * show it. Over a mixed selection a press turns it on for all, as the reference whiteboard's
 * toggles set every block to the same value.
 */
export const STICKY_AUTHOR_SECTION: ToolbarSection = Object.freeze({
  id: "sticky.author",
  order: SECTION_ORDER.author,
  priority: 19,
  group: SECTION_GROUP.appearance,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.sticky.showAuthor", {
      id: "author",
      kind: "toggle",
      icon: "user",
      action: Object.freeze({
        command: "board.block.style",
        inputs: authorInputs(true),
        whenOn: Object.freeze({ command: "board.block.style", inputs: authorInputs(false) }),
      }),
      state: stickyAuthorState,
      enabled: () => true,
    }),
  ]),
});

/**
 * Whether the selected stickies are drawn in the handwritten face: on when all are, off when none
 * is, mixed when they differ, nothing for none (#125).
 */
export function stickyHandwrittenState(selection: SelectionView): ControlState {
  const faces = selectionValues(selection.blocks, "fontFamily");
  if (faces.length === 0) return undefined;
  if (faces.length > 1) {
    return faces.every((face) => face === HANDWRITTEN_FONT_FAMILY) ? true : "mixed";
  }
  return faces[0] === HANDWRITTEN_FONT_FAMILY;
}

/**
 * The one input setting the typeface of every selected sticky: the handwritten face, or, with
 * `null`, back to the regular one the kind draws in.
 */
function handwrittenInputs(on: boolean): (selection: SelectionView) => readonly unknown[] {
  return (selection) => {
    const ids = selection.blocks.map((block) => block.id);
    const fontFamily = on ? HANDWRITTEN_FONT_FAMILY : null;
    return ids.length === 0 ? [] : [{ ids, patch: { fontFamily } }];
  };
}

/**
 * Aa: the reference whiteboard's sticky has two font styles, regular and handwritten, and this
 * switch gives every selected sticky the one it is not (#125). It is on while the text is
 * handwritten; over a mixed selection a press makes every sticky handwritten. The full list stays
 * with the other text blocks' Font dropdown, and with `board.block.style` for an agent.
 */
export const STICKY_FONT_STYLE_SECTION: ToolbarSection = Object.freeze({
  id: "sticky.fontStyle",
  order: SECTION_ORDER.font,
  priority: 13,
  group: SECTION_GROUP.font,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.sticky.fontStyle", {
      id: "fontStyle",
      kind: "toggle",
      icon: "type",
      action: Object.freeze({
        command: "board.block.style",
        inputs: handwrittenInputs(true),
        whenOn: Object.freeze({ command: "board.block.style", inputs: handwrittenInputs(false) }),
      }),
      state: stickyHandwrittenState,
      enabled: () => true,
    }),
  ]),
});

/**
 * The sticky's tags: the tag glyph, opening the tags popover over the selected stickies (#231).
 */
export const STICKY_TAGS_SECTION: ToolbarSection = Object.freeze({
  id: "sticky.tags",
  order: SECTION_ORDER.tags,
  priority: 30,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.sticky.tags", {
      id: "tags",
      kind: "popover",
      icon: "tag",
      action: Object.freeze({ tags: true }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});
