/**
 * @module
 * Stamps (#1310, ADR-0330), in both themes: the rail's Stamp slot and its flyout of stamps, three
 * hearts placed with the tool kept in use and Escape back to Select, and a stamp changed from its
 * bar's Stamp menu. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  heartsPlacedInARow,
  stampChangedFromTheBar,
  thumbsUpCounted,
} from "../../../storybook/harness/stampPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board with the rail, the context toolbar and the menu drawn, at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Stamp",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, zoom: 1, rail: true, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Heart from the Stamp flyout, three clicks, three hearts, then Escape.
 */
export const HeartsInARow: Story<BoardStoryArgs> = {
  name: "Hearts placed in a row",
  play: heartsPlacedInARow,
};

/**
 * A thumbs up made a star from its bar, on a board voted in stamps.
 */
export const ChangedFromTheBar: Story<BoardStoryArgs> = {
  name: "Changed from the bar",
  args: { fixture: "stamps" },
  play: stampChangedFromTheBar,
};

/**
 * The vote counted: Select similar on a thumbs up selects the thumbs up only.
 */
export const VoteCounted: Story<BoardStoryArgs> = {
  name: "A vote counted with Select similar",
  // The page chrome carries the command palette, the one place a person finds Select similar.
  args: { fixture: "stamps", chrome: true },
  play: thumbsUpCounted,
};
