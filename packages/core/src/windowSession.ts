/**
 * @module
 * The core's session for one window (#246, ADR-0271). A window is a looking glass onto the core
 * (core.md), and each window looks at its own vault: the session holds what is the window's alone,
 * which is the vault it shows. Everything else the page sees of a window is derived from that
 * vault: its boards, its undo history (the person's view of a board belongs to the board, and a
 * board belongs to one vault), the board shown and the camera (kept per vault and per board in
 * app state). The first window is `main`; a vault is shown by one window at a time, because each
 * change folder has one writer, and the core refuses a second window on the same vault by name.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Open: openWindow (the vault is shown by no other window)
 *   Open --> Open: requests answered to this window, events to its own subscriptions
 *   Open --> Closing: closeWindow (the window's saves settle)
 *   Closing --> [*]: the session is gone; later requests are refused
 * ```
 */
import { InvalidOperationError } from "@notorious/validation/errors";

/**
 * The first window's name.
 */
export const MAIN_WINDOW = "main";

/**
 * The most windows the core holds sessions for, as many as the host opens.
 */
export const MAX_SESSIONS = 16;

/**
 * The render windows a core may hold beside the visible ones (#564, ADR-0273): a render window is
 * opened by the core for one picture, never by the person, so it does not count toward
 * MAX_SESSIONS.
 */
export const MAX_RENDER_SESSIONS = 1;

/**
 * What a render window is called: only the core names one, and only the core may give one a
 * session (a name of this shape sent to `window.attach` is refused).
 */
const RENDER_NAME = /^render-[0-9]{1,9}$/;

/**
 * Whether `name` is shaped like a render window's name.
 */
export function isRenderName(name: unknown): name is string {
  return typeof name === "string" && RENDER_NAME.test(name);
}

/**
 * What a window's name may be: the host's own, short and plain, so a name from the page or a file
 * is never taken for one.
 */
const WINDOW_NAME = /^[a-z][a-z0-9-]{0,39}$/;

/**
 * Whether `name` is shaped like a window's name.
 */
export function isWindowName(name: unknown): name is string {
  return typeof name === "string" && WINDOW_NAME.test(name);
}

/**
 * Why the core did not give a window a session, each a fixed reason.
 */
export const SESSION_REFUSALS = [
  "bad_window",
  "window_exists",
  "too_many_windows",
  "vault_elsewhere",
  "unknown_vault",
  "vault_moved",
  "open_failed",
] as const;

/**
 * One reason a window was not given a session.
 */
export type SessionRefusalReason = (typeof SESSION_REFUSALS)[number];

/**
 * What each refusal says.
 */
export const SESSION_REFUSAL_TEXT: Readonly<Record<SessionRefusalReason, string>> = Object.freeze({
  bad_window: "That is not a window the core can serve",
  window_exists: "That window already has a session",
  too_many_windows: "Sixteen windows are open; close one to open another",
  vault_elsewhere: "That vault is already open in another window",
  unknown_vault: "Notorious opens a vault in a window only from the list of vaults it knows",
  vault_moved: "That vault is no longer in its folder; use Locate to find it",
  open_failed: "That vault could not be opened in a window",
});

/**
 * A session the core refused, or a request to a window that is not open.
 */
export class SessionRefusal extends InvalidOperationError {
  readonly reason: SessionRefusalReason | "window_gone";

  constructor(reason: SessionRefusalReason | "window_gone") {
    super({
      code: reason === "window_gone" ? "window.gone" : "core.refused",
      message: reason === "window_gone" ? WINDOW_GONE : SESSION_REFUSAL_TEXT[reason],
      context: { reason },
    });
    this.name = "SessionRefusal";
    this.reason = reason;
  }
}

/**
 * What a request to a window that was never opened, or has closed, is told.
 */
export const WINDOW_GONE = "That window is not open";

/**
 * One window's session.
 */
export class WindowSession {
  readonly id: string;
  /**
   * The id of the vault the window shows, or null with none open (only the first window can show
   * none).
   */
  shown: string | null = null;
  /**
   * The board a render window paints (#564, ADR-0273), or null for a window a person uses. A
   * render window is read-only: it shows its vault without holding it from a visible window, and
   * the page bridge answers it a short list of reads.
   */
  render: string | null = null;
  /**
   * Set once the window has closed: the session is out of the core's list, and a request that
   * still holds it is refused.
   */
  ended = false;

  constructor(id: string) {
    this.id = id;
  }
}
