/**
 * @module
 * A removed block's fade as a screen reader and a pointer meet it (#3031, ADR-0514), on the real
 * board with its chrome in both themes: the mirror drops the block at once and a press on the
 * fading block finds nothing. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { ChromeStory, type ChromeStoryArgs } from "../../../storybook/harness/chromeStory.tsx";
import { removedIsNotReadOrHit } from "../../../storybook/harness/removedMirrorPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board with its chrome and the screen reader mirror.
 */
const meta: StoryMeta<ChromeStoryArgs> = {
  title: "Board/Removed block exit",
  render: (args) => <ChromeStory {...args} />,
  args: { peers: false, menuPath: "" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Delete a block: while it fades the mirror has lost it, the live region never names it and a
 * press where it is drawn selects nothing.
 */
export const NotReadOrHitWhileFading: Story<ChromeStoryArgs> = {
  name: "Not read or hit while fading",
  play: removedIsNotReadOrHit,
};
