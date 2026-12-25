/**
 * @module
 *
 * The entries, summaries, health, approvals, notices and colors the core's app state is made of (ADR-0040).
 */
import type { InferReadonly } from "@notorious/validation";
import { BOARD_ID_PATTERN, MAX_NAME, WRITER_KINDS } from "./collaboration.ts";
import {
  boolean,
  constant,
  dictionary,
  list,
  nullable,
  number,
  object,
  oneOf,
  optional,
  text,
  union,
} from "./schema.ts";
import { MY_COLOR } from "./style.ts";

/**
 * An entry of a vault's tree (a project or a board), by its id in the tree.
 */
export const TREE_ENTRY_PATTERN = /^\d{1,10}@\d{1,20}$/;

/**
 * An agent's request to connect, by the id the core gave it.
 */
export const APPROVAL_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

/**
 * How far an agent the person lets in may reach.
 */
export const AGENT_REACHES = ["board", "project", "vault", "read"] as const;

/**
 * The longest reason an agent may give when it asks to reach further.
 */
export const MAX_ACCESS_REASON = 200;

/**
 * The longest name of a project, a board or a vault.
 */
export const MAX_ENTRY_NAME = 200;

/**
 * The name of the project that holds boards which had no project (ADR-0186): the top-level
 * boards a vault had before every board needed a parent, and a board the app makes when the
 * person names no project.
 */
export const UNFILED_PROJECT_NAME = "Unfiled";

/**
 * What a tree entry's icon name may be: a kit name or an `ms:` Material Symbols name, in
 * lowercase words joined by hyphens or underscores.
 */
export const ENTRY_ICON_PATTERN = /^(ms:)?[a-z0-9]+([-_][a-z0-9]+)*$/;

/**
 * The longest icon name.
 */
export const MAX_ENTRY_ICON = 64;

/**
 * What a tree entry's color may be: one lowercase word, a kit tone name.
 */
export const ENTRY_TONE_PATTERN = /^[a-z]{1,16}$/;

/**
 * The longest folder path the core sends (Windows' own limit on a long path).
 */
export const MAX_FOLDER_PATH = 32_767;

/**
 * The most entries one vault's tree is read with.
 */
export const MAX_TREE_ENTRIES = 100_000;

/**
 * The most boards one removal lists by document id: as many entries as a removal keeps.
 */
export const MAX_REMOVAL_DOCUMENTS = 300;

/**
 * The most tiles a board's card keeps: enough to show its shape, small enough to store.
 */
export const MAX_TILES = 40;

/**
 * The colors a board card's tile takes, by the kind of block it stands for.
 */
export const TILE_TONES = Object.freeze(
  { note: "neutral", sticky: "amber", frame: "blue" } as const,
);

/**
 * A board's or a vault's id.
 */
export const ID = text({ max: 26, pattern: BOARD_ID_PATTERN });

/**
 * A project or board entry's id, as the tree names it.
 */
export const ENTRY = text({ max: 32, pattern: TREE_ENTRY_PATTERN });

/**
 * An entry's name.
 */
export const NAME = text({ max: MAX_ENTRY_NAME });

/**
 * A folder path.
 */
export const FOLDER = text({ max: MAX_FOLDER_PATH });

/**
 * A count: a whole number, never negative.
 */
export const COUNT = number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true });

const PERCENT = number({ min: 0, max: 100 });

/**
 * A time as the core writes it: an ISO date and time.
 */
export const TIME = text({ max: 40 });

/**
 * A short line for the person, such as why saving failed.
 */
const LINE = text({ max: 2_000 });

/**
 * A project or a board in a vault's tree. A board names the document that holds it. An entry
 * may carry its own icon and color, and a star that sorts it first on Home; an older core
 * sends none of the three.
 */
export const TREE_ENTRY = object({
  id: ENTRY,
  kind: oneOf(["project", "board"]),
  name: NAME,
  parent: nullable(ENTRY),
  index: COUNT,
  documentId: nullable(ID),
  icon: optional(nullable(text({ max: MAX_ENTRY_ICON, pattern: ENTRY_ICON_PATTERN }))),
  tone: optional(nullable(text({ max: 16, pattern: ENTRY_TONE_PATTERN }))),
  starred: optional(boolean()),
});

