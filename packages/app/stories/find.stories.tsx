/**
 * @module
 * Find on the board (#210), run in both themes: Ctrl+F opens a glass bar at the top of the canvas;
 * a word lists, counts and outlines the matches and dims the rest; Enter and Shift+Enter step
 * through them and bring each into view; Escape closes the bar with the current match selected; a
 * query nothing matches says so. Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import {
  findAndStep,
  findCloseSelects,
  findDimsTheRest,
  findNothing,
  findPeeksCollapsedNote,
  findReplaceAll,
  findReplaceMatchCase,
  findReplaceOne,
  findReplaceSkipsLocked,
  findSavedIndexOff,
} from "../../../storybook/harness/findPlays.ts";
import {
  findBarEntersAndLeaves,
  findBarFadesUnderReducedMotion,
} from "../../../storybook/harness/findMotionPlays.ts";
import { findMarksNoteLines } from "../../../storybook/harness/noteStatePlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board: a frame holding three notes.
 */
const meta: StoryMeta<BoardStoryArgs> = {
  title: "Board/Find",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "small", count: 0, zoom: 1, contextUi: true, chrome: true },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Two matches: counted, outlined, stepped through, wrapping.
 */
export const WithResults: Story<BoardStoryArgs> = {
  name: "With results",
  play: findAndStep,
};

/**
 * Escape closes the bar and selects the current match.
 */
export const CloseSelects: Story<BoardStoryArgs> = {
  name: "Close selects the match",
  play: findCloseSelects,
};

/**
 * No results, and pattern-shaped text read as text.
 */
export const NoResults: Story<BoardStoryArgs> = {
  name: "No results",
  play: findNothing,
};

/**
 * A match on a collapsed note opens its peek.
 */
export const PeeksCollapsed: Story<BoardStoryArgs> = {
  name: "A match on a collapsed note peeks",
  play: findPeeksCollapsedNote,
};

/**
 * A query with nothing else moving: the cards that do not match go faint, and come back when it
 * is cleared.
 */
export const DimsTheRest: Story<BoardStoryArgs> = {
  name: "Dims the rest",
  play: findDimsTheRest,
};

/**
 * Ctrl+H shows the replace row; Replace all changes every occurrence as one change, the bar says
 * what changed, and one undo puts it back.
 */
export const ReplaceAll: Story<BoardStoryArgs> = {
  name: "Replace all",
  play: findReplaceAll,
};

/**
 * Replace changes one occurrence and says so.
 */
export const ReplaceOne: Story<BoardStoryArgs> = {
  name: "Replace one",
  play: findReplaceOne,
};

/**
 * Match case: a lower-case word changes nothing in a note that holds it capitalized.
 */
export const ReplaceMatchCase: Story<BoardStoryArgs> = {
  name: "Replace with match case",
  play: findReplaceMatchCase,
};

/**
 * A locked block is left alone and named; the rest still changes.
 */
export const ReplaceSkipsLocked: Story<BoardStoryArgs> = {
  name: "Replace leaves a locked block",
  play: findReplaceSkipsLocked,
};

/**
 * An encrypted vault whose key could not be used keeps no saved index: the bar still finds, and
 * says once that the files are safe and the index is built again at each start.
 */
export const SavedIndexOff: Story<BoardStoryArgs> = {
  name: "Saved index off",
  play: findSavedIndexOff,
};

/**
 * A match inside a note: the line holding the words is on `warning-soft`, the match shown marked
 * current, and closing the bar takes the marks away (#1875).
 */
export const MarksNoteLines: Story<BoardStoryArgs> = {
  name: "Marks the note's lines",
  play: findMarksNoteLines,
};

/**
 * The bar enters from the top edge and leaves upward (design 4.3.5, #1710).
 */
export const FindBarMotion: Story<BoardStoryArgs> = {
  name: "The bar enters and leaves with motion",
  play: findBarEntersAndLeaves,
};

/**
 * With less motion asked for, the bar fades in and goes at once (#1710).
 */
export const FindBarReducedMotion: Story<BoardStoryArgs> = {
  name: "The bar under reduced motion",
  play: findBarFadesUnderReducedMotion,
};
