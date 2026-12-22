/**
 * @module
 * The approval card and the turn's undo in the chat (agent chat step 10, docs/features/agent-chat.md
 * sections 5.12 and 5.13) in the window as the app lays it out, in both themes (storybook/scripts/
 * interactionTests.ts runs every story in each) and the mirrored language: the card that waits, each
 * answer and the line it settles into (Allowed, Allowed for this chat with the way back, Not allowed,
 * Stopped before you answered), the turn's summary, Undo, partly undone, Redo, and the summary where
 * Undo is no longer offered, and the keyboard reaching every button. Every story plays the check that
 * belongs to it, against the story's stand-in core and board. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import {
  allowForChat,
  allowOnce,
  askBackOn,
  cardWaits,
  denied,
  editAutomatically,
  escapeKeepsTheCard,
  keyboardAnswers,
  partlyUndone,
  reducedMotionApproval,
  stoppedWhileWaiting,
  undoAndRedo,
  undoUnavailable,
} from "../../../storybook/harness/chatApprovalPlays.ts";
import { ChatStory, type ChatStoryArgs } from "../../../storybook/harness/chatStory.tsx";
import { THREE } from "../../../storybook/harness/composerPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<ChatStoryArgs> = {
  title: "App/Agent chat approvals",
  render: (args) => <ChatStory {...args} />,
  args: {
    screen: "board",
    start: "floating",
    selection: THREE,
    script: "approval",
  },
  parameters: { layout: "fullscreen" },
};

export default meta;

export const CardWaits: Story<ChatStoryArgs> = {
  name: "The card waits with its three buttons and what the agent plans",
  play: cardWaits,
};

export const AllowOnce: Story<ChatStoryArgs> = {
  name: "Allow once: the line says Allowed and the turn ends with its summary",
  play: allowOnce,
};

export const AllowForChat: Story<ChatStoryArgs> = {
  name: "Allow for this chat: asking is off for the chat, with the way back",
  play: allowForChat,
};

export const AskBackOn: Story<ChatStoryArgs> = {
  name: "The way back: Turn on asks before edits again",
  play: askBackOn,
};

export const Denied: Story<ChatStoryArgs> = {
  name: "Don't allow: the agent was told and nothing changed",
  play: denied,
};

export const StoppedWhileWaiting: Story<ChatStoryArgs> = {
  name: "Stop while the card waits: stopped before an answer, nothing changed",
  play: stoppedWhileWaiting,
};

export const UndoAndRedo: Story<ChatStoryArgs> = {
  name: "Undo takes the whole turn back and Redo gives it back",
  play: undoAndRedo,
};

export const PartlyUndone: Story<ChatStoryArgs> = {
  name: "Partly undone: blocks someone changed since are left and counted",
  args: { script: "approvalPartly" },
  play: partlyUndone,
};

export const UndoUnavailable: Story<ChatStoryArgs> = {
  name: "Undo no longer offered: said in plain words",
  args: { script: "approvalUnavailable" },
  play: undoUnavailable,
};

export const Keyboard: Story<ChatStoryArgs> = {
  name: "Keyboard: every button takes the keyboard and answers",
  play: keyboardAnswers,
};

export const Docked: Story<ChatStoryArgs> = {
  name: "The card in the docked column",
  args: { start: "docked" },
  play: cardWaits,
};

export const ReducedMotion: Story<ChatStoryArgs> = {
  name: "Reduced motion: the card and the summary come and go with no motion",
  play: reducedMotionApproval,
};

export const EscapeKeepsTheCard: Story<ChatStoryArgs> = {
  name: "Escape leaves the chat and the card keeps waiting",
  play: escapeKeepsTheCard,
};

export const EditAutomatically: Story<ChatStoryArgs> = {
  name: "Edit automatically: the control, its calm line and a turn with no card",
  play: editAutomatically,
};
