/**
 * @module
 * The agent chat (agent chat step 4, docs/features/agent-chat.md) in the window as the app lays it
 * out, in both themes (storybook/scripts/interactionTests.ts runs every story in each) and the
 * mirrored language: the bar at rest on a board, the bar with no model set up, the floating panel,
 * the docked column beside a board and beside Home and Settings, full screen, the shapes with the
 * keyboard only, under reduced motion, a layer that fails, and the 10,000 block board the chat docks
 * beside as the performance probe docks it. Every story plays the check that belongs to it. Story
 * files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  aFailedChatReleasesTheStrip,
  barRestsOnTheBoard,
  dockedAndCenteredBesideTheBoard,
  dockedBesideTheBoard,
  escapeCollapses,
  expandKeepsTheComposer,
  fullScreenAndBack,
  keyboardReachesEverything,
  pillsDockAndFloat,
  plainScreenDocks,
  reducedMotionJumps,
  settledIn,
  toolbarWithTheChat,
} from "../../../storybook/harness/chatPlays.ts";
import {
  closeFadesThenTheBarArrives,
  collapseFadesTheTitleRow,
  floatSettlesTheTitleRow,
} from "../../../storybook/harness/chatExitPlays.ts";
import {
  longTitleEndsInAnEllipsis,
  titleRowHasRoom,
} from "../../../storybook/harness/chatHeaderPlays.ts";
import {
  captionsFloatOverTheColumn,
  dockedChatSharesTheShell,
  dockedIslandWithNoBoard,
} from "../../../storybook/harness/chatIslandPlays.ts";
import {
  dockedColumnFitsTheRoom,
  titleBarBesideTheColumn,
} from "../../../storybook/harness/chatRoomPlays.ts";
import { ChatStory, type ChatStoryArgs } from "../../../storybook/harness/chatStory.tsx";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

const meta: StoryMeta<ChatStoryArgs> = {
  title: "App/Agent chat",
  render: (args) => <ChatStory {...args} />,
  args: { screen: "board" },
  parameters: { layout: "fullscreen" },
};

export default meta;

export const BarAtRest: Story<ChatStoryArgs> = {
  name: "Board, the bar at rest",
  play: barRestsOnTheBoard,
};

export const BarNotReady: Story<ChatStoryArgs> = {
  name: "Board, the bar with no model set up",
  args: { ready: false },
  play: async (context) => {
    expectTrue(await settledIn(context, "bar"), "the bar rests");
    const placeholder = context.canvasElement.querySelector("textarea")?.getAttribute(
      "placeholder",
    );
    expectTrue(
      placeholder === "Set up the built-in agent to start",
      "the not ready words are the placeholder",
    );
  },
};

export const Expand: Story<ChatStoryArgs> = {
  name: "Board, the bar grows into the panel and the composer stays",
  play: expandKeepsTheComposer,
};

export const EscapeCollapses: Story<ChatStoryArgs> = {
  name: "Board, Escape collapses the panel and gives the keyboard back",
  play: escapeCollapses,
};

export const Floating: Story<ChatStoryArgs> = {
  name: "Board, the floating panel and its pills",
  args: { start: "floating" },
  play: pillsDockAndFloat,
};

export const Docked: Story<ChatStoryArgs> = {
  name: "Board, docked beside the board",
  args: { start: "docked" },
  play: dockedAndCenteredBesideTheBoard,
};

export const FullScreen: Story<ChatStoryArgs> = {
  name: "Board, full screen and back with the keyboard",
  args: { start: "floating" },
  play: fullScreenAndBack,
};

export const FullScreenOpen: Story<ChatStoryArgs> = {
  name: "Board, full screen",
  args: { start: "full_screen" },
  play: async (context) => {
    expectTrue(
      await settledIn(context, "fullScreen"),
      "the chat fills the area under the title bar",
    );
  },
};

export const HomeAtRest: Story<ChatStoryArgs> = {
  name: "Home, the chat closed",
  args: { screen: "home" },
  play: async (context) => {
    expectTrue(await settledIn(context, "closed"), "nothing is drawn of the chat");
  },
};

export const HomeDocks: Story<ChatStoryArgs> = {
  name: "Home, the chat opens docked from the title bar",
  args: { screen: "home" },
  play: plainScreenDocks,
};

export const SettingsDocks: Story<ChatStoryArgs> = {
  name: "Settings, the chat opens docked from the title bar",
  args: { screen: "settings" },
  play: plainScreenDocks,
};

export const ReducedMotion: Story<ChatStoryArgs> = {
  name: "Board, every shape change under reduced motion",
  play: reducedMotionJumps,
};

export const CollapseAnimatesTheTitleRow: Story<ChatStoryArgs> = {
  name: "Board, Collapse fades the title row and the content while the glass shrinks",
  args: { start: "floating" },
  play: collapseFadesTheTitleRow,
};

export const CloseAnimatesTheTitleRow: Story<ChatStoryArgs> = {
  name: "Board, Close fades the column and its title row, then the bar arrives",
  args: { start: "docked" },
  play: closeFadesThenTheBarArrives,
};

export const CloseFromFullScreenArrivesAsTheBar: Story<ChatStoryArgs> = {
  name: "Board, Close from full screen fades out, then the bar arrives",
  args: { start: "full_screen" },
  play: closeFadesThenTheBarArrives,
};

export const FloatSettlesTheTitleRow: Story<ChatStoryArgs> = {
  name: "Board, Float settles the title row in as the column moves",
  args: { start: "docked" },
  play: floatSettlesTheTitleRow,
};

export const KeyboardOnly: Story<ChatStoryArgs> = {
  name: "Board, the keyboard reaches every control",
  args: { start: "floating" },
  play: keyboardReachesEverything,
};

export const ChatThrows: Story<ChatStoryArgs> = {
  name: "Board, a chat that fails releases the strip and keeps the draft",
  args: { fault: true },
  play: aFailedChatReleasesTheStrip,
};

export const OverTheBoard: Story<ChatStoryArgs> = {
  name: "Over the 10,000 block board",
  args: { size: "large" },
  play: async (context) => {
    expectTrue(await settledIn(context, "bar"), "the bar rests over the large board");
  },
};

export const OverTheBoardFloating: Story<ChatStoryArgs> = {
  name: "Over the 10,000 block board, the panel floating",
  args: { size: "large", start: "floating" },
  play: async (context) => {
    expectTrue(await settledIn(context, "floating"), "the panel floats over the large board");
  },
};

export const ToolbarWithTheBar: Story<ChatStoryArgs> = {
  name: "Toolbar on the 10,000 block board, the bar at rest",
  args: { size: "toolbar" },
  play: (context) => toolbarWithTheChat(context, "bar"),
};

export const ToolbarWithThePanel: Story<ChatStoryArgs> = {
  name: "Toolbar on the 10,000 block board, the panel open",
  args: { size: "toolbar", start: "floating" },
  play: (context) => toolbarWithTheChat(context, "floating"),
};

export const ToolbarWithTheColumn: Story<ChatStoryArgs> = {
  name: "Toolbar on the 10,000 block board, the chat docked",
  args: { size: "toolbar", start: "docked" },
  play: (context) => toolbarWithTheChat(context, "docked"),
};

/**
 * The floating panel's title row: room at the corners and from the first message.
 */
