/**
 * @module
 * How Home shows a vault's boards, as the person chose (#1732, ADR-0446): as a grid of cards or a
 * list of rows, in which order, and whether only the starred ones. The choice is the person's own,
 * kept on this device for each vault (`home.choices` in the device state), never in a vault and
 * never synced, and set by `app.home.view` and `app.home.sort`.
 */
import {
  boolean,
  dictionary,
  type InferReadonly,
  nullable,
  number,
  object,
  oneOf,
  optional,
  text,
  union,
} from "@notorious/validation";
import { BOARD_ID_PATTERN } from "./collaboration.ts";

/**
 * The ways Home lays out the boards.
 */
export const HOME_VIEWS = ["grid", "list"] as const;

/**
 * One way Home lays out the boards.
 */
export type HomeView = typeof HOME_VIEWS[number];

/**
 * The orders Home sorts the boards in: last opened, last changed, by name, by the date made.
 */
export const HOME_SORTS = ["opened", "changed", "name", "made"] as const;

/**
 * One order Home sorts the boards in.
 */
export type HomeSort = typeof HOME_SORTS[number];

/**
 * The most vaults whose choices one device keeps.
 */
export const MAX_HOME_VAULTS = 64;

/**
 * One vault's choice; a part left out is the default (the grid, last opened, every board).
 */
export const HOME_CHOICE = object({
  view: optional(oneOf(HOME_VIEWS, "Grid of cards or list of rows")),
  sort: optional(oneOf(HOME_SORTS, "The order the boards are in")),
  starredOnly: optional(boolean("Whether only the starred boards show")),
});

/**
 * One vault's choice, typed from `HOME_CHOICE`.
 */
export type HomeChoice = InferReadonly<typeof HOME_CHOICE>;

/**
 * Every vault's choice on this device, by vault id.
 */
export const HOME_CHOICES = dictionary(HOME_CHOICE, {
  max: MAX_HOME_VAULTS,
  names: BOARD_ID_PATTERN,
});

/**
 * Every vault's choice, typed from `HOME_CHOICES`.
 */
export type HomeChoices = InferReadonly<typeof HOME_CHOICES>;

/**
 * What `app.board.details` answers: one board of the open vault as the board details dialog shows
 * it. A time is an ISO 8601 text, or null when it is not known.
 */
export const BOARD_DETAILS = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  name: text({ max: 200 }),
  project: nullable(text({ max: 200 })),
  madeAt: nullable(text({ max: 40 })),
  editedAt: nullable(text({ max: 40 })),
  blocks: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  notes: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  folder: text({ max: 40 }),
});

/**
 * One board's details, typed from `BOARD_DETAILS`.
 */
export type BoardDetails = InferReadonly<typeof BOARD_DETAILS>;

/**
 * What `app.board.copy_link` answers (#3036): the board's own address, which the page puts on the
 * clipboard and a board link reads back to the same board.
 */
export const BOARD_LINK_ANSWER = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  link: text({ max: 64, pattern: /^notorious:\/\/boards\/[0-9A-HJKMNP-TV-Z]{26}$/ }),
});

/**
 * A board's copied address, typed from `BOARD_LINK_ANSWER`.
 */
export type BoardLinkAnswer = InferReadonly<typeof BOARD_LINK_ANSWER>;

/**
 * What `app.board.open_in_new_window` answers (#3035): the board of the open vault to show. A vault
 * shows in one window at a time (ADR-0271), so the board is shown in the window that holds the
 * vault, which is `here`.
 */
export const BOARD_WINDOW_ANSWER = object({
  board: text({ max: 26, pattern: BOARD_ID_PATTERN }),
  window: oneOf(["here"] as const),
});

/**
 * Where a board opens, typed from `BOARD_WINDOW_ANSWER`.
 */
export type BoardWindowAnswer = InferReadonly<typeof BOARD_WINDOW_ANSWER>;

/**
 * What `app.home.view` and `app.home.sort` answer: the vault's choice whole, each part left out of
 * what is kept answered as its default.
 */
export const HOME_CHOSEN = object({
  view: oneOf(HOME_VIEWS),
  sort: oneOf(HOME_SORTS),
  starredOnly: boolean(),
});

/**
 * The vault's choice whole, typed from `HOME_CHOSEN`.
 */
export type HomeChosen = InferReadonly<typeof HOME_CHOSEN>;

/**
 * The choice of a vault nothing was chosen for: the grid, last opened, every board.
 */
export const HOME_DEFAULTS: HomeChosen = Object.freeze({
  view: "grid",
  sort: "opened",
  starredOnly: false,
});

/**
 * What Home's commands answer: a board's details, its copied address, where it opens, or the
 * vault's Home choice.
 */
export const HOME_ANSWER = union([
  BOARD_DETAILS,
  BOARD_LINK_ANSWER,
  BOARD_WINDOW_ANSWER,
  HOME_CHOSEN,
]);
