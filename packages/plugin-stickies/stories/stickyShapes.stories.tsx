/**
 * @module
 * A sticky's shape and size (#116, #43), run in both themes: a square sticky, a rectangle, a
 * square one made a rectangle from its bar's shape menu, and all three made M from its size menu. Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  shapeRowChecksTheShape,
  stickiesToMedium,
  stickyBecomesRectangle,
} from "../../../storybook/harness/stickyShapePlays.ts";

/**
 * The sticky shapes board at 100% with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Sticky/Shapes",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "shaped-stickies", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A square sticky and a rectangle.
 */
export const Shapes: Story<BoardStoryArgs> = {
  name: "Square and rectangle",
};

/**
 * A square sticky made a rectangle from its bar.
 */
export const SwitchShape: Story<BoardStoryArgs> = {
  name: "Switch to rectangle",
  play: stickyBecomesRectangle,
};

/**
 * Three S stickies made M from the size menu, and undone.
 */
export const SizePresets: Story<BoardStoryArgs> = {
  name: "Size presets",
  play: stickiesToMedium,
};

/**
 * The Shape row in More checks the shape the selected stickies have, and none when they differ.
 */
export const ShapeRowChecks: Story<BoardStoryArgs> = {
  name: "Shape row checks the shape",
  play: shapeRowChecksTheShape,
};
