/**
 * @module
 * Stand-ins for the ticket a session holds a write under (`@notorious/mcp-gateway`, ADR-0505), for
 * the core's tests that call the vault runner without a session.
 */
import type { WriteTicket } from "@notorious/mcp-gateway";

/**
 * A ticket that always says the write may land, tells nothing of what landed, and knows no
 * connection of the agent's to any board.
 */
export const OPEN_TICKET: WriteTicket = Object.freeze({
  check: () => null,
  landed: () => {},
  holder: () => Promise.resolve(null),
});

/**
 * A ticket whose answers a test changes as the write goes on: `why` is what `check` answers now,
 * `holderId` what the agent's own connection is known by, `checks` the boards it was asked about
 * and `landedAt` what the core told it landed.
 */
export class SteerableTicket implements WriteTicket {
  why: string | null = null;
  holderId: string | null = null;
  readonly checks: string[] = [];
  readonly landedAt: { board: string; seq: number }[] = [];
  /**
   * Called each time the core asks, with how many times it has, so a test can change `why` between
   * the first question and the second.
   */
  onCheck: (count: number) => void = () => {};
  /**
   * Called each time the core asks for the agent's own connection, so a test can change the session
   * between that answer and the hello that uses it.
   */
  onHolder: () => void = () => {};

  check(board: string): string | null {
    this.checks.push(board);
    this.onCheck(this.checks.length);
    return this.why;
  }

  landed(board: string, seq: number): void {
    this.landedAt.push({ board, seq });
  }

  holder(): Promise<string | null> {
    this.onHolder();
    return Promise.resolve(this.holderId);
  }
}
