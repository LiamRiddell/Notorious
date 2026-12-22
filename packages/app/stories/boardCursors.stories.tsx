/**
 * @module
 * Collaborators' cursors (#147, #621), run in both themes: a person and an agent in the same
 * colors at 20%, where the scene draws them, and at 100%, over the cards; and a cursor gliding
 * between the points it is sent; with collaborators' cursors hidden, an agent's stays, faint.
 * A cursor saying something shows a bubble under its name (#985, ADR-0238).
 * Every color's cursor is in "Board/Cursor colors".
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  cursorChats,
  cursorGlides,
  cursorsInTheirColors,
  hiddenCursorsKeepAgents,
} from "../../../storybook/harness/peerCursorPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The sticky colors board.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Cursors",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A person and an agent at 20% and at 100%, in the same colors.
 */
export const SameColorsAtEveryZoom: Story<BoardStoryArgs> = {
  name: "Same colors at 20% and 100%",
  play: cursorsInTheirColors,
};

/**
 * A cursor sent a point every 50 ms glides between them, and a long jump lands at once.
 */
export const Glides: Story<BoardStoryArgs> = {
  name: "Glides between updates",
  play: cursorGlides,
};

/**
 * Collaborators' cursors hidden: the person's goes, the agent's stays faint with its name.
 */
export const HiddenKeepsAgents: Story<BoardStoryArgs> = {
  name: "Hidden cursors keep agents, faint",
  play: hiddenCursorsKeepAgents,
};

/**
 * A cursor saying something: a bubble in the person's color under the name, the message as text.
 */
export const SaysSomething: Story<BoardStoryArgs> = {
  name: "Cursor chat bubble",
  play: cursorChats,
};
