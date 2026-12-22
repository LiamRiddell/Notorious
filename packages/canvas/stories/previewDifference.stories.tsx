/**
 * @module
 * What a Code Mode preview would do to the board (#3560), in both themes: blocks it would add
 * outlined in `success` with a solid line, change in `warning` with a dashed line, and remove in
 * `danger` with a dotted line, each with its own mark, at a zoom where the lines hold their size on
 * screen; ids the board does not have, which draw nothing; and the run leaving the feed, which takes
 * the outlines away. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  missingIdsDrawNothing,
  outlinesGoWithTheRun,
  threeKindsOutlined,
} from "../../../storybook/harness/differencePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Preview difference",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "generated", count: 12, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Two blocks of each kind: added, changed and removed.
 */
export const ThreeKinds: Story<BoardStoryArgs> = {
  name: "Added, changed and removed",
  play: threeKindsOutlined,
};

/**
 * Zoomed out: the lines keep their width on screen.
 */
export const ZoomedOut: Story<BoardStoryArgs> = {
  name: "Zoomed out",
  args: { count: 40, zoom: 0.4 },
  play: threeKindsOutlined,
};

/**
 * Ids the board does not have draw nothing.
 */
export const IdsThatAreGone: Story<BoardStoryArgs> = {
  name: "Ids that are not blocks",
  play: missingIdsDrawNothing,
};

/**
 * The run leaves the feed: the outlines go.
 */
export const RunLeaves: Story<BoardStoryArgs> = {
  name: "The run leaves the feed",
  play: outlinesGoWithTheRun,
};
