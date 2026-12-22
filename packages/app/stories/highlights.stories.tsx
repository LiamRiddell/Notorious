/**
 * @module
 * The highlight family on the board (#1809, #1914), run in both themes: a person's hold and an
 * agent's hold working and at rest, the agent's breath absent under reduced motion, find rings
 * fading in on a note, a sticky and a frame, and selected text in `text-selection` on each of the
 * 16 sticky colors and in a note. Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  agentHoldBreathesAndRests,
  agentHoldUnderReducedMotion,
  findRingsFadeInOnEachKind,
  findRingsReducedMotion,
  personHoldStaysStill,
  selectedTextInANote,
  selectedTextOnEveryStickyColor,
} from "../../../storybook/harness/highlightPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The sticky colors board, the stories of selected text and holds start on.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Highlights",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "colored", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A person's hold: their color and name on the chip, and an outline that never breathes.
 */
export const PersonHold: Story<BoardStoryArgs> = {
  name: "A person's hold",
  play: personHoldStaysStill,
};

/**
 * An agent's hold working breathes between half and full opacity; released, its mark at rest
 * holds still.
 */
export const AgentHoldWorkingAndAtRest: Story<BoardStoryArgs> = {
  name: "An agent's hold working, then at rest",
  play: agentHoldBreathesAndRests,
};

/**
 * Under reduced motion an agent's hold keeps one opacity.
 */
export const AgentHoldReducedMotion: Story<BoardStoryArgs> = {
  name: "An agent's hold under reduced motion",
  play: agentHoldUnderReducedMotion,
};

/**
 * Selected text on each of the 16 sticky colors is painted in `text-selection`.
 */
export const SelectedTextOnEveryColor: Story<BoardStoryArgs> = {
  name: "Selected text on each sticky color",
  play: selectedTextOnEveryStickyColor,
};

/**
 * The small board: a frame holding notes and stickies, where find rings and a note's selected
 * text are played.
 */
const small: Pick<StoryMeta<BoardStoryArgs>, "args"> = {
  args: { fixture: "small", count: 0, zoom: 1, contextUi: true, chrome: true },
};

/**
 * Selected text in a note's editor.
 */
export const SelectedTextInANote: Story<BoardStoryArgs> = {
  ...small,
  name: "Selected text in a note",
  play: selectedTextInANote,
};

/**
 * Find rings fade in on a note, a sticky and a frame.
 */
export const FindRingsFadeIn: Story<BoardStoryArgs> = {
  ...small,
  name: "Find rings fade in on a note, a sticky and a frame",
  play: findRingsFadeInOnEachKind,
};

/**
 * Under reduced motion the find rings are whole at once.
 */
export const FindRingsReducedMotion: Story<BoardStoryArgs> = {
  ...small,
  name: "Find rings under reduced motion",
  play: findRingsReducedMotion,
};
