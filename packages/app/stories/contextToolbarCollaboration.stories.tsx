/**
 * @module
 * The context toolbar while an agent works on the selection (#83), run in both themes: the agent
 * holds, folds and lets go of the selected note; and a held sticky beside a note is skipped by
 * Lock, which says so. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  agentHoldsAndFolds,
  partHeldActsOnTheRest,
} from "../../../storybook/harness/collaborationPlays.ts";

/**
 * One block of each kind at 100% with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Collaboration",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * An agent holds the selected note, folds it and lets go.
 */
export const AgentHolds: Story<BoardStoryArgs> = {
  name: "Agent holds and folds the note",
  play: agentHoldsAndFolds,
};

/**
 * A note and a held sticky: Lock locks the note and says what it skipped.
 */
export const PartHeld: Story<BoardStoryArgs> = {
  name: "Part of the selection held",
  play: partHeldActsOnTheRest,
};
