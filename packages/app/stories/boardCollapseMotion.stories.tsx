/**
 * @module
 * Collapsing and expanding with motion and the hover peek of a collapsed card (#771, ADR-0189),
 * run in both themes: a note's height animates over 150 ms close up and where the scene draws it,
 * asking for less motion changes it at once, and resting on a collapsed note shows its body. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  cardFoldsOverTime,
  drawnCardFoldsOverTime,
  reducedMotionFoldsAtOnce,
} from "../../../storybook/harness/collapseMotionPlays.ts";
import {
  peekClosesOnEscapeAndPress,
  peekOpensAfterTheDelay,
  peekStaysClosedWhenNotAsked,
} from "../../../storybook/harness/peekPlays.ts";

/**
 * The one note board, close up.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/CollapseMotion",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "note", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Close up, the page animates the note's height.
 */
export const CardFolds: Story<BoardStoryArgs> = {
  name: "The note folds over time",
  play: cardFoldsOverTime,
};

/**
 * Zoomed out, the scene animates the note's outline.
 */
export const DrawnCardFolds: Story<BoardStoryArgs> = {
  name: "The drawn note folds over time",
  play: drawnCardFoldsOverTime,
};

/**
 * With less motion asked for, the note changes at once.
 */
export const ReducedMotion: Story<BoardStoryArgs> = {
  name: "Less motion folds at once",
  play: reducedMotionFoldsAtOnce,
};

/**
 * Resting on a collapsed note shows its body after the delay; moving off closes it.
 */
export const PeekOpens: Story<BoardStoryArgs> = {
  name: "A collapsed note peeks after the delay",
  play: peekOpensAfterTheDelay,
};

/**
 * Escape and a press close the peek.
 */
export const PeekCloses: Story<BoardStoryArgs> = {
  name: "Escape and a press close the peek",
  play: peekClosesOnEscapeAndPress,
};

/**
 * An open card, and a pointer only passing, open no peek.
 */
export const PeekNotAsked: Story<BoardStoryArgs> = {
  name: "No peek when it is not asked for",
  play: peekStaysClosedWhenNotAsked,
};
