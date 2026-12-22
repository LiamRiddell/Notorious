/**
 * @module
 * Sending from the agent chat (agent chat step 6, docs/features/agent-chat.md sections 3.2, 5.8 to
 * 5.10 and 13) in the window as the app lays it out, in both themes (storybook/scripts/
 * interactionTests.ts runs every story in each) and the mirrored language: a question sent with
 * Enter and answered, the agent thinking with Stop and the calm line Stop leaves, a model that cannot
 * be reached, a core that refuses, a chat with no model, the keys of the field, a long reply in the
 * docked column, and a chat that fails after a conversation. Every story plays the check that belongs
 * to it, against the story's stand-in core. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import {
  conversationSurvivesAFault,
  cutReplySaysSo,
  keysOfTheField,
  logFocusRingIsWhole,
  longReplyScrolls,
  newChatStartsAgain,
  noModelSaysSo,
  refusedIsSaid,
  sendsAndAnswers,
  streamsWhileItWorks,
  thinksThenStops,
  unreachableIsSaid,
} from "../../../storybook/harness/chatSendPlays.ts";
import { ChatStory, type ChatStoryArgs } from "../../../storybook/harness/chatStory.tsx";
import { THREE } from "../../../storybook/harness/composerPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<ChatStoryArgs> = {
  title: "App/Agent chat send",
  render: (args) => <ChatStory {...args} />,
  args: { screen: "board", start: "floating", selection: THREE },
  parameters: { layout: "fullscreen" },
};

export default meta;

export const SendsAndAnswers: Story<ChatStoryArgs> = {
  name: "A question sent with Enter and answered",
  play: sendsAndAnswers,
};

export const NewChatStartsAgain: Story<ChatStoryArgs> = {
  name: "New chat: unavailable until something is said, then an empty chat with the draft kept",
  play: newChatStartsAgain,
};

export const ThinksThenStops: Story<ChatStoryArgs> = {
  name: "The agent is thinking, and Stop leaves a calm line",
  args: { script: "slow" },
  play: thinksThenStops,
};

export const UnreachableIsSaid: Story<ChatStoryArgs> = {
  name: "A model that cannot be reached is said in plain words",
  args: { script: "unreachable" },
  play: unreachableIsSaid,
};

export const RefusedIsSaid: Story<ChatStoryArgs> = {
  name: "A core that refuses the question is said calmly",
  args: { script: "refused" },
  play: refusedIsSaid,
};

export const NoModelSaysSo: Story<ChatStoryArgs> = {
  name: "No model set up: the empty state says where to add one",
  args: { ready: false },
  play: noModelSaysSo,
};

export const KeysOfTheField: Story<ChatStoryArgs> = {
  name: "Enter sends, Shift+Enter adds a line, an empty field cannot send",
  args: { script: "slow" },
  play: keysOfTheField,
};

export const LongReplyDocked: Story<ChatStoryArgs> = {
  name: "A long reply in the docked column",
  args: { start: "docked", script: "long" },
  play: longReplyScrolls,
};

export const LogFocusRing: Story<ChatStoryArgs> = {
  name: "The log's focus ring is whole in the docked column",
  args: { start: "docked", script: "long" },
  play: logFocusRingIsWhole,
};

export const ConversationSurvivesAFault: Story<ChatStoryArgs> = {
  name: "A chat that fails after a conversation keeps it and the draft",
  args: { fault: true },
  play: conversationSurvivesAFault,
};

export const StreamsWhileItWorks: Story<ChatStoryArgs> = {
  name: "A reply grows while the agent works, then is replaced by the whole reply",
  args: { script: "streams" },
  play: streamsWhileItWorks,
};

export const CutReplySaysSo: Story<ChatStoryArgs> = {
  name: "A reply the model's length limit cut says so and offers Continue",
  args: { script: "cut" },
  play: cutReplySaysSo,
};