/**
 * What a tile's own color may be: a sticky color's name (lowercase words joined by underscores,
 * such as `light_blue`) or a custom color as `#rrggbb`. The page draws the name in each theme's
 * paper, so the card reads in light and in dark, and a name it does not know as the tone.
 */
export const TILE_COLOR_PATTERN = /^(?:#[0-9a-f]{6}|[a-z]+(?:_[a-z]+)?)$/;

/**
 * The longest tile color: the longest sticky color's name, `light_yellow`.
 */
export const MAX_TILE_COLOR = 12;

/**
 * One block on a board card's miniature: where it sits in percent of the card, its tone by the
 * kind of block, and, for a sticky, its own color. An older core sends no color, and the tile then
 * takes its tone.
 */
export const SUMMARY_TILE = object({
  x: PERCENT,
  y: PERCENT,
  w: PERCENT,
  h: PERCENT,
  tone: oneOf(Object.values(TILE_TONES)),
  color: optional(text({ max: MAX_TILE_COLOR, pattern: TILE_COLOR_PATTERN })),
});

/**
 * What a board holds, as its card on Home shows it: how many blocks and notes, when it was last
 * edited (null when not seen to change), and its top-level blocks as tiles.
 */
export const BOARD_SUMMARY = object({
  blocks: COUNT,
  notes: COUNT,
  editedAt: nullable(TIME),
  tiles: list(SUMMARY_TILE, { max: MAX_TILES }),
});

/**
 * The summaries of a vault's boards, by board.
 */
export const SUMMARIES = dictionary(BOARD_SUMMARY, {
  max: MAX_TREE_ENTRIES,
  names: BOARD_ID_PATTERN,
});

/**
 * A deleted project or board that can come back: when it went, where it sat, and how many
 * boards come back with it.
 */
export const REMOVAL_LISTING = object({
  id: text({ max: 100 }),
  removedAt: TIME,
  kind: oneOf(["project", "board"]),
  name: NAME,
  parent: nullable(ENTRY),
  boards: COUNT,
  /**
   * The document ids of the boards it took, so a board link card pointing at one says the board
   * was deleted and offers Restore (ADR-0072); an older core sends none.
   */
  documents: optional(list(ID, { max: MAX_REMOVAL_DOCUMENTS })),
});

/**
 * What was deleted from a vault and can still come back, newest first.
 */
export const REMOVED = list(REMOVAL_LISTING, { max: 100 });

/**
 * How a vault is keeping: why saving fails (null while every save goes through), whether that
 * is a full disk, the files skipped as damaged, whether its folder can be reached, and whether the
 * last edits from before Notorious stopped wait: for a file another program holds, or for the person
 * typing in a note they change (#4342).
 */
export const VAULT_HEALTH = object({
  saveProblem: nullable(LINE),
  diskFull: boolean(),
  skipped: list(object({ path: text({ max: 1_000 }), problem: LINE }), { max: 1_000 }),
  reach: oneOf(["ok", "moved", "denied"]),
  newerBoards: optional(list(ID, { max: MAX_TREE_ENTRIES })),
  ...{ newerTree: optional(boolean()), newerVault: optional(boolean()) },
  newerThreadIndex: optional(boolean()),
  newerThreads: optional(list(ID, { max: MAX_TREE_ENTRIES })),
  journalUnread: optional(boolean()),
});

/**
 * The boards an agent is working on now, by board.
 */
export const WORKING = list(ID, { max: MAX_TREE_ENTRIES });

/**
 * An agent waiting for the person to let it in, or one whose request expired, as the core
 * sends it in an `agent.approvals` event. An agent already in that asks to reach further
 * carries `wider`: what it reaches now and the reason it gave.
 */
export const APPROVAL_REQUEST = object({
  id: text({ max: 64, pattern: APPROVAL_ID_PATTERN }),
  name: text({ max: MAX_NAME }),
  status: oneOf(["waiting", "expired"]),
  wider: optional(object({
    has: oneOf(AGENT_REACHES),
    reason: nullable(text({ max: MAX_ACCESS_REASON })),
  })),
});

/**
 * The agents waiting for the person, and those whose request expired.
 */
export const APPROVALS = list(APPROVAL_REQUEST, { max: 1_000 });

/**
 * A vault the app has opened before, and why it did not open the last time it was tried: its
 * folder is gone, it needs a newer Notorious, its vault file is damaged, or it is encrypted and
 * this device has no key that opens it (locked; null when it opened).
 */
export const RECENT_VAULT = object({
  id: ID,
  path: FOLDER,
  name: NAME,
  lastOpened: text({ max: 100 }),
  status: nullable(oneOf(["missing", "newer", "older", "damaged", "locked"])),
});

/**
 * Whether the host can show a vault in a window of its own, and which vaults other windows hold
 * (#246, ADR-0269). A vault another window holds shows as open in another window in the launcher;
 * without `canOpen` the page offers no Open in new window.
 */
export const WINDOWS_STATE = object({
  canOpen: boolean(),
  elsewhere: list(ID, { max: 16 }),
});

/**
 * A version's release notes, by section, and whether they have not been shown yet.
 */
export const WHATS_NEW = object({
  version: text({ max: 64 }),
  sections: list(
    object({ title: LINE, items: list(text({ max: 10_000 }), { max: 50 }) }),
    { max: 20 },
  ),
  unseen: boolean(),
});

/**
 * The most characters the license or the third-party notices may hold, as `app.notices.read`
 * answers them (#1201). The notices of every locked package are about 130,000.
 */
export const MAX_NOTICES_LENGTH = 4_000_000;

/**
 * What `app.notices.read` answers (#1201): the license Notorious is under and the third-party
 * notices the build carries, each null when the build does not carry it.
 */
export const OPEN_SOURCE_NOTICES = object({
  license: nullable(text({ max: MAX_NOTICES_LENGTH })),
  notices: nullable(text({ max: MAX_NOTICES_LENGTH })),
});

/**
 * The license and the notices, typed from `OPEN_SOURCE_NOTICES`.
 */
export type OpenSourceNoticesView = InferReadonly<typeof OPEN_SOURCE_NOTICES>;

/**
 * Where an update stands: none, ready, or failed. A ready update with a `page` is a newer
 * release to download from that page (#1203, ADR-0313); one without installs on a restart.
 */
export const UPDATE_STATUS = union([
  object({ state: constant("none") }),
  object({
    state: constant("ready"),
    version: text({ max: 64 }),
    // Absent from an older core, and while updates install on a restart. The core opens only
    // the page it built itself (`releasePage`), so the page never navigates to this.
    page: optional(text({ max: 200 })),
  }),
  object({ state: constant("failed"), version: text({ max: 64 }), reason: text({ max: 10_000 }) }),
]);

/**
 * The exchange rates Solve converts money with, as Settings shows them (ADR-0073): the day the
 * kept rates describe and when they were fetched (both null with none kept), and why the last
 * fetch failed (null when it did not).
 */
export const EXCHANGE_RATES_STATUS = object({
  day: nullable(text({ max: 10, pattern: /^\d{4}-\d{2}-\d{2}$/ })),
  checked: nullable(TIME),
  problem: nullable(text({ max: 500 })),
});

/**
 * The exchange rates' status, typed from `EXCHANGE_RATES_STATUS`.
 */
export type ExchangeRatesStatusView = InferReadonly<typeof EXCHANGE_RATES_STATUS>;

/**
 * The most custom colors a person keeps in My colors (#219).
 */
export const MAX_MY_COLORS = 50;

/**
 * A person's custom colors, newest first, each once: the style popovers show them after the
 * palette on every board of every vault (#219).
 */
export const MY_COLORS = list(MY_COLOR, { max: MAX_MY_COLORS });

/**
 * A project or a board in a vault's tree, typed from `TREE_ENTRY`.
 */
export type TreeEntryView = InferReadonly<typeof TREE_ENTRY>;

/**
 * What a board holds, typed from `BOARD_SUMMARY`.
 */
export type BoardSummaryView = InferReadonly<typeof BOARD_SUMMARY>;

/**
 * An agent's request to connect or to reach further, typed from `APPROVAL_REQUEST`.
 */
export type ApprovalRequest = InferReadonly<typeof APPROVAL_REQUEST>;

/**
 * Who made a change: a person or an agent, and the name the log shows.
 */
export const ACTIVITY_AUTHOR = object({ kind: oneOf(WRITER_KINDS), name: text({ max: MAX_NAME }) });
