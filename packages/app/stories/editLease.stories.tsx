/**
 * @module
 * The editing lease (#143, ADR-0187), run in both themes on one sticky: an edit takes the block's
 * editing lock, renews it and lets it go; and a sticky someone else is editing shows their name
 * and color on its edge, so a double click, Enter or a typed letter says "Sam is editing this"
 * and opens nothing. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  breakAnAgentsLock,
  editTakesTheLease,
  opensOnceLetGo,
  someoneElseIsEditing,
} from "../../../storybook/harness/editLeasePlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * One sticky at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Editing lease",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "sticky", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * An edit begins the lease, renews it while open and ends it on Escape.
 */
export const TakesTheLease: Story<BoardStoryArgs> = {
  name: "An edit takes and renews the lease",
  play: () => editTakesTheLease("kind-sticky"),
};

/**
 * A sticky Sam is editing: the name chip on its edge, and a double click, Enter and typing
 * each say "Sam is editing this" and open nothing.
 */
export const SomeoneElseIsEditing: Story<BoardStoryArgs> = {
  name: "A sticky someone else is editing",
  play: () => someoneElseIsEditing("kind-sticky"),
};

/**
 * Once Sam lets go, the sticky opens as usual.
 */
export const OpensOnceLetGo: Story<BoardStoryArgs> = {
  name: "Opens once the other person lets go",
  play: () => opensOnceLetGo("kind-sticky"),
};

/**
 * An agent holds the sticky: Break lock is offered, and taking it opens the editor.
 */
export const BreakAnAgentsLock: Story<BoardStoryArgs> = {
  name: "Break an agent's lock",
  play: () => breakAnAgentsLock("kind-sticky"),
};
