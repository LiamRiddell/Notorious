/**
 * @module
 * Comments on the board (#208, ADR-0192; resolving, unread and the panel #209, ADR-0188), in
 * both themes: pins on the canvas, a thread's card with its messages as plain text and an
 * agent's badge, a pin whose block was deleted, a reply posted with Enter, a draft kept as a
 * dashed pin, the mention picker, pins by tone, resolving, the panel, and the pins' badges with the question before a
 * thread is deleted. Story files import only
 * the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  commentsBadgesAndDelete,
  commentsBoardPressTakesAnEmptyDraft,
  commentsButton,
  commentsChipsAndLinks,
  commentsComposerTakesTheKeyboard,
  commentsEmoji,
  commentsEmojiGridOpen,
  commentsEscape,
  commentsEscapeTakesAnEmptyDraft,
  commentsMention,
  commentsNotYetSynced,
  commentsPanel,
  commentsPanelKeys,
  commentsPinsAndCard,
  commentsReply,
  commentsResolve,
  commentsTones,
} from "../../../storybook/harness/commentPlays.ts";
import {
  cardLeavesOverItsExit,
  pinAndCardMeasured,
  pinFocusAndPressed,
} from "../../../storybook/harness/commentPinPlays.ts";
import {
  pinMenuDeleteAsksFirst,
  pinMenuOpen,
  pinMenuRowsAndCommands,
} from "../../../storybook/harness/pinMenuPlays.ts";
import { manyCommentThreads } from "../../../storybook/harness/longListPlays.ts";
import {
  commentsHidden,
  commentsRefusedPost,
} from "../../../storybook/harness/commentStatePlays.ts";
import { commentsPanelFits } from "../../../storybook/harness/commentFitPlays.ts";
import {
  CommentsStory,
  type CommentsStoryArgs,
} from "../../../storybook/harness/commentsStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The comment pins over an empty board area.
 */
