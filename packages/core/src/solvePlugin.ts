/**
 * @module
 * The Solve switch in Labs (#1564, ADR-0357): Solve works out notes only while its plugin is on.
 * Every board view reads Solve through this gate, so with the plugin off no note is sent to a
 * Solve worker, no result or Total reaches the page, and a note's editor asks for no words and no
 * colors, so typing does no Solve work at all. Turning the plugin on works out every open note;
 * turning it off clears the results the page shows. A note's stored text is never touched either
 * way: Solve only ever reads it.
 *
 * The public build starts with Solve off, as every optional plugin is; a core made without the
 * shell (a test, a tool) has every plugin on, Solve included.
 *
 * ```mermaid
 * flowchart LR
 *   VIEW["Board view"] -->|"work, prioritize, isOn"| GATE["Solve plugin"]
 *   GATE -->|"on"| POOL["Solve pool"]
 *   GATE -->|"off"| NONE["Nothing sent"]
 *   HOST["Plugin host"] -->|"turned on"| AGAIN["Every open note worked out"]
 *   HOST -->|"turned off"| CLEAR["Every shown result cleared"]
 * ```
 */
import type { NoteWorkedOut, SolvePriority } from "@notorious/solve-engine";
import type { PluginHost } from "@notorious/plugins";
import type { BoardView, Solve } from "./boardView.ts";
import { whenOpened } from "./openedViews.ts";

/**
 * Solve as the board views use it, while its plugin is on.
 */
export class SolvePlugin implements Solve {
  readonly #pool: () => Solve;
  readonly #host: () => PluginHost | undefined;

  /**
   * The gate over `pool`, reading `host` for whether Solve is on; both are read when first used,
   * since the core makes them after this. No host reads as every plugin on.
   */
  constructor(pool: () => Solve, host: () => PluginHost | undefined) {
    this.#pool = pool;
    this.#host = host;
  }

  /**
   * Whether Solve is on now.
   */
  isOn(): boolean {
    return this.#host()?.isEnabled("solve") ?? true;
  }

  /**
   * Works out a note while Solve is on; with it off nothing is sent, and the answer is null.
   */
  work(note: string, text: string, priority: SolvePriority): Promise<NoteWorkedOut | null> {
    return this.isOn() ? this.#pool().work(note, text, priority) : Promise.resolve(null);
  }

  /**
   * Moves a waiting note up while Solve is on.
   */
  prioritize(note: string, priority: SolvePriority): void {
    if (this.isOn()) this.#pool().prioritize(note, priority);
  }

  /**
   * Follows the switch: each time Solve is turned on, every open board works its notes out
   * again; each time it is turned off, every open board clears the results the page shows.
   */
  follow(host: PluginHost, views: () => Iterable<Promise<BoardView>>): () => void {
    let on = host.isEnabled("solve");
    return host.onChange(() => {
      const now = host.isEnabled("solve");
      if (now === on) return;
      on = now;
      for (const opening of views()) {
        whenOpened(opening, (view) => now ? view.recalculate() : view.clearResults());
      }
    });
  }
}
