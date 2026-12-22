/**
 * @module
 * What the core needs from the shell host to paint a picture when no window shows the board
 * (#564, ADR-0273): a render window the person never sees. The host owns the shell windows
 * (apps/desktop/renderWindows.ts); the core asks it to open one hidden window running the same
 * page as every other, bound to a render session the core made for it, and to close it again.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core
 *   participant Host as Render windows
 *   participant Page as Hidden window
 *   Core->>Core: render session for (vault, board), read-only
 *   Core->>Host: render.open (render-1)
 *   Host-->>Core: opened, or a fixed reason
 *   Page->>Core: app.state, then board.open (the same page, the same calls)
 *   Core-->>Page: board.image.request
 *   Page->>Core: board.image.answer (the PNG)
 *   Core->>Host: render.close (render-1)
 * ```
 */
import { type InferReadonly, literal, object, oneOf, variant } from "@notorious/validation";

/**
 * Why a picture could not be painted by a render window, each a fixed reason.
 */
export const RENDER_REFUSALS = [
  "unavailable",
  "busy",
  "unknown_board",
  "vault_moved",
  "open_failed",
  "timed_out",
  "closed",
] as const;

/**
 * One reason the render window did not paint.
 */
export type RenderRefusal = (typeof RENDER_REFUSALS)[number];

/**
 * What an agent or a person is told for each reason, in words that name what to do.
 */
export const RENDER_REFUSAL_TEXT: Readonly<Record<RenderRefusal, string>> = Object.freeze({
  unavailable: "no window shows this board and this version of Notorious has no render window; " +
    "open the board in a window to paint a picture of it",
  busy: "pictures are waiting for the render window; ask again once one is answered",
  unknown_board: "the vault does not hold that board",
  vault_moved: "the vault is no longer in its folder; use Locate to find it",
  open_failed: "the render window could not be opened",
  timed_out: "the render window did not load the board in time",
  closed: "the render window closed before it painted the picture",
});

/**
 * What the host did when asked to open a render window.
 */
export const RENDER_OPEN_OUTCOME = variant("kind", [
  object({ kind: literal("opened") }),
  object({ kind: literal("refused"), reason: oneOf(["unavailable", "open_failed"] as const) }),
]);

/**
 * The host's answer to a request to open a render window.
 */
export type RenderOpenOutcome = InferReadonly<typeof RENDER_OPEN_OUTCOME>;

/**
 * How long the core waits for the host to open a render window.
 */
export const RENDER_OPEN_TIMEOUT_MS = 20_000;

/**
 * The render windows as the core sees them: whether any can open, one request to open and one to
 * close.
 */
export interface RenderPort {
  /**
   * Whether the host can open a hidden window. When it cannot, a picture of a board no window
   * shows is refused by name.
   */
  readonly available: boolean;
  /**
   * Opens the hidden window `window` on the app's page, its calls bound to the session of that
   * name. Never shows it and never gives it focus.
   */
  open(window: string, timeoutMs?: number): Promise<RenderOpenOutcome>;
  /**
   * Closes the hidden window `window` and ends its bridge. A window already gone is left as it is.
   */
  close(window: string): Promise<void>;
}

/**
 * The port of a core with no host to open render windows: never available.
 */
export const NO_RENDERS: RenderPort = {
  available: false,
  open: () => Promise.resolve({ kind: "refused", reason: "unavailable" }),
  close: () => Promise.resolve(),
};
