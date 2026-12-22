/**
 * @module
 * Another mouse button pressed mid-gesture (#470), in both themes: a middle or right press and
 * release while the left button drags a card, resizes a frame, draws a marquee or draws a
 * connector changes nothing. The gesture commits once, at the left release, the view does not
 * move and no menu opens. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  connectorKeepsGoing,
  dragKeepsGoing,
  marqueeKeepsGoing,
  resizeKeepsGoing,
} from "../../../storybook/harness/secondButtonPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One block of each kind at 50%, with the context toolbar and the menu, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Second button",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A card dragged with the left button keeps going through a middle or right press.
 */
export const Drag: Story<BoardStoryArgs> = {
  name: "During a drag",
  play: dragKeepsGoing,
};

/**
 * A frame resized by its handle keeps going through a middle or right press.
 */
export const Resize: Story<BoardStoryArgs> = {
  name: "During a resize",
  play: resizeKeepsGoing,
};

/**
 * A marquee drawn on the empty board keeps going through a middle or right press.
 */
export const Marquee: Story<BoardStoryArgs> = {
  name: "During a marquee",
  play: marqueeKeepsGoing,
};

/**
 * A connector drawn with the line tool keeps going through a middle or right press.
 */
export const Connector: Story<BoardStoryArgs> = {
  name: "During a connector",
  play: connectorKeepsGoing,
};
