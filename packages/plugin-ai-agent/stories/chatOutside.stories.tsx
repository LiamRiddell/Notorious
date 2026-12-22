/**
 * @module
 * The agent chat outside a board (agent chat step 7, docs/features/agent-chat.md sections 2.2 and 8)
 * in the window as the app lays it out, in both themes (storybook/scripts/interactionTests.ts runs
 * every story in each) and the mirrored language: the docked chat on the vault's home, on a project's
 * home and on Settings, each empty with the honest words of its screen and the chips that belong to
 * it, each with a conversation asked and answered with no board on screen, with no model set up, and
 * with a core that cannot answer. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  asksWithNoBoard,
  dockedWithNoBoard,
  noModelOnAScreenWithNoBoard,
  refusalIsCalmWithNoBoard,
} from "../../../storybook/harness/chatOutsidePlays.ts";
import { ChatStory, type ChatStoryArgs } from "../../../storybook/harness/chatStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<ChatStoryArgs> = {
  title: "App/Agent chat outside a board",
  render: (args) => <ChatStory {...args} />,
  args: { screen: "home", start: "docked", vault: { project: false } },
  parameters: { layout: "fullscreen" },
};

export default meta;

export const VaultHome: Story<ChatStoryArgs> = {
  name: "Vault home, docked and empty",
  play: (context) =>
    dockedWithNoBoard(context, "vault", "Ask about your boards", ["vault"], "My vault"),
};

export const ProjectHome: Story<ChatStoryArgs> = {
  name: "Project home, docked and empty",
  args: { vault: { project: true } },
  play: (context) =>
    dockedWithNoBoard(context, "project", "Ask about this project", ["project", "vault"], "Trips"),
};

export const SettingsEmpty: Story<ChatStoryArgs> = {
  name: "Settings, docked and empty",
  args: { screen: "settings" },
  play: (context) =>
    dockedWithNoBoard(context, "settings", "does not see Settings", ["vault"], "My vault"),
};

export const VaultHomeAsks: Story<ChatStoryArgs> = {
  name: "Vault home, a question asked and answered",
  play: (context) => asksWithNoBoard(context, "My vault"),
};

export const ProjectHomeAsks: Story<ChatStoryArgs> = {
  name: "Project home, a question asked and answered",
  args: { vault: { project: true } },
  play: (context) => asksWithNoBoard(context, "Trips"),
};

export const SettingsAsks: Story<ChatStoryArgs> = {
  name: "Settings, a question asked and answered",
  args: { screen: "settings" },
  play: (context) => asksWithNoBoard(context, "My vault"),
};

export const LongReplyDocked: Story<ChatStoryArgs> = {
  name: "Vault home, a long reply scrolls inside the column",
  args: { script: "long" },
  play: (context) => asksWithNoBoard(context, "My vault"),
};

export const NoModelOnHome: Story<ChatStoryArgs> = {
  name: "Vault home, no model set up",
  args: { ready: false },
  play: noModelOnAScreenWithNoBoard,
};

export const CoreRefuses: Story<ChatStoryArgs> = {
  name: "Vault home, a core that refuses is said calmly",
  args: { script: "refused" },
  play: refusalIsCalmWithNoBoard,
};
