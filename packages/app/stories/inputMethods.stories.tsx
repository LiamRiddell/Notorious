/**
 * @module
 * Input methods and spell check in the editors (#212), on the real board, run in both themes: a
 * Japanese composition replayed in a sticky reaches the board as one change once it ends, a
 * press away mid-composition keeps the text it shows, misspelled words in a sticky and a frame's
 * name are underlined by the browser's spell check, a note's prose is checked while its Solve
 * expressions are not, and "Check spelling" off leaves the fields unchecked. Story files import
 * only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  compositionSendsOnce,
  leavingMidComposition,
  misspelledFrameName,
  misspelledWord,
  noteExpressionsUnchecked,
  spellCheckOff,
} from "../../../storybook/harness/compositionPlays.ts";
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The stories: one sticky at 100% unless a story says otherwise.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Blocks/Input methods and spelling",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "single", kind: "sticky", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A Japanese composition, nihon to 日本, sends nothing until Enter ends it, then one change.
 */
export const CompositionSendsOnce: Story<BoardStoryArgs> = {
  name: "A composition sends one change",
  play: () => compositionSendsOnce("kind-sticky"),
};

/**
 * A press away mid-composition ends the edit with the composition's text kept.
 */
export const LeavingMidComposition: Story<BoardStoryArgs> = {
  name: "Leaving mid-composition keeps its text",
  play: () => leavingMidComposition("kind-sticky"),
};

/**
 * Misspelled words in a sticky, underlined while it is edited.
 */
export const MisspelledWordInSticky: Story<BoardStoryArgs> = {
  name: "Misspelled word, sticky",
  play: () => misspelledWord("kind-sticky"),
};

/**
 * A misspelled word in a frame's name, underlined while it is renamed.
 */
export const MisspelledFrameName: Story<BoardStoryArgs> = {
  name: "Misspelled word, frame name",
  args: { kind: "frame" },
  play: () => misspelledFrameName("kind-frame"),
};

/**
 * A note's prose is checked; its Solve expressions are never underlined.
 */
export const NoteExpressionsUnchecked: Story<BoardStoryArgs> = {
  name: "Note, expressions not checked",
  args: { kind: "note" },
  play: () => noteExpressionsUnchecked("kind-note"),
};

/**
 * With "Check spelling" off, nothing is underlined.
 */
export const SpellCheckOff: Story<BoardStoryArgs> = {
  name: "Check spelling off",
  args: { spellCheck: false },
  play: () => spellCheckOff("kind-sticky"),
};
