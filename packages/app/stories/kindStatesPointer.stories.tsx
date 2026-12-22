/**
 * @module
 * The pointer and several-selected states of the shape, the image and the drawing (#1909, K9), one
 * story each in both themes: the block under the pointer outlined and the line going with it (a
 * shape and an image; a drawing is hit on its stroke, which a play with no pointer path does not
 * name), and two blocks of the kind selected together under one box. An image's text is found from the bar as
 * the other kinds' is. The kinds' other states are in `kindStates.stories.tsx` and
 * `kindStatesPeople.stories.tsx`.
 */
import {
  foundKindRingsItsBlock,
  hoveredKindOutlinesItself,
  severalOfAKindShareOneBox,
} from "../../../storybook/harness/kindStatePlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Kind states/Pointer and several",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1, contextUi: true, chrome: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story on `fixture` that plays `play` with `subject`: a block's id or a kind.
 */
function on(
  fixture: BoardStoryArgs["fixture"],
  name: string,
  subject: string,
  play: (subject: string) => Promise<void>,
): Story<BoardStoryArgs> {
  return { name, args: { fixture }, play: () => play(subject) };
}

export const ShapeHover = on(
  "shape-flow",
  "Shape, hovered",
  "shape-plan",
  hoveredKindOutlinesItself,
);
export const ImageHover = on("pictures", "Image, hovered", "image-alt", hoveredKindOutlinesItself);
export const ShapeSeveral = on(
  "basic-shapes",
  "Shapes, two selected",
  "shape",
  severalOfAKindShareOneBox,
);
export const ImageSeveral = on(
  "pictures",
  "Images, two selected",
  "image",
  severalOfAKindShareOneBox,
);
export const DrawingSeveral = on(
  "drawings",
  "Drawings, two selected",
  "stroke",
  severalOfAKindShareOneBox,
);
export const ImageFound = on(
  "pictures",
  "Image, a search match",
  "image-alt",
  foundKindRingsItsBlock,
);
