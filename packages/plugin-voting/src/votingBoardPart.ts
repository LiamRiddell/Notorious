/**
 * @module
 * The voting plugin's part of one open board (ADR-0364): the person's side of the board's dot vote
 * (#1010, ADR-0243), told of the vote by the board's snapshot and its `board.votes` events, of the
 * counts by each patch, and sending each step to the core as `board.vote`. What it shows goes to
 * the shown vote the bar and the badges read. The board makes one as it opens and closes it with
 * the board.
 *
 * ```mermaid
 * flowchart LR
 *   SNAPSHOT["loaded(snapshot)"] --> VOTES["BoardVotes"]
 *   EVENT["event(board.votes)"] --> VOTES
 *   PATCH["patched(patch)"] -->|"a count changed"| VOTES
 *   VOTES -->|"board.vote"| CORE["host.call"]
 *   VOTES --> SHOWN["SHOWN_VOTE: bar and badges"]
 * ```
 */
import type { BoardPart, BoardPartHost, BoardSnapshot, PageEvent } from "@notorious/app/plugin";
import type { VoteRequest } from "@notorious/commands";
import { BOARD_VOTES, type BoardPatchView } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { BoardVotes } from "./boardVotes.ts";
import { SHOWN_VOTE, type ShownVoteStore } from "./voteShown.ts";

/**
 * The name of the event that tells the person how the board's vote stands.
 */
export const VOTES_EVENT = "board.votes";

/**
 * One board's dot vote, as the voting plugin keeps it.
 */
export class VotingBoardPart implements BoardPart {
  readonly #votes: BoardVotes;
  readonly #shown: ShownVoteStore;

  constructor(host: BoardPartHost, shown: ShownVoteStore = SHOWN_VOTE) {
    this.#shown = shown;
    this.#votes = new BoardVotes({
      board: () => host.board(),
      send: async (step) => {
        const result = await host.call("board.vote", step);
        return result.ok ? null : result.message;
      },
      blocks: () => host.blocks(),
      selection: () => host.selection(),
      publish: (view) => this.#shown.set(this, view),
      say: (message) => host.say(message),
    });
  }

  /**
   * Asks for a step of the vote; a refusal is said in the status line.
   */
  request(request: VoteRequest): void {
    this.#votes.request(request);
  }

  /**
   * The board was loaded: the vote it holds, or none.
   */
  loaded(snapshot: BoardSnapshot): void {
    this.#votes.set(snapshot.vote ?? null);
  }

  /**
   * A count a vote left, or one it cleared, changes the badges on the blocks (#1010).
   */
  patched(patch: BoardPatchView): void {
    if (this.#votes.shows || patch.blocks.some((block) => block.votes !== undefined)) {
      this.#votes.refresh();
    }
  }

  /**
   * Reads `board.votes`; false when its data does not fit, so the board reads itself again.
   */
  event(event: PageEvent): boolean {
    if (event.name !== VOTES_EVENT) return true;
    const read = check(BOARD_VOTES, event.data, event.name);
    if (!read.ok) return false;
    this.#votes.set(read.value.vote);
    return true;
  }

  /**
   * The board is closing: its vote is no longer shown.
   */
  close(): void {
    this.#shown.clear(this);
  }
}

/**
 * Makes the voting plugin's part for one open board.
 */
export function votingBoardPart(host: BoardPartHost): VotingBoardPart {
  return new VotingBoardPart(host);
}
