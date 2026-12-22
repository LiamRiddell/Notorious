/**
 * @module
 * Canvas text in many scripts (ADR-0415), run in both themes on the scripts board: a note whose
 * title and Solve lines mix Latin, Cyrillic, Devanagari and Arabic, stickies of greetings in every
 * script with a Noto Sans face of its own, a text block in Latin and Greek, and a sticky that keeps
 * the brand face it stored. Text that names no face is drawn in Noto Sans and Noto Sans Mono on
 * the canvas and on its card alike. Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The scripts board at 100%.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Canvas text/Scripts",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "scripts", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A note, stickies and a text block written in many scripts, each in its bundled face.
 */
export const ManyScripts: Story<BoardStoryArgs> = {
  name: "A note in several scripts",
};

/**
 * The same board at 200%, where the faces' shapes can be read.
 */
export const ManyScriptsClose: Story<BoardStoryArgs> = {
  name: "A note in several scripts, close",
  args: { zoom: 2 },
};
