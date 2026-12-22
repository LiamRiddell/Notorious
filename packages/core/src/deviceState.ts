/**
 * @module
 * The device's own chrome state, kept across a restart (ADR-0289): the rail's layout and flyout
 * choices, the shortcuts run by key, how comments are seen, and the comments a person has begun
 * and not sent, and where each board's last chat is in the vault. The page tells the core with `app.device.keep` each time one changes and reads
 * them all with `app.device.read` before it draws. They are kept in app state in the app data
 * folder, never in a vault, never synced and never read by an agent.
 *
 * Every value is JSON text under a name from a closed list. A value is checked against its
 * name's shape and size before it is kept and again when it is read back, so a corrupt state
 * file, a foreign value or a hostile page leaves the value out and nothing else. The setting
 * names carry a version (`device.v1.`): a later shape ships under `v2` with a migration.
 *
 * A second window writes the same names. The rail's choices, Recent and the shortcuts used merge
 * with what is kept, so neither window's choices are lost; every other name is the last write.
 * Comments begun are kept for the 30 boards written last.
 *
 * ```mermaid
 * flowchart LR
 *   KEEP["app.device.keep name, text"] --> CHECK["checked: size, JSON, shape"]
 *   CHECK --> MERGE["choices, Recent, used: merged with the kept value"]
 *   MERGE --> KV["app state: device.v1.*"]
 *   READ["app.device.read"] --> BACK["each value checked again; a bad one is left out"]
 *   KV --> BACK
 * ```
 */
import { logFailure } from "./failureLog.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import {
  BOARD_ID_PATTERN,
  CHAT_FORGET,
  CHAT_TURNS,
  type ChatTurnsOfBoard,
  COMMENT_ANCHOR,
  DEVICE_BOARD_KEYS,
  DEVICE_KEYS,
  type DeviceStateRead,
  HOME_CHOICES,
  MAX_CHAT_TURN_BOARDS,
  MAX_CHAT_TURNS,
  MAX_DEVICE_TEXT,
  THREAD_ID_PATTERN,
} from "@notorious/protocol";
import { RUN_ID_PATTERN } from "@notorious/protocol/runProgress";
import {
  boolean,
  checkJson,
  dictionary,
  list,
  number,
  object,
  optional,
  type Schema,
  text,
  unknownValue,
} from "@notorious/validation";
import type { AppState } from "@notorious/vault";

/**
 * The version of the kept shapes, part of every setting name.
 */
export const DEVICE_STATE_VERSION = 1;

/**
 * The most boards whose comments begun are kept.
 */
export const MAX_DRAFT_BOARDS = 30;

/**
 * The most slots the rail's choices and Recent are kept for, and the most shortcuts used.
 */
const MAX_SLOTS = 64;
const MAX_USED = 500;

/**
 * A slot's id.
 */
const SLOT_ID = /^[a-z][a-z0-9_-]{0,63}$/;

/**
 * How one name is kept: its largest value in characters, its shape, and how a new value joins
 * the one kept (the last write replaces, or the two are merged).
 */
interface Shape {
  readonly max: number;
  readonly schema: Schema<unknown> | null;
  readonly merge: "replace" | "choices" | "recent" | "used";
}

const SHAPES: Readonly<Record<string, Shape>> = Object.freeze({
  "rail.layout": {
    max: 4_000,
    schema: object({
      version: number({ min: 1, max: 1_000_000, whole: true }),
      pinned: list(text({ max: 64 }), { max: 200 }),
    }),
    merge: "replace",
  },
  // The text of a layout the page could not read, set aside for diagnosis.
  "rail.rejected": { max: 4_000, schema: null, merge: "replace" },
  "rail.choices": {
    max: 8_000,
    schema: dictionary(text({ max: 64 }), { max: MAX_SLOTS, names: SLOT_ID }),
    merge: "choices",
  },
  "rail.recent": {
    max: 60_000,
    schema: dictionary(list(text({ max: 64 }), { max: 12 }), { max: MAX_SLOTS, names: SLOT_ID }),
    merge: "recent",
  },
  "shortcuts.used": {
    max: MAX_DEVICE_TEXT,
    schema: list(text({ max: 200 }), { max: MAX_USED }),
    merge: "used",
  },
  "comments.view": {
    max: 256,
    schema: object({ shown: optional(boolean()), resolved: optional(boolean()) }),
    merge: "replace",
  },
  // How Home shows each vault's boards, by vault id (ADR-0446), set by app.home.view and sort.
  "home.choices": { max: 8_000, schema: HOME_CHOICES, merge: "replace" },
  // Whether the board timer plays its chime on this device (#1908), set in the timer's setup.
  "timer.chime": { max: 64, schema: object({ on: boolean() }), merge: "replace" },
  // Whether the scroll wheel's one-time banner has been answered or dismissed (#2664).
  "wheel.asked": { max: 64, schema: object({ asked: boolean() }), merge: "replace" },
  // Whether the navigation panel at the left is open on this device (ADR-0462).
  "navigation.panel": { max: 64, schema: object({ open: boolean() }), merge: "replace" },
  // Where each board's last conversation is in the vault (ADR-0670): ids only. The core writes it as
  // a turn runs (`linkChatTurn`), which keeps the boards' order itself, so a write replaces the whole.
  "chat.turns": { max: MAX_DEVICE_TEXT, schema: CHAT_TURNS, merge: "replace" },
  "comments.drafts": {
    max: MAX_DEVICE_TEXT,
    schema: object({
      threads: list(
        object({ id: text({ max: 64 }), anchor: COMMENT_ANCHOR, text: text({ max: 10_000 }) }),
        { max: 200 },
      ),
      replies: dictionary(text({ max: 10_000 }), { max: 200 }),
    }),
    merge: "replace",
  },
});

