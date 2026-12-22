/**
 * @module
 * The context toolbar moved to the message catalog (#1057, ADR-0272, ADR-0275), drawn in the two
 * pseudo-languages on the real board: the accented and longer one shows what clips when a language
 * runs a third longer, and the mirrored one is written right to left. Each runs in light and dark
 * like every story, with the accessibility check. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { toolbarSpeaks } from "../../../storybook/harness/languageToolbarPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * A sticky at 100% with the context toolbar and the menu drawn, as in the app.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "App/Languages/ContextToolbar",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "sticky", count: 0, zoom: 1, contextUi: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A sticky's bar in the accented, longer pseudo-language: every cell named in its words.
 */
export const StickyBarAccentedAndLonger: Story<BoardStoryArgs> = {
  globals: { language: "en-XA" },
  play: () => toolbarSpeaks("kind-sticky", "en-XA"),
};
