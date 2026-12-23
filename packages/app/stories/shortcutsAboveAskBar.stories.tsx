/**
 * @module
 * The keyboard shortcuts sheet in a short window with the chat's ask bar at the foot of the board
 * (#4001), in both themes: the sheet rests above the bar, shows more than two and a half lines of
 * rows, and lists no key of a tool that is not on the rail. The window is 768 pixels tall as a
 * small laptop's is (the story page is 1200 wide, which changes no line of rows). Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { ChatStory, type ChatStoryArgs } from "../../../storybook/harness/chatStory.tsx";
import { ShortWindow } from "../../../storybook/harness/shortWindow.tsx";
import { sheetRestsAboveTheAskBar } from "../../../storybook/harness/shortcutsAboveAskBarPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The window's height in pixels.
 */
const WINDOW_HEIGHT = 768;

/**
 * The plugins the build a person installs has turned off: Table and Mermaid.
 */
const UNRELEASED = ["tables", "diagrams"] as const;

const meta: StoryMeta<ChatStoryArgs> = {
  title: "App/ShortcutsAboveAskBar",
  render: (args) => (
    <ShortWindow height={WINDOW_HEIGHT} pluginsOff={UNRELEASED}>
      <ChatStory {...args} />
    </ShortWindow>
  ),
  args: { screen: "board" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The sheet open over the ask bar in a 768 pixel window.
 */
export const SheetAboveTheBar: Story<ChatStoryArgs> = {
  name: "Sheet above the ask bar, small window",
  play: sheetRestsAboveTheAskBar,
};
