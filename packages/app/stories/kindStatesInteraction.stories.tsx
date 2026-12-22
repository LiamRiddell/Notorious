/**
 * @module
 * The Pressed, Focus and Reduced motion interaction stories of the shape, the image and the drawing
 * (#1909, S2, #1749), in both themes, played on the real board by the id of the kind's block: the
 * selection's bottom right handle held and let go, the keyboard on the board's stop with the block
 * selected, and the handle keeping its size under reduced motion. They are interaction tests, not still pictures
 * ([design-philosophy.md](../../../docs/product/design-philosophy.md), principle 4).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  handleIsPressedWhileHeld,
  handleKeepsItsSizeWhenStill,
  keyboardStopKeepsTheSelection,
} from "../../../storybook/harness/kindHandlePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Kind states/Pressed, focus and reduced motion",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1, chrome: false, contextUi: false },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The board with its keyboard stop, which a Focus story presses on.
 */
const KEYBOARD = { chrome: true, contextUi: true } as const;

/**
 * A story on `fixture` that plays `play` on block `id` with the arguments `extra`.
 */
function on(
  fixture: BoardStoryArgs["fixture"],
  id: string,
  name: string,
  play: (id: string) => Promise<void>,
  extra: Partial<BoardStoryArgs> = {},
): Story<BoardStoryArgs> {
  return { name, args: { fixture, ...extra }, play: () => play(id) };
}

export const ShapePressed = on(
  "shape-flow",
  "shape-plan",
  "Shape, pressed",
  handleIsPressedWhileHeld,
);
export const ShapeFocus = on(
  "shape-flow",
  "shape-plan",
  "Shape, focus",
  keyboardStopKeepsTheSelection,
  KEYBOARD,
);
export const ShapeReducedMotion = on(
  "shape-flow",
  "shape-plan",
  "Shape, reduced motion",
  handleKeepsItsSizeWhenStill,
);
export const ImagePressed = on("pictures", "image-alt", "Image, pressed", handleIsPressedWhileHeld);
export const ImageFocus = on(
  "pictures",
  "image-alt",
  "Image, focus",
  keyboardStopKeepsTheSelection,
  KEYBOARD,
);
export const ImageReducedMotion = on(
  "pictures",
  "image-alt",
  "Image, reduced motion",
  handleKeepsItsSizeWhenStill,
);
export const DrawingPressed = on(
  "drawings",
  "stroke-wave",
  "Drawing, pressed",
  handleIsPressedWhileHeld,
);
export const DrawingFocus = on(
  "drawings",
  "stroke-wave",
  "Drawing, focus",
  keyboardStopKeepsTheSelection,
  KEYBOARD,
);
export const DrawingReducedMotion = on(
  "drawings",
  "stroke-wave",
  "Drawing, reduced motion",
  handleKeepsItsSizeWhenStill,
);
