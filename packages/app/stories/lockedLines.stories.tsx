/**
 * @module
 * A connector locked in place (#1099, ADR-0300), in both themes: the locked line shows its padlock
 * and, selected, has no end handles, so a drag from its arrow end and Delete leave it as it is;
 * its menu offers Unlock alone, and Ctrl+Shift+L unlocks it; a free line beside it is untouched
 * by a selection of both. Every story runs in the light and the dark theme
 * (storybook/scripts/interactionTests.ts). Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  freeLinesStayFree,
  lockedLineShowsItsPadlock,
  lockedLineStaysPut,
  unlockALine,
} from "../../../storybook/harness/lockedLinePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The connectors board with the line from Plan to Book locked, with the context toolbar and the
 * menus drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/LockedLines",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "locked-lines", count: 0, zoom: 0.5, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The padlock sits on the locked line alone; selected, the line has no end or bend handles.
 */
export const Padlock: Story<BoardStoryArgs> = {
  name: "A locked line shows a padlock and no handles",
  play: lockedLineShowsItsPadlock,
};

/**
 * A drag from the arrow end and Delete leave the locked line.
 */
export const StaysPut: Story<BoardStoryArgs> = {
  name: "A locked line stays put until unlocked",
  play: lockedLineStaysPut,
};

/**
 * The menu offers Unlock; Ctrl+Shift+L unlocks, and then Delete and Ctrl+Z work.
 */
export const Unlock: Story<BoardStoryArgs> = {
  name: "Unlock a line",
  play: unlockALine,
};

/**
 * A selection of a free and a locked line leaves the locked one alone.
 */
export const FreeLines: Story<BoardStoryArgs> = {
  name: "A free line beside a locked one",
  play: freeLinesStayFree,
};
