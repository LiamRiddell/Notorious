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
  object,
  oneOf,
  text,
} from "@notorious/validation";

/**
 * The names of the state that belongs to the device as a whole: the rail's layout, the text an
 * unreadable layout was set aside as, the rail's flyout choices and Recent, the shortcuts run by
 * key, how comments are seen, how Home shows each vault's boards (ADR-0446), and whether the
 * board timer chimes (#1908), whether the navigation panel is open (ADR-0462), and whether the scroll wheel's one-time banner was
 * answered (#2664).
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
] as const;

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
