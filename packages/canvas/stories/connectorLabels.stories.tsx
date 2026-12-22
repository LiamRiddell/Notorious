/**
 * @module
 * Connector labels (#67, #108) on the real board in both themes: a short label, a long one that
 * wraps, two on an elbowed line, one turned with its line, one right to left, and a line from
 * before labels had places; typed in place, and dragged along a line. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  connectorLabels,
  labelDraggedAlong,
  labelTypedInPlace,
} from "../../../storybook/harness/lineLabelPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The labels board, fitted.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Board/Connector labels",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "line-labels", count: 0 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Every label at its place along its line.
 */
export const Labels: Story<BoardStoryArgs> = {
  name: "Labels on lines",
  play: () => connectorLabels(),
};

/**
 * A double click on a line, typing and Enter: a label there, edited in place.
 */
export const TypedInPlace: Story<BoardStoryArgs> = {
  name: "Typed in place",
  play: () => labelTypedInPlace(),
};

/**
 * A label dragged past the start of its line stops there; a double click adds a second.
 */
export const DraggedAlong: Story<BoardStoryArgs> = {
  name: "Dragged along the line",
  play: () => labelDraggedAlong(),
};
