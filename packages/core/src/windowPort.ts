/**
 * @module
 * What the core needs from the shell host to show a vault in a window of its own (#246,
 * ADR-0269), and the port that has none. The host owns the windows and which window holds which
 * vault (apps/desktop/windowHost.ts); the core asks it to open a vault the person already knows
 * in a new window, or to bring forward the window that holds it, and is told which vaults other
 * windows hold so the launcher can say so.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Core
 *   participant Host as Window host
 *   Page->>Core: app.vault.open_in_window (a vault from the recent list)
 *   Core->>Host: window.open_vault (id, folder)
 *   Host-->>Core: opened, focused, or a refusal
 *   Host->>Core: windows.changed (can open, vaults held elsewhere)
 *   Core-->>Page: app.changed, with the new state
 * ```
 */
import { type InferReadonly, literal, object, oneOf, variant } from "@notorious/validation";

/**
 * Why the host did not open a vault in a window, each a fixed reason the page can say in words.
 */
export const WINDOW_REFUSALS = [
  "sessions_unavailable",
  "unknown_vault",
  "too_many_windows",
  "vault_closing",
  "vault_moved",
  "window_closed",
  "open_failed",
  "bad_request",
] as const;

/**
 * One reason a vault was not opened in a window.
 */
export type WindowRefusal = (typeof WINDOW_REFUSALS)[number];

/**
 * What the host did: opened a new window on the vault, brought forward the window that holds it,
 * or refused for a fixed reason.
 */
export const WINDOW_OUTCOME = variant("kind", [
  object({ kind: literal("opened") }),
  object({ kind: literal("focused") }),
  object({ kind: literal("refused"), reason: oneOf(WINDOW_REFUSALS) }),
]);

/**
 * The host's answer to a request to open a vault in a window.
 */
export type WindowOutcome = InferReadonly<typeof WINDOW_OUTCOME>;

/**
 * What the person is told for each refusal, in words that name what to do.
 */
export const WINDOW_REFUSAL_TEXT: Readonly<Record<WindowRefusal, string>> = Object.freeze({
  sessions_unavailable: "A second window is not available in this version of Notorious yet",
  unknown_vault: "Notorious opens a vault in a window only from the list of vaults it knows",
  too_many_windows: "Sixteen windows are open; close one to open another",
  vault_closing: "That vault's window is still closing and saving; try again in a moment",
  vault_moved: "That vault is no longer in its folder; use Locate to find it",
  window_closed: "The window was closed before the vault finished opening",
  open_failed: "That vault could not be opened in a window",
  bad_request: "That is not a vault Notorious can open in a window",
});

/**
 * How long the core waits for the host to open a window or bring one forward.
 */
export const WINDOW_ASK_TIMEOUT_MS = 30_000;

/**
 * The windows as the core sees them: whether a vault can open in a window of its own, and one
 * request to open a vault in one.
 */
export interface WindowPort {
  /**
   * Whether the host can show a second vault in a window of its own. When it cannot, the page
   * offers no Open in new window.
   */
  readonly available: boolean;
  /**
   * Opens the vault in a new window, or brings forward the window that already holds it.
   */
  openVault(vault: string, path: string, timeoutMs?: number): Promise<WindowOutcome>;
}

/**
 * The port of a core with no host to open windows for it: never available, and every request
 * refused by name.
 */
export const NO_WINDOWS: WindowPort = {
  available: false,
  openVault: () => Promise.resolve({ kind: "refused", reason: "sessions_unavailable" }),
};

/**
 * Which vaults other windows hold, and whether this host can open one more window, as the host
 * last told the core.
 */
export interface WindowsState {
  readonly canOpen: boolean;
  /**
   * The ids of the vaults a window other than the one on screen holds, at most sixteen.
   */
  readonly elsewhere: readonly string[];
}

/**
 * The state of a core that has heard nothing from a host: no second window, nothing elsewhere.
 */
export const NO_WINDOWS_STATE: WindowsState = Object.freeze({ canOpen: false, elsewhere: [] });
