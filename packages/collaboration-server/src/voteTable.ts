/**
 * @module
 * The one dot vote a board holds (#1010, ADR-0243). It lives in the board's actor and never in the
 * shared document: every writer is sent only its own dots, so nobody can read another person's
 * before the vote ends, and ending it hands the totals to the actor to write on the blocks.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Open: start (facilitator, scope, kinds, dots)
 *   Open --> Open: place or take a dot
 *   Open --> [*]: end (totals written) or cancel (nothing written)
 * ```
 */
import type { BlockKind, VoteState } from "@notorious/protocol";

/**
 * The writer that started a vote.
 */
export interface Facilitator {
  readonly kind: "person" | "agent";
  readonly name: string;
  readonly session: string;
}

/**
 * The answer to placing or taking a dot.
 */
export type DotResult = "ok" | "no_dots" | "no_dot_there";

/**
 * An open vote's settings and every writer's dots.
 */
interface OpenVote {
  readonly by: Facilitator;
  readonly scope: string;
  readonly kinds: readonly BlockKind[];
  readonly dots: number;
  /**
   * Each writer's dots, by session: the block and how many.
   */
  readonly ballots: Map<string, Map<string, number>>;
}

/**
 * The board's vote: none, or one open vote.
 */
export class VoteTable {
  #open: OpenVote | null = null;

  /**
   * Whether a vote is open.
   */
  get isOpen(): boolean {
    return this.#open !== null;
  }

  /**
   * The writer that started the open vote, or null.
   */
  get facilitator(): Facilitator | null {
    return this.#open?.by ?? null;
  }

  /**
   * The scope of the open vote (`board` or a frame's id) and the kinds it takes; null when none.
   */
  get settings(): { readonly scope: string; readonly kinds: readonly BlockKind[] } | null {
    return this.#open === null ? null : { scope: this.#open.scope, kinds: this.#open.kinds };
  }

  /**
   * Opens a vote; false, changing nothing, when one is already open.
   */
  start(by: Facilitator, scope: string, kinds: readonly BlockKind[], dots: number): boolean {
    if (this.#open !== null) return false;
    this.#open = { by, scope, kinds: [...kinds], dots, ballots: new Map() };
    return true;
  }

  /**
   * How many dots `session` has placed.
   */
  placed(session: string): number {
    let total = 0;
    for (const count of this.#open?.ballots.get(session)?.values() ?? []) total += count;
    return total;
  }

  /**
   * How many dots `session` has left; 0 when no vote is open.
   */
  left(session: string): number {
    return this.#open === null ? 0 : this.#open.dots - this.placed(session);
  }

  /**
   * Puts one of `session`'s dots on `block`; `no_dots` when it has none left.
   */
  place(session: string, block: string): DotResult {
    const open = this.#open;
    if (open === null || this.left(session) <= 0) return "no_dots";
    const own = open.ballots.get(session) ?? new Map<string, number>();
    own.set(block, (own.get(block) ?? 0) + 1);
    open.ballots.set(session, own);
    return "ok";
  }

  /**
   * Takes one of `session`'s dots back from `block`; `no_dot_there` when it has none on it.
   */
  take(session: string, block: string): DotResult {
    const own = this.#open?.ballots.get(session);
    const count = own?.get(block) ?? 0;
    if (own === undefined || count === 0) return "no_dot_there";
    if (count === 1) own.delete(block);
    else own.set(block, count - 1);
    return "ok";
  }

  /**
   * The dots each block received, every writer's added, for the blocks that got any.
   */
  tally(): Map<string, number> {
    const totals = new Map<string, number>();
    for (const own of this.#open?.ballots.values() ?? []) {
      for (const [block, count] of own) totals.set(block, (totals.get(block) ?? 0) + count);
    }
    return totals;
  }

  /**
   * Drops the dots on blocks that are gone from the board, so the totals name only blocks that are
   * still there.
   */
  forget(exists: (block: string) => boolean): void {
    for (const own of this.#open?.ballots.values() ?? []) {
      for (const block of [...own.keys()]) if (!exists(block)) own.delete(block);
    }
  }

  /**
   * The vote as `session` sees it, or null when none is open: its own dots, and only counts of the
   * rest (`people` is how many writers are on the board).
   */
  view(session: string, people: number): VoteState | null {
    const open = this.#open;
    if (open === null) return null;
    const own = open.ballots.get(session) ?? new Map<string, number>();
    let done = 0;
    for (const other of open.ballots.keys()) if (this.left(other) === 0) done++;
    return {
      by: { kind: open.by.kind, name: open.by.name },
      facilitator: open.by.session === session,
      scope: open.scope,
      kinds: [...open.kinds],
      dots: open.dots,
      mine: [...own].map(([block, count]) => ({ block, count })),
      voters: Math.max(people, open.ballots.size),
      done,
    };
  }

  /**
   * Closes the vote, dropping every dot.
   */
  close(): void {
    this.#open = null;
  }
}
