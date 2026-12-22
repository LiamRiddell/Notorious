/**
 * @module
 * Blocks gliding to a new place (#510), run in both themes: a sticky someone else moves far is
 * drawn sliding there, and a nudge jumps. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { glideIntoPlace } from "../../../storybook/harness/glidePlays.ts";

/**
 * The sticky colors board.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Glide",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky moved far glides; a nudge jumps.
 */
export const GlideIntoPlace: Story<BoardStoryArgs> = {
  name: "Glide a moved sticky into place",
  play: glideIntoPlace,
};
