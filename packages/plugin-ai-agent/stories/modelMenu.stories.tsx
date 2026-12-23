/**
 * @module
 * The chat's model chip and menu (agent chat step 12d, docs/features/agent-chat.md section 5.24) in
 * the window as the app lays it out, in both themes (storybook/scripts/interactionTests.ts runs every
 * story in each) and the mirrored language: the menu over five hundred models drawing only the rows in
 * view, typing and choosing with the keyboard, Escape closing the menu before the chat, an agent with
 * no model, and an agent turned off with its one way forward. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import {
  chooseAModel,
  ctrlDKeepsAFavoriteAndDuplicatesNothing,
  enterOnAButtonIsTheButtons,
  escapeClosesTheMenuFirst,
  menuChooses,
  menuListsEveryModel,
  refusedKeyAgent,
  turnedOffAgent,
} from "../../../storybook/harness/modelMenuPlays.ts";
import { ChatStory, type ChatStoryArgs } from "../../../storybook/harness/chatStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<ChatStoryArgs> = {
  title: "App/Agent chat model menu",
  render: (args) => <ChatStory {...args} />,
  args: { screen: "board", start: "floating", menu: "ready" },
  parameters: { layout: "fullscreen" },
};

export default meta;

export const MenuChooses: Story<ChatStoryArgs> = {
  name: "The menu lists each provider's models and a choice sets the agent's",
  play: menuChooses,
};

export const EscapeClosesTheMenuFirst: Story<ChatStoryArgs> = {
  name: "Escape closes the menu before the chat",
  play: escapeClosesTheMenuFirst,
};

export const NoModelAsksToChoose: Story<ChatStoryArgs> = {
  name: "An agent with no model asks to choose one",
  args: { menu: "none", ready: false },
  play: chooseAModel,
};

export const TurnedOffAgent: Story<ChatStoryArgs> = {
  name: "A turned off agent says what is missing and is never switched",
  args: { menu: "off", ready: false },
  play: turnedOffAgent,
};

export const RefusedKeyAgent: Story<ChatStoryArgs> = {
  name: "A refused key says the provider did not accept it, never that it is gone",
  args: { menu: "refused", ready: false },
  play: refusedKeyAgent,
};

export const EnterOnAButtonIsTheButtons: Story<ChatStoryArgs> = {
  name: "Enter on Manage providers or Refresh never chooses a model",
  play: enterOnAButtonIsTheButtons,
};

export const CtrlDKeepsAFavoriteAndDuplicatesNothing: Story<ChatStoryArgs> = {
  name: "Ctrl D in the menu keeps a favorite and duplicates nothing",
  play: ctrlDKeepsAFavoriteAndDuplicatesNothing,
};

export const ListsEveryModelOfALongList: Story<ChatStoryArgs> = {
  name: "A list of forty models says how many there are and scrolls or searches to each",
  args: { menu: "forty" },
  play: menuListsEveryModel,
};
