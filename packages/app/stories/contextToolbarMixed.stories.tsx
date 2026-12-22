/**
 * @module
 * The bar over a mixed selection (#59), run in both themes: two stickies of two colors turned
 * green in one change, and the sections a note, a sticky and a frame share. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { kindsShareSections, twoColorsGoGreen } from "../../../storybook/harness/mixedPlays.ts";

/**
 * The board at 100% with the context toolbar and the menu drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/ContextToolbar/Mixed",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "per-kind", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A pink and a yellow sticky, turned green.
 */
export const TwoColors: Story<BoardStoryArgs> = {
  name: "Stickies of two colors",
  args: { fixture: "colored" },
  play: twoColorsGoGreen,
};

/**
 * A note and a sticky, then a frame too.
 */
export const ThreeKinds: Story<BoardStoryArgs> = {
  name: "Notes, stickies and a frame",
  play: kindsShareSections,
};
