/**
 * @module
 * Collaborators' selections (#84, ADR-0148), run in both themes: a person's and an agent's
 * selected stickies outlined in their colors, stacked outward past the watcher's own selection,
 * a held sticky drawn as its lock, and the outlines kept while cursors are hidden.
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  agentChipFromTheKeyboard,
  agentChipOpensItsThread,
  overlappingChipsAnswerByTheTopOne,
} from "../../../storybook/harness/agentChipPlays.ts";
import { selectionsInTheirColors } from "../../../storybook/harness/peerSelectionPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The sticky colors board.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Collaborators' selections",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A person's and an agent's selections, each in their color, stacked on a shared sticky.
 */
export const InTheirColors: Story<BoardStoryArgs> = {
  name: "Outlined in their colors",
  play: selectionsInTheirColors,
};

/**
 * A press on an agent's name chip opens the agent chat floating; a person's chip, the board and a
 * chip whose agent has left ask for nothing (#1914, #3079).
 */
export const AgentChipOpensItsThread: Story<BoardStoryArgs> = {
  name: "An agent's chip opens the chat",
  play: agentChipOpensItsThread,
};

/**
 * An agent and a person on one sticky draw their chips one over the other; pressed where each shows,
 * the chip on top answers: the agent's opens the chat, the person's opens nothing, whichever
 * is drawn over the other (#1914).
 */
export const AgentChipsOverlap: Story<BoardStoryArgs> = {
  name: "Overlapping chips: the one on top answers",
  play: overlappingChipsAnswerByTheTopOne,
};

/**
 * Tab on the board's stop reaches the agent's chip, ringed in the selection color; Enter opens the
 * chat floating, Escape goes back to the stop, and a chip whose agent has left is gone (#1914).
 */
export const AgentChipFromTheKeyboard: Story<BoardStoryArgs> = {
  name: "An agent's chip from the keyboard",
  args: {
    fixture: "colored",
    count: 0,
    zoom: 1,
    chrome: true,
    contextUi: true,
  },
  play: agentChipFromTheKeyboard,
};
