/**
 * @module
 * A sticky's author line (#206), run in both themes: stickies that show who last changed their
 * text (a person, an agent, a long name, a name with direction overrides) beside two that show
 * none, and the bar's Show author toggle turned on for two stickies and off again. Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  authorLinesAreDrawn,
  authorToggledOnTwo,
} from "../../../storybook/harness/stickyAuthorPlays.ts";

/**
 * The sticky authors board at 100% with the context toolbar drawn.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Canvas/Sticky/Authors",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "sticky-authors", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Stickies with and without their author line.
 */
export const WithAndWithout: Story<BoardStoryArgs> = {
  name: "With and without an author",
  play: authorLinesAreDrawn,
};

/**
 * Show author turned on for two stickies and off again, undone with one step.
 */
export const Toggle: Story<BoardStoryArgs> = {
  name: "Toggle on two stickies",
  play: authorToggledOnTwo,
};
