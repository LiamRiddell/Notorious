/**
 * @module
 *
 * What a story gives the board harness, and the constants the harness runs under.
 */
import { type ReactNode } from "react";
import { type Camera, type Contrast, type SceneOptions } from "@notorious/canvas";
import { type ReadOnlyReason } from "../../../packages/app/src/boardAccess.ts";
import type { PresenceEntry } from "../../../packages/app/src/types.ts";
import { type RecipeFixture } from "../recipeFixtures.ts";
import type { PageCall } from "../../../packages/app/src/toolSlots.ts";
import { HARNESS_PERSON } from "../fakeReactions.ts";
import type { CommentThread, Reactor } from "@notorious/protocol";
import type { HarnessBoard } from "../fixtures/baseBoards.ts";

/**
 * What a story gives the harness.
 */
export interface BoardHarnessProps {
  /**
   * Drawn over the board's end edge, as a side panel is (the Activity log at length, #1446).
   */
  readonly aside?: ReactNode;
  /**
   * Whether the selection toolbar shows only once the keyboard goes to it, as the device
   * preference sets it (#101); on every selection when left out.
   */
  readonly toolbarKeyboardOnly?: boolean;
  /**
   * Comment threads on the board (#208), drawn as pins over the blocks as drawn, so a drag
   * carries them; none drawn when left out.
   */
  readonly comments?: readonly CommentThread[];
  /**
   * The platform the keyboard shortcuts sheet writes its keys for; this computer's when absent.
   */
  readonly platform?: "windows" | "macos";
  /**
   * The keys a person rebound, by shortcut row id, as chord text; the sheet marks those rows
   * "Changed" (#1736). None when absent.
   */
  readonly rebound?: Readonly<Record<string, readonly string[]>>;
  /**
   * The board to draw.
   */
  readonly board: HarnessBoard;
  /**
   * The camera to open with; without one the board is fitted to the screen, as the app opens
   * a board.
   */
  readonly camera?: Camera;
  /**
   * The board's name, which labels its region for assistive technology.
   */
  readonly label: string;
  /**
   * The kinds' drawings and definitions the scene is made with; the registries' by default.
   */
  readonly options?: SceneOptions;
  /**
   * The tone the stickies are drawn in (the kit Sticky's five), amber when not given.
   */
  readonly tone?: string;
  /**
   * Whether the editors check spelling, as the "Check spelling" setting says (#212); on when
   * not given.
   */
  readonly spellCheck?: boolean;
  /**
   * Whether the app's tool rail is drawn over the board, driving the scene's tool.
   */
  readonly rail?: boolean;
  /**
   * Whether the context toolbar and the right-click menu are drawn, as the app draws them; off,
   * a right-click is only logged.
   */
  readonly contextUi?: boolean;
  /**
   * Whether the rest of the app's floating chrome is drawn as the board screen draws it: the
   * rail, who else is here and the zoom card with the minimap, the camera reaching the board
   * store and the board's command runner offered to the title bar's board menu.
   */
  readonly chrome?: boolean;
  /**
   * The block whose card is made to throw, for `Blocks/Failure` (#95); none when left out.
   */
  readonly failingBlock?: string;
  /**
   * Who else is on the board, put in the board store once the board is up.
   */
  readonly peers?: readonly PresenceEntry[];
  /**
   * What is drawn above the board, as the window's title bar is.
   */
  readonly titleBar?: ReactNode;
  /**
   * Whether others' changes reach the scene once a frame, merged, as the board controller hands
   * on the core's events (#270); off, each reaches it as it is made.
   */
  readonly batched?: boolean;
  /**
   * Why the board is read-only, or nothing for a writable board (#237): the scene refuses every
   * gesture that would change it, saying the reason, under the reason's banner.
   */
  readonly readOnly?: ReadOnlyReason;
  /**
   * Whether the one-time wheel banner is over the board, as in a new window (#4431).
   */
  readonly wheelBanner?: boolean;
  /**
   * Whether the board opens as the app's first load does (#160, ADR-0253): the blocks meeting
   * the camera's view at once and the rest a slice a frame, the open timed for the performance
   * probe (openingProbe.ts). Needs a camera.
   */
  readonly opening?: boolean;
  /**
   * The contrast the board is drawn for (#230): forced colors or more contrast as a story asks,
   * or the page's own when absent.
   */
  readonly contrast?: Contrast;
  /**
   * Whether the core's working notes out is stood in for by the real Solve Engine in a worker
   * (solveStandIn.ts, #1502): a note or sticky whose text changes is worked out and its answer
   * reaches the scene and the editor as `board.results` does. Off, a note's results are only the
   * ones the story gave, set once, and no worker is started.
   */
  readonly solve?: boolean;
  /**
   * Whether the palette also lists the vault's recipes (recipeFixtures.ts, #1777).
   */
  readonly recipes?: RecipeFixture;
}

/**
 * The commands the board's header chips (an agent's name chip) asked for, in order; a play reads and
 * clears it.
 */
export const HEADER_CALLS: PageCall[] = [];

/**
 * The vault name the read-only stories' words name.
 */
export const READ_ONLY_VAULT = "Trip";

/**
 * The session the harness's own person has, and the one another person's locks are held by.
 */
export const OWN_SESSION = "harness-session";

/**
 * The session another person's locks are held by in the harness.
 */
export const OTHER_SESSION = "someone-else";

/**
 * Who the harness's person is on a reaction (#232): the name presence gives them.
 */
export const HARNESS_REACTOR: Reactor = { kind: "person", name: HARNESS_PERSON };
