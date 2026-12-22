/**
 * @module
 * The board timer's card (#993, ADR-0240), run in both themes: the person's own timer running,
 * paused and resumed, a minute added and stopped; a paused timer holding its time; someone else's
 * timer with its controls dimmed; a timer ending with one chime, heard by a recorder in place of
 * the sound; and the card in the two pseudo-languages, its words the plugin's own (ADR-0401). The
 * View menu's Timer row starting one on the board is in the chrome stories (boardChrome.stories.tsx). Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  timerEndsWithOneChime,
  timerHoldsWhilePaused,
  timerOfSomeoneElse,
  timerRunsAndPauses,
} from "../../../storybook/harness/boardTimerPlays.ts";
import {
  type BoardTimerArgs,
  BoardTimerStory,
} from "../../../storybook/harness/boardTimerStory.tsx";
import { speaksPluginWords } from "../../../storybook/harness/pluginLanguagePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The person's own five-minute timer, just started.
 */
const meta: StoryMeta<BoardTimerArgs> = {
  title: "Board/Timer",
  render: (args) => <BoardTimerStory {...args} />,
  args: { left: 300_000, length: 300_000, paused: false, own: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Running: it counts down, Pause holds it, +1 min adds a minute, Resume and Stop.
 */
export const Running: Story<BoardTimerArgs> = {
  name: "Running",
  play: timerRunsAndPauses,
};

/**
 * Paused at 20 seconds: the time holds until Resume.
 */
export const Paused: Story<BoardTimerArgs> = {
  name: "Paused",
  args: { left: 20_000, length: 60_000, paused: true },
  play: timerHoldsWhilePaused,
};

/**
 * Ayo's ten-minute timer: shown here, its controls dimmed.
 */
export const SomeoneElses: Story<BoardTimerArgs> = {
  name: "Someone else's",
  args: { left: 600_000, length: 600_000, own: false },
  play: timerOfSomeoneElse,
};

/**
 * Its last ten seconds (#1802): the time in `warning`, still counting down.
 */
export const LastSeconds: Story<BoardTimerArgs> = {
  name: "Last seconds",
  args: { left: 8_000, length: 60_000, paused: false },
};

/**
 * A second and a half from its end: one chime, and Time is up.
 */
export const Ending: Story<BoardTimerArgs> = {
  name: "Ending",
  args: { left: 1_500, length: 60_000 },
  play: timerEndsWithOneChime,
};

/**
 * The timer's words in the timers plugin's own slice, accented and longer (ADR-0401).
 */
export const RunningAccentedAndLonger: Story<BoardTimerArgs> = {
  name: "Running, accented and longer",
  globals: { language: "en-XA" },
  play: speaksPluginWords("en-XA", ["tmr.byYou", "tmr.plusMinute"]),
};