/**
 * The names the core keeps device state under, each with its shape: the protocol's lists of names
 * (`DEVICE_KEYS`, `DEVICE_BOARD_KEYS`) hold exactly these, which a test compares, since a name the
 * protocol does not list is refused when the page writes it (#2664).
 */
export const DEVICE_SHAPE_NAMES: readonly string[] = Object.freeze(Object.keys(SHAPES));

/**
 * The name's setting in app state (a setting key: dotted words of letters and digits).
 */
export function deviceSetting(name: string, board: string | null = null): string {
  const words = name.split(".").map((word, at) =>
    at === 0 ? word : word.charAt(0).toUpperCase() + word.slice(1)
  );
  const own = `device.v${DEVICE_STATE_VERSION}.${words.join("")}`;
  return board === null ? own : `${own}.b${board.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
}

/**
 * The setting that lists the boards whose comments begun are kept, newest first.
 */
export const DRAFT_BOARDS_SETTING = `device.v${DEVICE_STATE_VERSION}.draftBoards`;

/**
 * Whether `name` is kept for one board.
 */
export function isBoardName(name: string): boolean {
  return DEVICE_BOARD_KEYS.some((own) => own === name);
}

/**
 * The value checked: parsed JSON of the right shape and size, or null. A name this build does not
 * keep, text past the name's size, text that is not JSON and a shape that does not fit are all
 * null.
 */
export function checkedDeviceValue(name: string, value: unknown): string | null {
  if (!Object.hasOwn(SHAPES, name) || typeof value !== "string") return null;
  const shape = SHAPES[name];
  if (shape === undefined || value.length > shape.max) return null;
  // The app state file holds a value of 64 KiB at most, counted in bytes, not characters.
  if (new TextEncoder().encode(value).length > MAX_DEVICE_TEXT) return null;
  if (shape.schema === null) return value;
  return checkJson(shape.schema, value).ok ? value : null;
}

/**
 * A parsed JSON object or list, or null for text that is neither.
 */
function parsedOf(value: string | null): unknown {
  if (value === null) return null;
  const read = checkJson(unknownValue(), value);
  return read.ok ? read.value : null;
}

/**
 * Whether `value` is a plain object, not a list.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * `incoming` joined to `kept` the way `name` merges: a slot in `incoming` replaces the same slot
 * of `kept` and the other slots stay, the most slots cut to the bound; the shortcuts used are
 * the union, kept ones first. Names that replace give `incoming`.
 */
export function mergedDeviceValue(name: string, kept: string | null, incoming: string): string {
  const how = SHAPES[name]?.merge ?? "replace";
  const before = parsedOf(kept);
  const now = parsedOf(incoming);
  if (how === "used" && Array.isArray(before) && Array.isArray(now)) {
    return JSON.stringify([...new Set([...before, ...now])].slice(0, MAX_USED));
  }
  if ((how === "choices" || how === "recent") && isRecord(before) && isRecord(now)) {
    const joined = new Map<string, unknown>(Object.entries(before));
    for (const [slot, value] of Object.entries(now)) joined.set(slot, value);
    // The newest slots are the last set, so the oldest go first past the bound.
    return JSON.stringify(Object.fromEntries([...joined].slice(-MAX_SLOTS)));
  }
  return incoming;
}

/**
 * Whether drafts hold nothing (no thread and no reply), so their setting can go.
 */
function emptyDrafts(value: string): boolean {
  const parsed = parsedOf(value);
  if (!isRecord(parsed)) return false;
  const threads = parsed["threads"];
  const replies = parsed["replies"];
  return Array.isArray(threads) && threads.length === 0 && isRecord(replies) &&
    Object.keys(replies).length === 0;
}

/**
 * What the app state holds as the boards' last conversations: the entries that read, in the order
 * kept; none for a value that is missing, is not JSON or is not in its shape.
 */
function chatTurnsOf(kept: unknown): Readonly<Record<string, ChatTurnsOfBoard>> {
  if (typeof kept !== "string" || checkedDeviceValue("chat.turns", kept) === null) return {};
  const read = checkJson(CHAT_TURNS, kept);
  return read.ok ? read.value : {};
}

const SHARED = new WeakMap<AppState, DeviceState>();

/**
 * The one keeper for an app state, shared by every window's core so their writes are ordered
 * together and a second window merges with the first's.
 */
export function deviceStateOf(state: AppState): DeviceState {
  const own = SHARED.get(state) ?? new DeviceState(state);
  SHARED.set(state, own);
  return own;
}

/**
 * The device's chrome state in app state.
 */
export class DeviceState {
  readonly #state: AppState;
  #writes: Promise<unknown> = Promise.resolve();

  constructor(state: AppState) {
    this.#state = state;
  }

  /**
   * Every value kept that still reads, by name; with `board`, that board's drafts too. A value
   * that is missing, oversized, not JSON or of the wrong shape is left out.
   */
  async read(board: string | null): Promise<DeviceStateRead> {
    const values: Record<string, string> = {};
    for (const name of DEVICE_KEYS) {
      const kept = await this.#state.getSetting(deviceSetting(name))
        .catch((error) => loggedFallback(error, null, "core"));
      const checked = checkedDeviceValue(name, kept);
      if (checked !== null) values[name] = checked;
    }
    if (board !== null) {
      const kept = await this.#state.getSetting(deviceSetting("comments.drafts", board))
        .catch((error) => loggedFallback(error, null, "core"));
      const checked = checkedDeviceValue("comments.drafts", kept);
      if (checked !== null) values["comments.drafts"] = checked;
    }
    return { values };
  }

  /**
   * Keeps `value` under `name` (for `board`, if the name is a board's). Writes wait for the one
   * before, so two quick ones never read the same value to merge. Answers whether it was kept:
   * not when the name or value does not check, or the disk refuses.
   */
  keep(name: string, board: string | null, value: string): Promise<boolean> {
    // A page never writes the chats' memory itself; it can only say a chat was left behind.
    if (name === "chat.turns") return this.#forgetFromPage(board, value);
    if (checkedDeviceValue(name, value) === null) return Promise.resolve(false);
    if (isBoardName(name) !== (board !== null)) return Promise.resolve(false);
    const write = this.#writes.then(async () => {
      try {
        if (board !== null) return await this.#keepDrafts(board, value);
        const setting = deviceSetting(name);
        const kept = checkedDeviceValue(name, await this.#state.getSetting(setting));
        const joined = mergedDeviceValue(name, kept, value);
        // A merge is kept only when it still checks; otherwise the new value stands alone.
        await this.#state.setSetting(setting, checkedDeviceValue(name, joined) ?? value);
        return true;
      } catch (error) {
        // A full disk or a refusing state file loses this change and never the page's call; the
        // failure is logged.
        logFailure(error);
        return false;
      }
    });
    this.#writes = write;
    return write;
  }

  /**
   * Takes a page's word that a chat was left behind: `{ "forget": chat }` and nothing else, for no
   * board. Answers whether the word was taken.
   */
  #forgetFromPage(board: string | null, value: string): Promise<boolean> {
    const read = board === null && value.length <= 200 ? checkJson(CHAT_FORGET, value) : null;
    return read?.ok === true ? this.forgetChat(read.value.forget) : Promise.resolve(false);
  }

  /**
   * Forgets the conversation of chat `chat` on every board that remembers it, so a board opened
   * after New chat shows an empty chat. A turn of that chat that ends later changes nothing (its
   * board has no entry), and the threads in the vault stay as they are. Answers whether it was kept.
   */
  forgetChat(chat: string): Promise<boolean> {
    if (!RUN_ID_PATTERN.test(chat)) return Promise.resolve(false);
    const write = this.#writes.then(async () => {
      try {
        const setting = deviceSetting("chat.turns");
        const kept = chatTurnsOf(await this.#state.getSetting(setting));
        const left = Object.entries(kept).filter(([, each]) => each.chat !== chat);
        if (left.length !== Object.keys(kept).length) {
          await this.#state.setSetting(setting, JSON.stringify(Object.fromEntries(left)));
        }
        return true;
      } catch (error) {
        // A full disk loses the forgetting, never the page's call; the failure is logged.
        logFailure(error);
        return false;
      }
    });
    this.#writes = write;
    return write;
  }

  /**
   * Remembers that the turn whose vault thread is `thread` began in chat `chat` on `board`: the
   * thread joins the board's last conversation (the newest `MAX_CHAT_TURNS`) and is the one turn
   * that has not ended. A different chat on the board starts the board's last conversation again.
   * Answers whether it was kept: not for an id that does not read, or a disk that refuses.
   */
  linkChatTurn(board: string, chat: string, thread: string): Promise<boolean> {
    return this.#changeChat(board, chat, thread, (kept) => {
      const before = kept?.chat === chat ? kept.threads : [];
      const threads = [...before.filter((each) => each !== thread), thread];
      return { chat, threads: threads.slice(-MAX_CHAT_TURNS), open: thread };
    });
  }

  /**
   * Remembers that the turn of `thread` ended, so the chat reads its reply back and not an
   * interrupted line. Nothing changes when the board's last conversation is another chat or
   * another turn is the one open.
   */
  endChatTurn(board: string, chat: string, thread: string): Promise<boolean> {
    return this.#changeChat(
      board,
      chat,
      thread,
      (kept) => kept?.chat === chat && kept.open === thread ? { ...kept, open: null } : kept,
    );
  }

  /**
   * Changes one board's last conversation with `change`, which is given what is kept for it and
   * answers what it now is (or the same, for no change). The board becomes the newest, and the
   * oldest board goes past `MAX_CHAT_TURN_BOARDS`. Writes wait for the one before.
   */
  #changeChat(
    board: string,
    chat: string,
    thread: string,
    change: (kept: ChatTurnsOfBoard | undefined) => ChatTurnsOfBoard | undefined,
  ): Promise<boolean> {
    const reads = BOARD_ID_PATTERN.test(board) && RUN_ID_PATTERN.test(chat) &&
      THREAD_ID_PATTERN.test(thread);
    if (!reads) return Promise.resolve(false);
    const write = this.#writes.then(async () => {
      try {
        const setting = deviceSetting("chat.turns");
        const kept = chatTurnsOf(await this.#state.getSetting(setting));
        const next = change(Object.hasOwn(kept, board) ? kept[board] : undefined);
        if (next === undefined || next === kept[board]) return false;
        const boards = Object.entries(kept).filter(([each]) => each !== board);
        const joined = JSON.stringify(
          Object.fromEntries([...boards, [board, next]].slice(-MAX_CHAT_TURN_BOARDS)),
        );
        if (checkedDeviceValue("chat.turns", joined) === null) return false;
        await this.#state.setSetting(setting, joined);
        return true;
      } catch (error) {
        // A full disk or a refusing state file loses the link, never the run: the conversation
        // is in the vault still, and the chat starts empty after a reload.
        logFailure(error);
        return false;
      }
    });
    this.#writes = write;
    return write;
  }

  /**
   * Keeps one board's drafts, newest board first among at most MAX_DRAFT_BOARDS; the drafts of a
   * board past the bound are dropped, and drafts holding nothing are not kept at all.
   */
  async #keepDrafts(board: string, value: string): Promise<boolean> {
    const setting = deviceSetting("comments.drafts", board);
    const kept = await this.#state.getSetting(DRAFT_BOARDS_SETTING)
      .catch((error) => loggedFallback(error, null, "core"));
    const listed = parsedOf(typeof kept === "string" ? kept : null);
    const boards = Array.isArray(listed)
      ? listed.filter((one): one is string => typeof one === "string" && one !== board)
      : [];
    if (emptyDrafts(value)) {
      await this.#state.setSetting(setting, null);
      await this.#state.setSetting(DRAFT_BOARDS_SETTING, JSON.stringify(boards));
      return true;
    }
    const next = [board, ...boards];
    await this.#state.setSetting(setting, value);
    await this.#state.setSetting(
      DRAFT_BOARDS_SETTING,
      JSON.stringify(next.slice(0, MAX_DRAFT_BOARDS)),
    );
    for (const dropped of next.slice(MAX_DRAFT_BOARDS)) {
      await this.#state.setSetting(deviceSetting("comments.drafts", dropped), null);
    }
    return true;
  }
}
