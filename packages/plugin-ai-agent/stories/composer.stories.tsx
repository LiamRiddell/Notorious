/**
 * @module
 * The agent chat's composer and its context chips (agent chat step 5,
 * docs/features/agent-chat.md sections 5.18 to 5.21 and 8) in the window as the app lays it out, in
 * both themes (storybook/scripts/interactionTests.ts runs every story in each) and the mirrored
 * language: the chips following a selection, pinned and removed with the keyboard and with the
 * pointer, the "+N" chip and its menu, the See popover, blocks deleted under a pinned chip, the
 * field's counter and notes, the draft that survives every shape, reduced motion, and a chat with no
 * model. Every story plays the check that belongs to it. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import {
  chipsAtRest,
  chipsByKeyboard,
  chipsByPointer,
  chipsFollowTheSelection,
  draftSurvivesEveryShape,
  keyboardRing,
  limitsAndNotes,
  ninthPinIsRefused,
  overflowMenu,
  reducedMotionChips,
  removedBlocks,
  seeDoesNotReturn,
  seeOutsidePressKeepsFocus,
  seePopover,
  seePopoverOpen,
  setupShowsNoChips,
  THREE,
  undoMidEdit,
} from "../../../storybook/harness/composerPlays.ts";
import { settledIn } from "../../../storybook/harness/chatPlays.ts";
import { ChatStory, type ChatStoryArgs } from "../../../storybook/harness/chatStory.tsx";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<ChatStoryArgs> = {
  title: "App/Agent chat composer",
  render: (args) => <ChatStory {...args} />,
  args: { screen: "board", start: "floating", selection: THREE },
  parameters: { layout: "fullscreen" },
};

export default meta;

export const ChipsAtRest: Story<ChatStoryArgs> = {
  name: "The panel at rest with its chips",
  play: chipsAtRest,
};

export const KeyboardRing: Story<ChatStoryArgs> = {
  name: "The keyboard in the field draws the one ring round the card",
  play: keyboardRing,
};

export const ChipsFollowTheSelection: Story<ChatStoryArgs> = {
  name: "Chips follow the selection once it settles",
  play: chipsFollowTheSelection,
};

export const ChipsByKeyboard: Story<ChatStoryArgs> = {
  name: "Chips pinned and removed with the keyboard",
  play: chipsByKeyboard,
};

export const ChipsByPointer: Story<ChatStoryArgs> = {
  name: "Chips pinned and removed with the pointer",
  play: chipsByPointer,
};

export const OverflowMenu: Story<ChatStoryArgs> = {
  name: "The +N chip lists the folded chips",
  play: overflowMenu,
};

export const SeePopover: Story<ChatStoryArgs> = {
  name: "What the agent can see",
  play: seePopover,
};

export const SeePopoverOpen: Story<ChatStoryArgs> = {
  name: "What the agent can see, left open",
  play: seePopoverOpen,
};

export const RemovedBlocks: Story<ChatStoryArgs> = {
  name: "A pinned chip reads removed when its blocks are deleted",
  play: removedBlocks,
};

export const LimitsAndNotes: Story<ChatStoryArgs> = {
  name: "The counter, the notes and a paste cut to fit",
  play: limitsAndNotes,
};

export const NinthPin: Story<ChatStoryArgs> = {
  name: "A ninth pinned item is refused in words",
  play: ninthPinIsRefused,
};

export const DraftEveryShape: Story<ChatStoryArgs> = {
  name: "The draft and the field survive every shape",
  args: { start: "bar" },
  play: draftSurvivesEveryShape,
};

export const DockedWithChips: Story<ChatStoryArgs> = {
  name: "Docked with the chips",
  args: { start: "docked" },
  play: async (context) => {
    expectTrue(await settledIn(context, "docked"), "the column is drawn");
    expectTrue(
      context.canvasElement.querySelector("[data-chip-row]") !== null,
      "the chips are in the column",
    );
  },
};

export const FullScreenWithChips: Story<ChatStoryArgs> = {
  name: "Full screen with the chips",
  args: { start: "full_screen" },
  play: async (context) => {
    expectTrue(await settledIn(context, "fullScreen"), "the chat is full screen");
    expectTrue(
      context.canvasElement.querySelector("[data-chip-row]") !== null,
      "the chips are in full screen",
    );
  },
};

export const LongDraft: Story<ChatStoryArgs> = {
  name: "A long draft grows the field to eight lines and then scrolls",
  args: {
    draft: Array.from({ length: 14 }, (_, at) => `Line ${at + 1} of the question`).join("\n"),
  },
  play: async (context) => {
    expectTrue(await settledIn(context, "floating"), "the panel is open");
    const input = context.canvasElement.querySelector<HTMLTextAreaElement>("textarea");
    expectTrue(input !== null && input.scrollHeight > input.clientHeight, "the field scrolls");
  },
};

export const ReducedMotion: Story<ChatStoryArgs> = {
  name: "Chips under reduced motion",
  play: reducedMotionChips,
};

export const NoModel: Story<ChatStoryArgs> = {
  name: "No model set up: no chips, the field says why",
  args: { ready: false },
  play: setupShowsNoChips,
};

export const SeeDoesNotReturn: Story<ChatStoryArgs> = {
  name: "The popover stays shut after the chat goes to the bar and back",
  play: seeDoesNotReturn,
};

export const SeeOutsidePress: Story<ChatStoryArgs> = {
  name: "A press outside closes the popover and keeps the keyboard",
  play: seeOutsidePressKeepsFocus,
};

export const UndoMidEdit: Story<ChatStoryArgs> = {
  name: "Undo in the field leaves the chips alone",
  play: undoMidEdit,
};
