/**
 * @module
 * The schemas the core host reads the core worker's answers and events with: the parts of the
 * app's state the tray reads, a close check, a tray event, an attach answer, a page request's
 * id, the crash read the host answers itself, and the fence the core reports. Kept out of
 * `coreHost.ts` so the host stays within its size.
 */
import {
  boolean,
  fieldsOf,
  list,
  nullable,
  number,
  optional,
  text,
  unknownValue,
} from "@notorious/validation";

/**
 * The parts of the app's state the tray reads (appLifetime.ts).
 */
export const LIFETIME_SNAPSHOT = fieldsOf({
  working: optional(list(text({ max: 64 }), { max: 10_000 })),
  approvals: optional(list(unknownValue(), { max: 10_000 })),
  preferences: optional(fieldsOf({ close: optional(text({ max: 64 })) })),
  // The vault on screen and the recent list, for the windows (apps/desktop/windowHost.ts).
  vault: optional(nullable(fieldsOf({ id: text({ max: 26 }) }))),
  // The vault the first window is opening, which a restarted core reopens (#1273).
  opening: optional(nullable(text({ max: 4_096 }))),
  recent: optional(
    list(fieldsOf({ id: text({ max: 26 }), path: text({ max: 4_096 }) }), { max: 1_000 }),
  ),
});

/**
 * What closing now would cost, as the core answers it.
 */
export const CLOSE_CHECK = fieldsOf({
  unsaved: boolean(),
  agents: list(text({ max: 80 }), { max: 100 }),
});

/**
 * An event the tray listens for: its type, and the agent requests it may carry, each left for
 * the tray to read in full (waitingRequests in appLifetime.ts).
 */
export const HOST_EVENT = fieldsOf({
  type: text({ max: 64 }),
  approvals: optional(list(unknownValue(), { max: 10_000 })),
  // The vault a `vault.shown` event names.
  id: optional(text({ max: 26 })),
});

/**
 * The core's word on giving a window its session.
 */
export const ATTACH_ANSWER = fieldsOf({ ok: boolean(), reason: optional(text({ max: 40 })) });

/**
 * A page request's id, read without reading the rest, for the reply to a failed core.
 */
export const PAGE_ID = fieldsOf({
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
});

/**
 * A page request that may be `app.crash.read`, the one the host answers itself once the core
 * has failed.
 */
export const CRASH_READ_REQUEST = fieldsOf({
  id: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
  method: text({ max: 64 }),
  params: fieldsOf({ command: text({ max: 64 }) }),
});

/**
 * What the core reports it holds.
 */
export const FENCE = fieldsOf({
  ffi: text({ max: 16 }),
  run: text({ max: 16 }),
  sys: text({ max: 16 }),
  netElsewhere: text({ max: 16 }),
  netLocal: text({ max: 16 }),
  envOther: text({ max: 16 }),
});
