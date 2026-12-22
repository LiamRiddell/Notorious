/**
 * @module
 * The embedded video player (#182, ADR-0259; #160, ADR-0265), run in both themes: one sandboxed
 * frame over a stand-in canvas with its bar and Close player, and the frame still loading, clear
 * over a neutral fill. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  EmbedPlayerStory,
  type EmbedPlayerStoryArgs,
} from "../../../storybook/harness/embedPlayerStory.tsx";
import {
  frameFadesInOnceLoaded,
  frameWaitsOnAPlaceholder,
  playerIsSandboxed,
} from "../../../storybook/harness/embedPlayerPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The player over a stand-in canvas.
 */
const meta: StoryMeta<EmbedPlayerStoryArgs> = {
  title: "Board/Embed player",
  render: (args) => <EmbedPlayerStory {...args} />,
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The player: one frame, sandboxed, with Close player.
 */
export const Playing: Story<EmbedPlayerStoryArgs> = {
  name: "Playing",
  play: playerIsSandboxed,
};

/**
 * The frame while its page loads: clear over a neutral fill the size of the player.
 */
export const Loading: Story<EmbedPlayerStoryArgs> = {
  name: "Loading",
  args: { waiting: true },
  play: frameWaitsOnAPlaceholder,
};

/**
 * The frame once its page has loaded: it eases in over 160 ms.
 */
export const FadesIn: Story<EmbedPlayerStoryArgs> = {
  name: "Fades in",
  play: frameFadesInOnceLoaded,
};
