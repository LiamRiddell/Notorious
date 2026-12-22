/**
 * @module
 * The page's toasts over the app with the agent chat in each shape, in both themes
 * (storybook/scripts/interactionTests.ts runs every story in each) and the mirrored language
 * (the owner's feedback of 5 December 2026): one toast over the docked column, the floating panel
 * and the bar, a stack of five of which three show, long words, Escape to dismiss, and a stack that
 * empties under the pointer. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  emptiedStackLetsGo,
  escapeDismisses,
  longWordsStayInside,
  threeShowAndNeverOverlap,
  toastClearsTheChat,
} from "../../../storybook/harness/notifyPlays.ts";
import { NotifyStory, type NotifyStoryArgs } from "../../../storybook/harness/notifyStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<NotifyStoryArgs> = {
  title: "Board/Notifications",
  render: (args) => <NotifyStory {...args} />,
  args: { chat: "bar", toasts: "one" },
  parameters: { layout: "fullscreen" },
};

export default meta;

export const OverTheBar: Story<NotifyStoryArgs> = {
  name: "One toast over the chat bar",
  play: (context) => toastClearsTheChat(context, "bar"),
};

export const OverTheFloatingPanel: Story<NotifyStoryArgs> = {
  name: "One toast over the floating panel",
  args: { chat: "floating" },
  play: (context) => toastClearsTheChat(context, "floating"),
};

export const BesideTheDockedColumn: Story<NotifyStoryArgs> = {
  name: "One toast beside the docked column, centered on the board",
  args: { chat: "docked" },
  play: (context) => toastClearsTheChat(context, "docked"),
};

export const ManyAtOnce: Story<NotifyStoryArgs> = {
  name: "Five toasts at once: three show, newest at the bottom",
  args: { toasts: "many" },
  play: (context) => threeShowAndNeverOverlap(context, "bar"),
};

export const ManyBesideTheDockedColumn: Story<NotifyStoryArgs> = {
  name: "Five toasts beside the docked column",
  args: { chat: "docked", toasts: "many" },
  play: (context) => threeShowAndNeverOverlap(context, "docked"),
};

export const LongWords: Story<NotifyStoryArgs> = {
  name: "Long words are cut inside the toast",
  args: { toasts: "long" },
  play: longWordsStayInside,
};

export const EscapeDismisses: Story<NotifyStoryArgs> = {
  name: "Escape in a toast dismisses it and gives the keyboard back",
  args: { toasts: "dismissible" },
  play: escapeDismisses,
};

export const EmptiedUnderThePointer: Story<NotifyStoryArgs> = {
  name: "The last toast dismissed under the pointer lets the stack go",
  args: { toasts: "dismissible" },
  play: emptiedStackLetsGo,
};
