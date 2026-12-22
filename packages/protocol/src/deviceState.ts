/**
 * @module
 * The device's own chrome state, which the page hands to the core to keep (ADR-0289): the rail's
 * layout and flyout choices, the shortcuts run by key, how comments are seen and the comments a
 * person has begun and not sent. The page cannot keep these itself: the desktop app serves it from
 * a port picked at each start, and a page's storage belongs to its origin, so storage the page
 * keeps is empty at every real start. The core keeps them in the app data folder, never in a
 * vault and never synced, and the page reads them all back before it draws.
 *
 * Each value is JSON text under one name from a closed list, so the core can refuse any other
 * name before it reads a byte, and the core checks each value against the shape that name has
 * (`packages/core/src/deviceState.ts`).
 *
 * ```mermaid
 * flowchart LR
 *   PAGE["The page, at start"] -->|"app.device.read"| CORE["Core: checked values from app state"]
 *   CHANGE["A person changes the rail"] -->|"app.device.keep key, text"| CORE
 *   CORE --> STATE["app data folder: device.v1.*"]
 * ```
 */
import {
  boolean,
  dictionary,
  type InferReadonly,
  list,
  nullable,
  object,
  oneOf,
  text,
} from "@notorious/validation";
import { BOARD_ID_PATTERN, THREAD_ID_PATTERN } from "./collaboration.ts";
import { RUN_ID_PATTERN } from "./runProgress.ts";

/**
 * The names of the state that belongs to the device as a whole: the rail's layout, the text an
 * unreadable layout was set aside as, the rail's flyout choices and Recent, the shortcuts run by
 * key, how comments are seen, how Home shows each vault's boards (ADR-0446), and whether the
 * board timer chimes (#1908), whether the navigation panel is open (ADR-0462), and whether the scroll wheel's one-time banner was
 * answered (#2664), and the last conversation of each board's chat (ADR-0670).
 */
export const DEVICE_KEYS = [
  "rail.layout",
  "rail.rejected",
  "rail.choices",
  "rail.recent",
  "shortcuts.used",
  "comments.view",
  "home.choices",
  "timer.chime",
  "navigation.panel",
  "wheel.asked",
  "chat.turns",
] as const;

/**
 * The most turns of one board's last conversation the device remembers, and so the most the chat
 * reads back from the vault after a reload: the newest turns, oldest first.
 */
export const MAX_CHAT_TURNS = 30;

/**
 * The most boards whose last conversation the device remembers; the board talked in longest ago
 * goes first.
 */
export const MAX_CHAT_TURN_BOARDS = 40;

/**
 * Where one board's last conversation is in the vault (ADR-0670): the chat the page named it under,
 * the vault threads of its turns, oldest first (each turn is one thread: the person's question and
 * the agent's end, which the core keeps as the turn runs), and the thread of the turn that has not
 * ended, or null. Ids only: no word of the conversation, no address and no key.
 */
export const CHAT_TURNS_OF_BOARD = object({
  chat: text({ max: 64, pattern: RUN_ID_PATTERN }),
  threads: list(text({ max: 64, pattern: THREAD_ID_PATTERN }), { max: MAX_CHAT_TURNS }),
  open: nullable(text({ max: 64, pattern: THREAD_ID_PATTERN })),
});

/**
 * The last conversation of each board the chat was used on, by board id.
 */
export const CHAT_TURNS = dictionary(CHAT_TURNS_OF_BOARD, {
  max: MAX_CHAT_TURN_BOARDS,
  names: BOARD_ID_PATTERN,
});

/**
 * One board's last conversation, typed from `CHAT_TURNS_OF_BOARD`.
 */
export type ChatTurnsOfBoard = InferReadonly<typeof CHAT_TURNS_OF_BOARD>;

/**
 * What a page writes under `chat.turns` (ADR-0670): never the memory itself, which only the core writes,
 * but the word that a chat was left behind (New chat): the core forgets that chat's conversation on
 * every board. A later turn of the same chat id, by a window that did not hear of it, is not undone.
 */
export const CHAT_FORGET = object({ forget: text({ max: 64, pattern: RUN_ID_PATTERN }) });

/**
 * The names of the state kept for one board of the open vault: the comments begun and not sent.
 */
export const DEVICE_BOARD_KEYS = ["comments.drafts"] as const;

/**
 * A name the device state is kept under, for a device or for one board.
 */
export const DEVICE_STATE_KEY = oneOf([...DEVICE_KEYS, ...DEVICE_BOARD_KEYS]);

/**
 * The longest value the core accepts or reads back, in characters and in UTF-8 bytes: the largest
 * of any name's own limit, and under the 64 KiB a value of the app state file may hold.
 */
export const MAX_DEVICE_TEXT = 60_000;

/**
 * The most values `app.device.read` answers: every name there is, with room for newer ones.
 */
export const MAX_DEVICE_VALUES = 16;

/**
 * What `app.device.read` answers: every value kept that still reads, by name, as JSON text. A name
 * with nothing kept, or nothing that reads, is left out.
 */
export const DEVICE_STATE_READ = object({
  values: dictionary(text({ max: MAX_DEVICE_TEXT }), {
    max: MAX_DEVICE_VALUES,
    names: /^[a-z][a-zA-Z.]{0,63}$/,
  }),
});

/**
 * What `app.device.keep` answers: whether the value was kept. A name or a value that does not
 * read, a board the open vault does not hold and a disk that cannot be written are not kept.
 */
export const DEVICE_STATE_KEPT = object({ kept: boolean() });

/**
 * What `app.device.read` answers, typed from `DEVICE_STATE_READ`.
 */
export type DeviceStateRead = InferReadonly<typeof DEVICE_STATE_READ>;
