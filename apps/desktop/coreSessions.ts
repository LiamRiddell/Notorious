/**
 * @module
 * The window host's `WindowSessions` over the running core (#246, ADR-0271): each window beyond
 * the first gets a session in the core worker that shows its own vault, and its two bound
 * functions reach that session alone. The host (windowHost.ts) decides which window may hold which
 * vault and opens the shell window; this file only carries the window's name to the core and back,
 * so the core answers a request to the window that sent it and sends an event only to the window
 * that subscribed.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Host as Window host
 *   participant Sessions as CoreWindowSessions
 *   participant Core as Core worker
 *   Host->>Sessions: attach(window-2, vault)
 *   Sessions->>Core: window.attach (window-2, vault, folder)
 *   Core-->>Sessions: ok, or one fixed reason
 *   Sessions-->>Host: an end whose calls carry window-2
 *   Host->>Sessions: detach(window-2) after the window closes
 *   Sessions->>Core: window.detach (window-2), once its saves settle
 * ```
 */
import type { SessionAttach, WindowEnd, WindowSessions } from "./windowHost.ts";
import type { CoreHost } from "./coreHost.ts";

/**
 * What the sessions need of the core host.
 */
export type SessionsCore = Pick<CoreHost, "receive" | "next" | "attachWindow" | "detachWindow">;

/**
 * The sessions of a core that gives every window its own.
 */
export class CoreWindowSessions implements WindowSessions {
  readonly available = true;
  readonly #core: SessionsCore;

  constructor(core: SessionsCore) {
    this.#core = core;
  }

  async attach(
    window: string,
    vault: { readonly id: string; readonly path: string },
  ): Promise<SessionAttach> {
    const answer = await this.#core.attachWindow(window, vault.id, vault.path);
    if (!answer.ok) {
      // Only the two reasons the host tells apart are passed on; the rest is a failed open.
      return { ok: false, reason: answer.reason === "vault_moved" ? "vault_moved" : "open_failed" };
    }
    return { ok: true, end: this.#end(window) };
  }

  detach(window: string): Promise<void> {
    return this.#core.detachWindow(window);
  }

  /**
   * The page end of one window: every call carries the window's name. The core announces a new
   * page build to every window's bridge when the first window's end tells it, so this one does not.
   */
  #end(window: string): WindowEnd {
    return {
      receive: (message) => this.#core.receive(message, window),
      next: (cursor) => this.#core.next(cursor, window),
      announceBuild: () => {},
    };
  }
}
