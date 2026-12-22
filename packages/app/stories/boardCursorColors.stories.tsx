/**
 * @module
 * Collaborators' cursors in every peer color (#147), run in both themes: each color as a person's
 * cursor, an agent's (an outlined arrow) and an idle one (faint, without its name), the last name
 * cut as a cursor cuts it. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { galleryShowsEveryColor } from "../../../storybook/harness/peerCursorPlays.ts";
import { PeerCursorGallery } from "../../../storybook/harness/peerCursorStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The gallery takes no arguments.
 */
type NoArgs = Readonly<Record<string, never>>;

const meta: StoryMeta<NoArgs> = {
  title: "Board/Cursor colors",
  render: () => <PeerCursorGallery />,
};

export default meta;

/**
 * Every peer color as a person's, an agent's and an idle cursor.
 */
export const EveryColor: Story<NoArgs> = {
  name: "Every color, person, agent and idle",
  play: galleryShowsEveryColor,
};
