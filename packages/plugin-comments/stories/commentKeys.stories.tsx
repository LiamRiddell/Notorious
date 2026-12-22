/**
 * @module
 * The comment keys with the keyboard alone (#1907), in both themes: Alt+PageDown steps through the
 * unread threads from the board's Tab stop and from each card's reply box, the live region says
 * which, and Alt+PageUp steps back; Escape in a thread's card and in a new comment's card gives
 * the keyboard back to the board; Ctrl+Alt+M starts a draft in the middle of the view or on the
 * selected block; the page's other text fields keep the keys. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import {
  draftByKeyboardAlone,
  draftOnSelectedBlockByKeyboard,
  escapeReturnsToTheBoard,
  otherFieldsKeepTheKeys,
  stepsByKeyboardAlone,
} from "../../../storybook/harness/commentKeyPlays.ts";
import { CommentKeysStory } from "../../../storybook/harness/commentKeysStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The arguments: whether the page also holds a search box, a chat box and an inline editor.
 */
interface KeysArguments {
  readonly fields?: boolean;
}

/**
 * The comments over a small board area, with the board's own Tab stop and live region.
 */
const meta: StoryMeta<KeysArguments> = {
  title: "Board/Comments/Keyboard",
  render: (args) => <CommentKeysStory fields={args.fields} />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Three presses of Alt+PageDown, the first on the board and the rest in each card's reply box,
 * open the third unread thread; Alt+PageUp steps back and leaves that card open.
 */
export const StepsByKeyboardAlone: Story<KeysArguments> = {
  name: "Alt+PageDown and Alt+PageUp, keyboard only",
  play: stepsByKeyboardAlone,
};

/**
 * Escape in a thread's card and in a new comment's card, empty or holding words, returns the
 * keyboard to the board's stop. The board is at rest at the end.
 */
export const EscapeReturnsToTheBoard: Story<KeysArguments> = {
  name: "Escape gives the keyboard back to the board",
  play: escapeReturnsToTheBoard,
};

/**
 * The page's other text fields keep Alt+PageDown and Alt+PageUp: nothing opens.
 */
export const OtherFieldsKeepTheKeys: Story<KeysArguments> = {
  name: "Other text fields keep Alt+PageDown",
  args: { fields: true },
  play: otherFieldsKeepTheKeys,
};

/**
 * Ctrl+Alt+M starts a comment in the middle of the view with its card open and words typed.
 */
export const DraftByKeyboardAlone: Story<KeysArguments> = {
  name: "Ctrl+Alt+M starts a comment",
  play: draftByKeyboardAlone,
};

/**
 * Ctrl+Alt+M with one block selected starts the comment on that block.
 */
export const DraftOnABlockByKeyboardAlone: Story<KeysArguments> = {
  name: "Ctrl+Alt+M starts a comment on the selected block",
  play: draftOnSelectedBlockByKeyboard,
};
