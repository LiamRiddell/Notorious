/**
 * @module
 * The board's chrome drawn with the kit's own parts (ADR-0046, ADR-0076), run in both themes: the
 * title bar's path (the vault, the project and the board) with the board menu behind More and no
 * board pill on the canvas; the tool rail with Undo and Redo; who else is here at the top end
 * (the people bar, #151, with zero, one, three, five and twelve others);
 * and the zoom card with the minimap at the bottom end. The stories check the parts' places,
 * that each press runs its command, and the board menu with each submenu open, its rows run and
 * walked by keys (#148), its Timer row starting a board timer (#993).
 * Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import {
  boardMenuByKeys,
  boardMenuRuns,
  boardSubmenuShows,
  editSubmenuShows,
  helpSubmenuShows,
  preferencesSubmenuShows,
} from "../../../storybook/harness/boardMenuPlays.ts";
import {
  gridAtZoom,
  gridDrawn,
  gridFollowsZoom,
  gridSwitchedByKey,
} from "../../../storybook/harness/gridPlays.ts";
import {
  backGoesBack,
  canvasControlsOnBoard,
  chromeAtRest,
  nobodyElseHere,
  zoomCardRuns,
  zoomLadderKeys,
  zoomStepCutShort,
} from "../../../storybook/harness/chromePlays.ts";
import {
  boardMenuNamesThePlace,
  homeAndBoardName,
  nameSwitchesAndRenames,
  titleByKeyboard,
} from "../../../storybook/harness/navPlays.ts";
import {
  zoomCardArrives,
  zoomCardArrivesReducedMotion,
  zoomCardWaits,
} from "../../../storybook/harness/zoomCardPendingPlays.ts";
import { minimapMovesTheView } from "../../../storybook/harness/minimapPlays.ts";
import {
  cornerBesideTheMinimapResizes,
  pressesReachTheBoard,
  pressesReachTheBoardWithoutTheMap,
} from "../../../storybook/harness/islandPressPlays.ts";
import {
  avatarsComeAndGoAtOnce,
  avatarsJoinAndLeave,
} from "../../../storybook/harness/peopleMotionPlays.ts";
import {
  levelKeepsItsNeighbors,
  minimapFadesUnderReducedMotion,
  minimapOpensAndCloses,
} from "../../../storybook/harness/zoomCardMotionPlays.ts";
import {
  everyChromeButtonHasATooltip,
  zoomCardTooltips,
} from "../../../storybook/harness/islandTooltipPlays.ts";
import { minimapShowsPeerViews } from "../../../storybook/harness/minimapPeerPlays.ts";
import {
  chipPointsToACollaborator,
  chipsMerge,
  crowdedChipFits,
} from "../../../storybook/harness/edgeChipPlays.ts";
import { followingFrame, followsACollaborator } from "../../../storybook/harness/followPlays.ts";
import { followAgainPill, followsAgain } from "../../../storybook/harness/followAgainPlays.ts";
import { peopleBarShows, personMenuRuns } from "../../../storybook/harness/peoplePlays.ts";
import { floatsEmoji } from "../../../storybook/harness/floatingEmojiPlays.ts";
import { bringsEveryone } from "../../../storybook/harness/summonPlays.ts";
import { showsADotVote } from "../../../storybook/harness/votePlays.ts";
import { typesACursorChat } from "../../../storybook/harness/cursorChatPlays.ts";
import { timerFromBoardMenu } from "../../../storybook/harness/boardTimerPlays.ts";
import { edgeChipRowsMeasured } from "../../../storybook/harness/chromeRowPlays.ts";
import { ChromeStory, type ChromeStoryArgs } from "../../../storybook/harness/chromeStory.tsx";
import {
  forcedColorsSelection,
  moreContrastSelection,
  moreContrastSetting,
} from "../../../storybook/harness/highContrastPlays.ts";
import {
  oneCommandThreePlaces,
  shortcutsByKey,
  shortcutsNoMatch,
  shortcutsOnMac,
  shortcutsOpen,
} from "../../../storybook/harness/shortcutsPlays.ts";
import {
  shortcutsChangedRow,
  shortcutsClearSearch,
  shortcutsEscapeOrder,
  shortcutsEscapeWhileComposing,
  shortcutsReducedMotion,
  shortcutsSettingsLink,
  shortcutsSlides,
} from "../../../storybook/harness/shortcutsSheetPlays.ts";
import { stepsByKeyboard } from "../../../storybook/harness/blockStepPlays.ts";
import { readerAnnounces } from "../../../storybook/harness/readerPlays.ts";
import {
  regionsAreAnnounced,
  regionsByKeyboard,
  skipLinksGoWhereTheySay,
  skipLinkShowsOnFocus,
  toastIsOneRegion,
} from "../../../storybook/harness/regionPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

/**
 * The small board with two people and an agent on it, nothing open.
 */