export const FloatingTitleRoom: Story<ChatStoryArgs> = {
  name: "Board, the floating panel's title row has room above the first message",
  args: { start: "floating" },
  play: (context) => titleRowHasRoom(context, "floating"),
};

/**
 * The docked column's title row.
 */
export const DockedTitleRoom: Story<ChatStoryArgs> = {
  name: "Board, the docked column's title row has room above the first message",
  args: { start: "docked" },
  play: (context) => titleRowHasRoom(context, "docked"),
};

/**
 * Full screen's title row, in the corners.
 */
export const FullScreenTitleRoom: Story<ChatStoryArgs> = {
  name: "Board, full screen's title row has room above the first message",
  args: { start: "full_screen" },
  play: (context) => titleRowHasRoom(context, "fullScreen"),
};

/**
 * A title far longer than the row ends in an ellipsis and never pushes a button out.
 */
export const FloatingLongTitle: Story<ChatStoryArgs> = {
  name: "Board, a long title ends in an ellipsis and keeps every button in reach",
  args: { start: "floating" },
  play: (context) => longTitleEndsInAnEllipsis(context, "floating"),
};

/**
 * The docked column stands the window's full height from its top edge, and the title bar ends at
 * the column's edge (ADR-0631, #3704): the mark and Search stay whole beside it, also when the
 * bar is only 360 wide.
 */
export const DockedTitleBarBeside: Story<ChatStoryArgs> = {
  name: "Board, the docked column is the window's full height and the title bar ends at it",
  args: { start: "docked" },
  play: titleBarBesideTheColumn,
};

/**
 * A window that draws its own frame, as the app does on Windows: the caption buttons float at the
 * window's end above the docked column and its island starts below them (ADR-0631).
 */
export const DockedCustomFrame: Story<ChatStoryArgs> = {
  name: "Board, docked, a window that draws its own frame",
  args: { start: "docked", frame: "custom" },
  play: captionsFloatOverTheColumn,
};

/**
 * The docked column beside an open Layers panel: one family of docked panels (pitfall P32).
 */
export const DockedBesideLayers: Story<ChatStoryArgs> = {
  name: "Board, the docked column shares the docked panels' shell beside Layers",
  args: { start: "docked" },
  play: dockedChatSharesTheShell,
};

/**
 * With no board under it (Home) the island is only `chrome-inset` from the window's edges.
 */
export const HomeDockedIsland: Story<ChatStoryArgs> = {
  name: "Home, the docked column is an island inset from the window's edges",
  args: { screen: "home", start: "docked" },
  play: dockedIslandWithNoBoard,
};

/**
 * The chat docked beside the board in a window of 800 by 600 (#3146, pitfall P9). Its picture is
 * not compared yet: the baselines for the new size are still to be taken, twice and looked at.
 */
export const DockedSmallWindow: Story<ChatStoryArgs> = {
  ...Docked,
  name: "Board, docked, window 800 by 600",
  parameters: { screenSize: "small" },
  play: dockedBesideTheBoard,
  tags: ["unsteady-picture"],
};

/**
 * The chat docked beside the board in a window of 600 by 450 at 200 percent zoom (#3363, pitfall
 * P9): the column leaves the canvas 200 pixels, and the blocks that were in view still lie inside
 * it. Its picture is not compared yet: the baselines for the new size are still to be taken,
 * twice and looked at.
 */
export const DockedZoomed: Story<ChatStoryArgs> = {
  ...Docked,
  name: "Board, docked, window 600 by 450 at 200 percent",
  parameters: { screenSize: "zoomed" },
  play: dockedBesideTheBoard,
  tags: ["unsteady-picture"],
};

/**
 * The docked column in a window that leaves the strip less room than the column's width (774
 * wide, 294 of room): the column is drawn at the room, so it never covers the board's zoom card,
 * minimap, tool rail or toolbar.
 */
export const DockedKeepsToTheRoom: Story<ChatStoryArgs> = {
  ...Docked,
  name: "Board, docked, the column keeps to the room the window grants",
  play: dockedColumnFitsTheRoom,
};