const meta: StoryMeta<CommentsStoryArgs> = {
  title: "Board/Comments",
  render: (args) => <CommentsStory {...args} />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Pins as buttons, a free pin, and a thread's card opened by a click.
 */
export const PinsAndCard: Story<CommentsStoryArgs> = {
  name: "Pins and a thread's card",
  play: commentsPinsAndCard,
};

/**
 * Pins hidden with Shift+C: none on the board, the threads still in the panel (#1804).
 */
export const HiddenPins: Story<CommentsStoryArgs> = {
  name: "Pins hidden with Shift+C",
  args: { hidden: true, panel: true },
  play: commentsHidden,
};

/**
 * A reply the board refuses keeps what was typed and posts nothing (#1804).
 */
export const RefusedPost: Story<CommentsStoryArgs> = {
  name: "A refused reply keeps what was typed",
  args: { open: "t1", refuse: true },
  play: commentsRefusedPost,
};

/**
 * A reply posted with Enter, with Shift+Enter keeping the line break.
 */
export const Reply: Story<CommentsStoryArgs> = {
  name: "A reply with Enter",
  args: { open: "t1" },
  play: commentsReply,
};

/**
 * A draft on this device, kept by Esc as a dashed pin.
 */
export const DraftKept: Story<CommentsStoryArgs> = {
  name: "A draft kept by Esc",
  args: { draft: true, open: "d1" },
  play: commentsEscape,
};

/**
 * The mention picker after an `@`.
 */
export const Mention: Story<CommentsStoryArgs> = {
  name: "Mentioning with @",
  // Two captures of one build differed: its last picture depends on how fast the machine draws.
  tags: ["unsteady-picture"],
  args: { open: "t1" },
  play: commentsMention,
};

/**
 * The composer's emoji button writes a choice at the caret, and Enter posts it (#1910).
 */
export const Emoji: Story<CommentsStoryArgs> = {
  name: "Emoji in the composer",
  args: { open: "t1" },
  play: commentsEmoji,
};

/**
 * The emoji grid open under the composer.
 */
export const EmojiGrid: Story<CommentsStoryArgs> = {
  name: "The emoji grid open",
  args: { open: "t1" },
  play: commentsEmojiGridOpen,
};

/**
 * Pins blue while unread, plain once read, gray with a check once resolved.
 */
export const Tones: Story<CommentsStoryArgs> = {
  name: "Unread, read and resolved pins",
  args: { resolved: true },
  play: commentsTones,
};

/**
 * A message no other device holds yet says "Not yet synced" until one does (#943).
 */
export const NotYetSynced: Story<CommentsStoryArgs> = {
  name: "Not yet synced",
  args: { unsynced: true },
  play: commentsNotYetSynced,
};

/**
 * Opening a thread reads it; Resolve, Reopen and Mark unread change the pin.
 */
export const Resolve: Story<CommentsStoryArgs> = {
  name: "Resolving and marking unread",
  play: commentsResolve,
};

/**
 * The Comments panel: rows with unread dots, resolved on request, search, Mark all read.
 */
export const Panel: Story<CommentsStoryArgs> = {
  name: "The Comments panel",
  args: { panel: true },
  play: commentsPanel,
};

/**
 * The Comments button with its unread count, opening and closing the panel.
 */
export const Button: Story<CommentsStoryArgs> = {
  name: "The Comments button",
  play: commentsButton,
};

/**
 * The Comments panel by keyboard: where each thread is, Up and Down between rows, Escape out.
 */
export const PanelKeys: Story<CommentsStoryArgs> = {
  name: "The Comments panel by keyboard",
  args: { panel: true },
  play: commentsPanelKeys,
};

/**
 * A mention drawn as a chip, and a link that opens through Open link.
 */
export const Chips: Story<CommentsStoryArgs> = {
  name: "Mention chips and links",
  play: commentsChipsAndLinks,
};

/**
 * A pin's reply count and agent badge, a deleted block's note, and the question before a delete.
 */
export const Badges: Story<CommentsStoryArgs> = {
  name: "Badges, a deleted block, and deleting a thread",
  play: commentsBadgesAndDelete,
};

/**
 * The panel with long names and long messages beside an open card: the filters, the rows and the
 * card hold their words, and no pin draws over the card (#1113).
 */
export const PanelLongText: Story<CommentsStoryArgs> = {
  name: "The Comments panel with long names and text",
  args: { panel: true, long: true, open: "t2" },
  play: commentsPanelFits,
};

/**
 * The panel beside an open card with the everyday words: the case the issue was seen in (#1113).
 */
export const PanelFits: Story<CommentsStoryArgs> = {
  name: "The Comments panel holds its words",
  args: { panel: true, open: "t2" },
  play: commentsPanelFits,
};

/**
 * The same in the longer, accented pseudo-language, so the filters are tried against words a
 * third longer than English (#1113).
 */
export const PanelLonger: Story<CommentsStoryArgs> = {
  name: "The Comments panel in the longer pseudo-language",
  args: { panel: true, long: true, open: "t2" },
  globals: { language: "en-XA" },
  play: commentsPanelFits,
};

/**
 * The Comments panel with 2,000 threads: a screenful drawn, Home and End reaching either end
 * (#1446).
 */
export const PanelManyThreads: Story<CommentsStoryArgs> = {
  name: "The Comments panel with 2,000 threads",
  args: { panel: true, many: 2_000 },
  play: manyCommentThreads,
};

/**
 * The pin, its chip, the leader and the card at the tokens' sizes (#1804).
 */
export const PinAndCardMeasured: Story<CommentsStoryArgs> = {
  name: "Pin and card from tokens",
  play: pinAndCardMeasured,
};

/**
 * The card leaves over its exit when Escape closes it (#1804).
 */
export const CardLeaves: Story<CommentsStoryArgs> = {
  name: "The card leaves over its exit",
  play: cardLeavesOverItsExit,
};

/**
 * The pin's focus ring and pressed scale (#1804).
 */
export const PinFocusAndPressed: Story<CommentsStoryArgs> = {
  name: "Pin focus and pressed",
  play: pinFocusAndPressed,
};

/**
 * A new comment's composer holds the keyboard with no click, so typing lands in the draft (#1861).
 */
export const ComposerTakesTheKeyboard: Story<CommentsStoryArgs> = {
  name: "The composer takes the keyboard",
  args: { draft: true, open: "d1" },
  play: commentsComposerTakesTheKeyboard,
};

/**
 * Escape on an empty draft takes the pin back, though the field was never clicked.
 */
export const EscapeTakesAnEmptyDraft: Story<CommentsStoryArgs> = {
  name: "Escape takes back an empty draft",
  args: { draft: true, open: "d1" },
  play: commentsEscapeTakesAnEmptyDraft,
};

/**
 * A press on the board takes an empty draft back and keeps one with text.
 */
export const BoardPressTakesAnEmptyDraft: Story<CommentsStoryArgs> = {
  name: "A board press takes back an empty draft",
  args: { draft: true, open: "d1" },
  play: commentsBoardPressTakesAnEmptyDraft,
};

/**
 * A right-click on a pin opens its menu: Open thread, Resolve, Mark read or unread, Copy link to
 * thread and, on a thread the person started, Delete thread (#1834).
 */
export const PinMenuRows: Story<CommentsStoryArgs> = {
  name: "A pin's right-click menu",
  play: pinMenuRowsAndCommands,
};

/**
 * Delete thread in the pin's menu opens the card on its question; nothing is removed unasked.
 */
export const PinMenuDelete: Story<CommentsStoryArgs> = {
  name: "Delete thread in the pin's menu asks first",
  play: pinMenuDeleteAsksFirst,
};

/**
 * The pin's menu left open on the person's own unread thread.
 */
export const PinMenuOpen: Story<CommentsStoryArgs> = {
  name: "A pin's menu open",
  play: pinMenuOpen,
};