const meta: StoryMeta<ChromeStoryArgs> = {
  title: "Board/Chrome",
  render: (args) => <ChromeStory {...args} />,
  args: { peers: true, menuPath: "" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The whole chrome at rest: the path in the title bar, the rail, who else is here and the zoom
 * card with the minimap.
 */
export const AtRest: Story<ChromeStoryArgs> = {
  name: "At rest",
  play: chromeAtRest,
};

/**
 * An Undo toast over the board, in the page's toast layer: the toasts are a region the keyboard
 * goes round (#2993).
 */
export const ToastOverTheBoard: Story<ChromeStoryArgs> = {
  name: "Toast over the board",
  args: { toast: true },
  play: toastIsOneRegion,
};

/**
 * Alone on the board: nothing at the top end.
 */
export const Alone: Story<ChromeStoryArgs> = {
  name: "Alone",
  args: { peers: false },
  play: nobodyElseHere,
};

/**
 * The zoom card's buttons show their names and keys above the card, the level names its menu, and
 * an open menu shows no tooltip (#1883).
 */
export const ZoomCardTooltips: Story<ChromeStoryArgs> = {
  name: "Zoom card tooltips",
  play: zoomCardTooltips,
};

/**
 * Presses beside the islands reach the board: with the minimap open, nothing but the visible cards
 * takes a press, so the space beside the minimap is the board's (#1789).
 */
export const PressesReachTheBoard: Story<ChromeStoryArgs> = {
  name: "Presses reach the board",
  play: pressesReachTheBoard,
};

/**
 * The zoom card's tools, its menu above it and the minimap's toggle.
 */
export const ZoomCard: Story<ChromeStoryArgs> = {
  name: "Zoom card",
  play: zoomCardRuns,
};

/**
 * A wheel scroll during Zoom in's glide stops the board where it was, and the zoom card reads
 * that zoom, not the step's target (#1405).
 */
export const ZoomStepCutShort: Story<ChromeStoryArgs> = {
  name: "Zoom step cut short",
  play: zoomStepCutShort,
};

/**
 * The canvas controls on the board: Zoom in from 100% to 120%, M hiding and showing the minimap,
 * and a wheel over the controls leaving the view still (#133).
 */
export const CanvasControlsOnBoard: Story<ChromeStoryArgs> = {
  name: "Canvas controls on the board",
  play: canvasControlsOnBoard,
};

/**
 * The board menu behind More with View and Grid open, the minimap's switch turned off and the
 * grid hidden from it.
 */
export const BoardMenu: Story<ChromeStoryArgs> = {
  name: "Board menu",
  args: { menuPath: "view/grid" },
  play: boardMenuRuns,
};

/**
 * The board menu with Board open: History dimmed with its reason, and Board details.
 */
export const BoardMenuBoard: Story<ChromeStoryArgs> = {
  name: "Board menu, Board",
  args: { menuPath: "board" },
  play: boardSubmenuShows,
};

/**
 * The board menu with Edit open, Undo and Redo dimmed with nothing done yet.
 */
export const BoardMenuEdit: Story<ChromeStoryArgs> = {
  name: "Board menu, Edit",
  args: { menuPath: "edit" },
  play: editSubmenuShows,
};

/**
 * The board menu with Preferences open: Theme, Mouse or trackpad and the switches.
 */
export const BoardMenuPreferences: Story<ChromeStoryArgs> = {
  name: "Board menu, Preferences",
  args: { menuPath: "preferences" },
  play: preferencesSubmenuShows,
};

/**
 * The board menu with Help open: Keyboard shortcuts, F1.
 */
export const BoardMenuHelp: Story<ChromeStoryArgs> = {
  name: "Board menu, Help",
  args: { menuPath: "help" },
  play: helpSubmenuShows,
};

/**
 * The board menu with View open (#993, #1908): its Timer row opens the setup, Start runs 5 minutes
 * as the person's board timer at the top middle, and its Stop takes it away.
 */
export const BoardMenuTimer: Story<ChromeStoryArgs> = {
  name: "Board menu, Timer",
  args: { menuPath: "view" },
  play: timerFromBoardMenu,
};

/**
 * The keyboard shortcuts sheet docked at the bottom of the board, on its first tab (#185).
 */
export const ShortcutsSheet: Story<ChromeStoryArgs> = {
  name: "Keyboard shortcuts",
  args: { shortcuts: true },
  play: shortcutsOpen,
};

/**
 * One command, three places: Zoom in draws the same key caps in the shortcuts sheet, in its
 * button's tooltip and in the zoom menu's row (#1699).
 */
export const OneCommandThreePlaces: Story<ChromeStoryArgs> = {
  name: "One command, three places",
  args: { shortcuts: true },
  play: oneCommandThreePlaces,
};

/**
 * ? opens the sheet, the board pans above it, "fit" leaves two rows and Escape closes it (#185).
 */
export const ShortcutsByKey: Story<ChromeStoryArgs> = {
  name: "Keyboard shortcuts by key",
  play: shortcutsByKey,
};

/**
 * The sheet searching for something no shortcut does: "No shortcuts match" (#185).
 */
export const ShortcutsNoMatch: Story<ChromeStoryArgs> = {
  name: "Keyboard shortcuts, no match",
  args: { shortcuts: true },
  play: shortcutsNoMatch,
};

/**
 * The sheet in macOS words, searching "undo" (#185).
 */
export const ShortcutsOnMac: Story<ChromeStoryArgs> = {
  name: "Keyboard shortcuts on a Mac",
  args: { shortcuts: true, platform: "macos" },
  play: shortcutsOnMac,
};

/**
 * Clear search, in the no match state, empties the field and gives it the keyboard (#1736).
 */
export const ShortcutsClearSearch: Story<ChromeStoryArgs> = {
  name: "Keyboard shortcuts, clear the search",
  play: shortcutsClearSearch,
};

/**
 * Escape empties the sheet's search first and closes the sheet second, and the keyboard goes back
 * to the board (design specification 4.20.3, #1736).
 */
export const ShortcutsEscapeOrder: Story<ChromeStoryArgs> = {
  name: "Keyboard shortcuts, Escape order",
  play: shortcutsEscapeOrder,
};

/**
 * Escape belongs to an input method's composition while one runs (#1736).
 */
export const ShortcutsEscapeComposing: Story<ChromeStoryArgs> = {
  name: "Keyboard shortcuts, Escape while composing",
  play: shortcutsEscapeWhileComposing,
};

/**
 * A row the person rebound shows their keys and "Changed" in caption type (#1736).
 */
export const ShortcutsChanged: Story<ChromeStoryArgs> = {
  name: "Keyboard shortcuts, a changed key",
  args: { rebound: { "board.history.undo:Undo": ["Ctrl+Shift+K"] } },
  play: shortcutsChangedRow,
};

/**
 * The last row links to Settings, Keyboard (#1736).
 */
export const ShortcutsSettingsLink: Story<ChromeStoryArgs> = {
  name: "Keyboard shortcuts, link to Settings",
  play: shortcutsSettingsLink,
};

/**
 * The sheet slides in from the board's bottom edge and leaves toward it (design specification 4.9,
 * #1736).
 */
export const ShortcutsSlide: Story<ChromeStoryArgs> = {
  name: "Keyboard shortcuts, slide",
  play: shortcutsSlides,
};

/**
 * With Reduce motion on, the sheet fades in and goes at once (#1736).
 */
export const ShortcutsReducedMotion: Story<ChromeStoryArgs> = {
  name: "Keyboard shortcuts, reduced motion",
  play: shortcutsReducedMotion,
};

/**
 * The board on the dot grid, the default (#149).
 */
export const GridDots: Story<ChromeStoryArgs> = {
  name: "Grid, dots",
  args: { grid: "dots" },
  play: gridDrawn,
};

/**
 * The board on the line grid: 1 pixel lines in the grid's color (#149).
 */
export const GridLines: Story<ChromeStoryArgs> = {
  name: "Grid, lines",
  args: { grid: "lines" },
  play: gridDrawn,
};

/**
 * The board with the grid hidden (#149).
 */
export const GridNone: Story<ChromeStoryArgs> = {
  name: "Grid, none",
  args: { grid: "none" },
  play: gridDrawn,
};

/**
 * The dot grid at 1%: the 2,500 unit level the finest drawn (#183).
 */
export const GridDotsAt1: Story<ChromeStoryArgs> = {
  name: "Grid, dots at 1%",
  args: { grid: "dots" },
  play: gridAtZoom(0.01, 2500),
};

/**
 * The dot grid at 5%: the 500 unit level the finest drawn (#183).
 */
export const GridDotsAt5: Story<ChromeStoryArgs> = {
  name: "Grid, dots at 5%",
  args: { grid: "dots" },
  play: gridAtZoom(0.05, 500),
};

/**
 * The dot grid at 25%: the 100 unit level the finest drawn (#183).
 */
export const GridDotsAt25: Story<ChromeStoryArgs> = {
  name: "Grid, dots at 25%",
  args: { grid: "dots" },
  play: gridAtZoom(0.25, 100),
};

/**
 * The dot grid at 100%: the 20 unit level the finest drawn (#183).
 */
export const GridDotsAt100: Story<ChromeStoryArgs> = {
  name: "Grid, dots at 100%",
  args: { grid: "dots" },
  play: gridAtZoom(1, 20),
};

/**
 * The dot grid at 400%: the 20 unit level the finest drawn (#183).
 */
export const GridDotsAt400: Story<ChromeStoryArgs> = {
  name: "Grid, dots at 400%",
  args: { grid: "dots" },
  play: gridAtZoom(4, 20),
};

/**
 * The line grid at 1%: the 2,500 unit level the finest drawn (#183).
 */
export const GridLinesAt1: Story<ChromeStoryArgs> = {
  name: "Grid, lines at 1%",
  args: { grid: "lines" },
  play: gridAtZoom(0.01, 2500),
};

/**
 * The line grid at 5%: the 500 unit level the finest drawn (#183).
 */
export const GridLinesAt5: Story<ChromeStoryArgs> = {
  name: "Grid, lines at 5%",
  args: { grid: "lines" },
  play: gridAtZoom(0.05, 500),
};

/**
 * The line grid at 25%: the 100 unit level the finest drawn (#183).
 */
export const GridLinesAt25: Story<ChromeStoryArgs> = {
  name: "Grid, lines at 25%",
  args: { grid: "lines" },
  play: gridAtZoom(0.25, 100),
};

/**
 * The line grid at 100%: the 20 unit level the finest drawn (#183).
 */
export const GridLinesAt100: Story<ChromeStoryArgs> = {
  name: "Grid, lines at 100%",
  args: { grid: "lines" },
  play: gridAtZoom(1, 20),
};

/**
 * The line grid at 400%: the 20 unit level the finest drawn (#183).
 */
export const GridLinesAt400: Story<ChromeStoryArgs> = {
  name: "Grid, lines at 400%",
  args: { grid: "lines" },
  play: gridAtZoom(4, 20),
};

/**
 * Zooming from 400% to 1% with the grid always drawn, each stop at the level it names (#183).
 */
export const GridFollowsZoom: Story<ChromeStoryArgs> = {
  name: "Grid follows zoom",
  args: { grid: "lines" },
  play: gridFollowsZoom,
};

/**
 * G hides the line grid and G brings it back as lines (#149).
 */
export const GridByKey: Story<ChromeStoryArgs> = {
  name: "Grid by key",
  args: { grid: "lines" },
  play: gridSwitchedByKey,
};

/**
 * The board menu walked by keys: Shift F10 on the path, the arrows to View, Space on Minimap and
 * Escape back to More.
 */
export const BoardMenuByKeys: Story<ChromeStoryArgs> = {
  name: "Board menu by keys",
  play: boardMenuByKeys,
};

/**
 * The title bar on a board (ADR-0416): Home and the board's name, left aligned, the menu after
 * it, no main menu button and no breadcrumb; the name says its project and vault.
 */
export const TitleHomeAndName: Story<ChromeStoryArgs> = {
  name: "Title: Home and the board's name",
  play: homeAndBoardName,
};

/**
 * A press on the board's name opens the board switcher; a double press renames it (ADR-0416).
 */
export const TitleNameSwitches: Story<ChromeStoryArgs> = {
  name: "Title: the name switches and renames",
  play: nameSwitchesAndRenames,
};

/**
 * Left and Right move between Home, the name and the board menu (ADR-0416).
 */
export const TitleByKeyboard: Story<ChromeStoryArgs> = {
  name: "Title: by keyboard",
  play: titleByKeyboard,
};

/**
 * The board menu starts with Open project and Open vault home and ends with the main menu
 * (ADR-0416).
 */
export const TitleBoardMenu: Story<ChromeStoryArgs> = {
  name: "Title: the board menu names the place",
  play: boardMenuNamesThePlace,
};

/**
 * A board opened from a board link: Back between Home and the path, named for the board it goes
 * to, and pressing it goes back (#418).
 */
export const OpenedFromALink: Story<ChromeStoryArgs> = {
  name: "Opened from a link",
  args: { back: "Trip plan" },
  play: backGoesBack,
};

/**
 * The minimap moving the view (#146): a click in its corner glides there, a drag of the ring
 * moves the view, Escape mid-drag puts it back, the wheel zooms and the arrows pan.
 */
export const MinimapMovesTheView: Story<ChromeStoryArgs> = {
  name: "Minimap moves the view",
  play: minimapMovesTheView,
};

/**
 * Collaborators' views on the minimap (#152): a person's and an agent's outlined in their colors,
 * and a click on the person's glides the view to the middle of what they see.
 */
export const MinimapShowsCollaboratorsViews: Story<ChromeStoryArgs> = {
  name: "Minimap shows collaborators' views",
  play: minimapShowsPeerViews,
};

/**
 * Following a collaborator's view (#153): the view takes Ayo's as Ayo moves, a wheel stops it,
 * and Stop and Ayo leaving end it too.
 */
export const FollowsACollaboratorsView: Story<ChromeStoryArgs> = {
  name: "Follows a collaborator's view",
  play: followsACollaborator,
};

/**
 * A chip at the canvas edge points to Ayo, whose pointer is off screen (#161): a click glides
 * there, Shift+click follows.
 */
export const EdgeChipPoints: Story<ChromeStoryArgs> = {
  name: "Edge chip points to a collaborator",
  play: chipPointsToACollaborator,
};

/**
 * Two pointers close together off screen share one "+2" chip (#161).
 */
export const EdgeChipsMerge: Story<ChromeStoryArgs> = {
  name: "Edge chips merge",
  play: chipsMerge,
};

/**
 * Twelve pointers close together off screen share one "+12" chip, widened to a pill that holds
 * its count at the type ramp's floor (#1189).
 */
export const EdgeChipCrowd: Story<ChromeStoryArgs> = {
  name: "Edge chip for a crowd",
  play: crowdedChipFits,
};

/**
 * The edge chip at 25%, 100% and 400% (V25 of the visual pass, #3453): five `space-unit` square on
 * `shadow-xs`, its middle 18 px in from the edge, the same at every zoom.
 */
export const EdgeChipRows: Story<ChromeStoryArgs> = {
  name: "Edge chip rows at 25%, 100% and 400%",
  play: edgeChipRowsMeasured,
};

/**
 * The frame round the canvas and the "Following Ayo" pill with Stop (#153).
 */
export const FollowingFrame: Story<ChromeStoryArgs> = {
  name: "Following frame",
  play: followingFrame,
};

/**
 * The way back after moving away from Ayo (#1254): "You left Ayo's view" with Stay here and
 * Follow again, which follows Ayo again; Stay here and Ayo leaving drop it.
 */
export const FollowsAgain: Story<ChromeStoryArgs> = {
  name: "Follows again after moving away",
  play: followsAgain,
};

/**
 * The way back to Ayo, left showing for the eye (#1254).
 */
export const FollowAgainPill: Story<ChromeStoryArgs> = {
  name: "Follow again pill",
  play: followAgainPill,
};

/**
 * The people bar with one other on the board: the agent alone, with the agent glyph (#151).
 */
export const PeopleBarOne: Story<ChromeStoryArgs> = {
  name: "People bar, one",
  args: { people: 1 },
  play: peopleBarShows(1),
};

/**
 * Three others: two people, then the agent, each ringed in its color, and no count (#151).
 */
export const PeopleBarThree: Story<ChromeStoryArgs> = {
  name: "People bar, three",
  args: { people: 3 },
  play: peopleBarShows(3),
};

/**
 * Twelve others: three people shown and "+9" for the rest, the agent among them (#151).
 */
export const PeopleBarTwelve: Story<ChromeStoryArgs> = {
  name: "People bar, twelve",
  args: { people: 12 },
  play: peopleBarShows(12),
};

/**
 * Five others: "+2" lists all five, an avatar's menu goes to their cursor and follows them, and
 * the arrow keys move along the bar (#151) but, in an avatar's open menu, through its rows (#1244).
 */
export const PersonMenu: Story<ChromeStoryArgs> = {
  name: "Person menu",
  args: { people: 5 },
  play: personMenuRuns,
};

/**
 * Bring everyone to me (#151, #184): the person's own avatar sends a summons, and Ayo's summons brings
 * the view to Ayo's while one made before Ayo was seen moves nothing.
 */
export const BringEveryoneToMe: Story<ChromeStoryArgs> = {
  name: "Bring everyone to me",
  args: { people: 2 },
  play: bringsEveryone,
};

/**
 * The slash opens the cursor chat input at the cursor, Escape closes it, and Enter shows the
 * message as text in a bubble in the person's color (#985, ADR-0238).
 */
export const CursorChat: Story<ChromeStoryArgs> = {
  name: "Cursor chat",
  args: { people: 2 },
  play: typesACursorChat,
};

/**
 * Dot vote (#1010): the bar while a vote is open, who may end it, and the badges. Run in both
 * themes.
 */
export const DotVote: Story<ChromeStoryArgs> = {
  name: "Dot vote",
  args: { people: 2 },
  play: showsADotVote,
};

/**
 * Floating emoji (#984): Shift+E opens the picker, a button floats an emoji that rises and fades, a
 * quicker one is refused, a number key floats without the picker, and another person's emoji rises
 * in their color. Run in both themes.
 */
export const FloatingEmoji: Story<ChromeStoryArgs> = {
  name: "Floating emoji",
  args: { people: 2 },
  play: floatsEmoji,
};

/**
 * The zoom keys stepping through the ladder to 400% and back (#157).
 */
export const ZoomLadder: Story<ChromeStoryArgs> = {
  name: "Zoom ladder",
  play: zoomLadderKeys,
};

/**
 * The keyboard's order (#186): Skip to the board first, the board's stop between the rail and the
 * canvas controls with no card's control a stop of its own (#1244), F6 round the regions, and B
 * back from the rail.
 */
export const KeyboardOrder: Story<ChromeStoryArgs> = {
  name: "Keyboard order",
  play: regionsByKeyboard,
};

/**
 * The skip links (#1731): the first block selected with the keyboard on the board, and the
 * shortcuts sheet.
 */
export const SkipLinks: Story<ChromeStoryArgs> = {
  name: "Skip links",
  play: skipLinksGoWhereTheySay,
};

/**
 * A skip link once the keyboard is on it: a card at the window's start, whole in the window.
 */
export const SkipLinkFocused: Story<ChromeStoryArgs> = {
  name: "Skip link, focused",
  play: skipLinkShowsOnFocus,
};

/**
 * Each region the keyboard comes into is named once in the live region (#1731).
 */
export const RegionsAreAnnounced: Story<ChromeStoryArgs> = {
  name: "Regions are announced",
  play: regionsAreAnnounced,
};

/**
 * Moving between blocks (#190): Tab, Ctrl+Shift+Down into the frame, Tab and Ctrl+Left among its
 * children, Shift+Enter back out, all with the keyboard on the board.
 */
export const BlockSteps: Story<ChromeStoryArgs> = {
  name: "Block steps",
  play: stepsByKeyboard,
};

/**
 * The board for screen readers (#229): the mirror and the live region drawn in sight, with Tab
 * and Ctrl+Shift+Down said aloud.
 */
export const ScreenReader: Story<ChromeStoryArgs> = {
  name: "Screen reader",
  play: readerAnnounces,
};

/**
 * Windows high contrast (#230): the board drawn in system colors, the selection in Highlight,
 * the chrome edged in CanvasText. Pictures taken with forced colors emulated show the chrome's
 * system colors too.
 */
export const HighContrast: Story<ChromeStoryArgs> = {
  name: "High contrast",
  tags: ["forced-colors"],
  args: { contrast: "forced" },
  play: forcedColorsSelection,
};

/**
 * More contrast (#230): the selection's outlines 2 pixels wide and the grid stronger.
 */
export const MoreContrast: Story<ChromeStoryArgs> = {
  name: "More contrast",
  args: { contrast: "more" },
  play: moreContrastSelection,
};

/**
 * The More contrast setting on (#2964, the main menu's Accessibility switch): borders, secondary
 * text and focus rings step up to their tokens, and the selection line is 2 pixels wide.
 */
export const MoreContrastSetting: Story<ChromeStoryArgs> = {
  name: "More contrast setting",
  args: { moreContrast: true },
  play: moreContrastSetting,
};

/**
 * Every button of the chrome shows a tooltip through the one controller and sets no native title
 * (#1883).
 */
export const EveryChromeButtonHasATooltip: Story<ChromeStoryArgs> = {
  name: "Every chrome button has a tooltip",
  play: everyChromeButtonHasATooltip,
};

/**
 * With the minimap closed, nothing but the visible cards takes a press (#1789).
 */
export const PressesReachTheBoardWithoutTheMap: Story<ChromeStoryArgs> = {
  name: "Presses reach the board, no minimap",
  play: pressesReachTheBoardWithoutTheMap,
};

/**
 * With people on the board, nothing but the visible cards takes a press (#1789).
 */
export const PressesReachTheBoardAmongPeople: Story<ChromeStoryArgs> = {
  name: "Presses reach the board, people present",
  args: { people: 3 },
  play: pressesReachTheBoard,
};

/**
 * The minimap leaves toward the zoom card on its exit and opens on its enter (design 4.3.4, #1709).
 */
export const MinimapOpensAndCloses: Story<ChromeStoryArgs> = {
  name: "Minimap opens and closes with motion",
  play: minimapOpensAndCloses,
};

/**
 * With less motion asked for, the minimap goes at once and fades in (#1709).
 */
export const MinimapFadesUnderReducedMotion: Story<ChromeStoryArgs> = {
  name: "Minimap under reduced motion",
  play: minimapFadesUnderReducedMotion,
};

/**
 * The level from 9% to 400% never moves the buttons beside it (#1709).
 */
export const LevelKeepsItsNeighbors: Story<ChromeStoryArgs> = {
  name: "The level keeps its neighbors",
  play: levelKeepsItsNeighbors,
};

/**
 * An avatar leaves on `duration-swap`, held until gone, and arrives on `duration-base` (#1710).
 */
export const AvatarsJoinAndLeave: Story<ChromeStoryArgs> = {
  name: "People join and leave with motion",
  args: { people: 3 },
  play: avatarsJoinAndLeave,
};

/**
 * With less motion asked for, avatars come and go at once (#1710).
 */
export const AvatarsAtOnce: Story<ChromeStoryArgs> = {
  name: "People under reduced motion",
  args: { people: 3 },
  play: avatarsComeAndGoAtOnce,
};

/**
 * A block's corner handle beside the minimap resizes it, as the board's (#2641).
 */
export const CornerBesideTheMinimap: Story<ChromeStoryArgs> = {
  name: "A corner beside the minimap resizes",
  play: cornerBesideTheMinimapResizes,
};

/**
 * Before the board has arrived the zoom card and the minimap are skeletons in their final size,
 * never a level that changes after the first frame (#3372).
 */
export const ZoomCardWaits: Story<ChromeStoryArgs> = {
  name: "Zoom card waits for the board",
  play: zoomCardWaits,
};

/**
 * The board arrives: the minimap swaps in over `duration-swap` and the level reads its true value,
 * the card keeping its size (#3372).
 */
export const ZoomCardArrives: Story<ChromeStoryArgs> = {
  name: "Zoom card when the board arrives",
  play: zoomCardArrives,
};

/**
 * The same arrival with less motion asked for: one frame (#3372).
 */
export const ZoomCardArrivesReducedMotion: Story<ChromeStoryArgs> = {
  name: "Zoom card when the board arrives, reduced motion",
  play: zoomCardArrivesReducedMotion,
};
