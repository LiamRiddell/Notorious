/**
 * @module
 * A dot vote on the board screen (#1010, ADR-0243), the voting plugin's model (ADR-0364): its
 * board part keeps one for each open board. The board's actor holds the vote and tells
 * each person only their own dots; this keeps what the person sees: the open vote, how many dots
 * are left, and a badge on each block that holds one of the person's dots or a result count.
 * Every step (start, put a dot on a block, take one back, end, cancel) goes to the core as
 * `board.vote`, and a refusal is said in the status line.
 *
 * ```mermaid
 * flowchart LR
 *   COMMAND["board.vote.* command"] -->|"plan.vote"| STEPS["BoardVotes.request"]
 *   STEPS -->|"board.vote"| CORE["The core and the board's actor"]
 *   CORE -->|"board.votes event"| SET["BoardVotes.set"]
 *   PATCH["A patch changes a count"] --> REFRESH["BoardVotes.refresh"]
 *   SET --> VIEW["Vote bar and block badges"]
 *   REFRESH --> VIEW
 * ```
 */
import { type BoardMessage, failure } from "@notorious/app/plugin";
import { blockDefinition } from "@notorious/model/blocks";
import type { VoteState, VoteStep } from "@notorious/protocol";
import type { VoteRequest } from "@notorious/commands";
import { type BoardPartBlock } from "@notorious/app/plugin";
import { translate } from "./votingWords.ts";

/**
 * The most badges one board shows, so a board of thousands of voted blocks costs a bounded list.
 */
export const MAX_VOTE_BADGES = 500;

/**
 * A badge on a block: where the block is (board units), how many of the person's dots are on it
 * during a vote, and the count it was left with once a vote ended.
 */
export interface VoteBadge {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly mine: number;
  readonly total: number;
}

/**
 * What the screen shows of votes: the open vote and the badges.
 */
export interface VoteView {
  readonly vote: VoteState | null;
  readonly badges: readonly VoteBadge[];
}

/**
 * What the votes need of the board screen.
 */
export interface VoteHost {
  /**
   * The board's id.
   */
  board(): string;
  /**
   * Sends one step to the core; the reason when it is refused, else null.
   */
  send(step: VoteStep): Promise<string | null>;
  /**
   * The blocks on the board.
   */
  blocks(): readonly BoardPartBlock[];
  /**
   * Hands the screen what to show.
   */
  publish(view: VoteView): void;
  /**
   * The ids of the blocks the person has selected.
   */
  selection(): readonly string[];
  /**
   * Says something in the status line.
   */
  say(message: BoardMessage): void;
}

/**
 * The scope that, from the page, means the one frame the person has selected.
 */
export const SELECTED_FRAME = "selection";

/**
 * How many dots the person has left in `vote`: what each person has, less what they have placed.
 */
export function dotsLeft(vote: VoteState): number {
  const placed = vote.mine.reduce((total, one) => total + one.count, 0);
  return Math.max(0, vote.dots - placed);
}

/**
 * How many of the person's dots are on `block` in `vote`.
 */
export function dotsOn(vote: VoteState | null, block: string): number {
  return vote?.mine.find((one) => one.block === block)?.count ?? 0;
}

/**
 * The badges for `blocks`: one on each block holding one of the person's dots in the open vote,
 * and one on each block holding a result count. A count is shown only when no vote is open, since
 * starting a vote clears the last one's counts.
 */
export function voteBadges(blocks: readonly BoardPartBlock[], vote: VoteState | null): VoteBadge[] {
  const mine = new Map((vote?.mine ?? []).map((one) => [one.block, one.count]));
  const badges: VoteBadge[] = [];
  for (const block of blocks) {
    if (badges.length >= MAX_VOTE_BADGES) break;
    const own = mine.get(block.id) ?? 0;
    const total = vote === null ? block.votes ?? 0 : 0;
    if (own === 0 && total === 0) continue;
    badges.push({ id: block.id, x: block.x, y: block.y, w: block.w, h: block.h, mine: own, total });
  }
  return badges;
}

/**
 * The step a vote command's plan asks for, on `board`.
 */
export function stepOf(board: string, request: VoteRequest): VoteStep {
  switch (request.action) {
    case "start":
      return {
        board,
        action: "start",
        dots: request.dots,
        scope: request.scope,
        kinds: [...request.kinds],
      };
    case "place":
    case "take":
      return { board, action: request.action, block: request.block };
    default:
      return { board, action: request.action };
  }
}

/**
 * The frame a start in the `selection` scope names: the one selected block when it is a frame,
 * else null.
 */
export function selectedFrame(
  blocks: readonly BoardPartBlock[],
  selection: readonly string[],
): string | null {
  const [only, ...rest] = selection;
  if (only === undefined || rest.length > 0) return null;
  return blockDefinition(blocks.find((block) => block.id === only)?.kind)?.canContain === true
    ? only
    : null;
}

/**
 * The person's side of the board's vote: the open vote, and the steps they take in it.
 */
export class BoardVotes {
  readonly #host: VoteHost;
  #vote: VoteState | null = null;
  #shown = false;

  constructor(host: VoteHost) {
    this.#host = host;
  }

  /**
   * The open vote as the person sees it, or null.
   */
  get vote(): VoteState | null {
    return this.#vote;
  }

  /**
   * Whether any badge is on show, so a change to the blocks may change what they say.
   */
  get shows(): boolean {
    return this.#shown;
  }

  /**
   * The board told the person its vote changed (or the board was loaded): the vote, or null.
   */
  set(vote: VoteState | null): void {
    this.#vote = vote;
    this.refresh();
  }

  /**
   * The blocks changed, so a count may have: the badges are worked out again.
   */
  refresh(): void {
    const badges = voteBadges(this.#host.blocks(), this.#vote);
    this.#shown = badges.length > 0;
    this.#host.publish({ vote: this.#vote, badges });
  }

  /**
   * Asks for a step of the vote; a refusal is said in the status line. What the vote looks like
   * afterwards arrives as the board's own event, so nothing is guessed here.
   */
  request(request: VoteRequest): void {
    let asked = request;
    if (request.action === "start" && request.scope === SELECTED_FRAME) {
      const frame = selectedFrame(this.#host.blocks(), this.#host.selection());
      if (frame === null) {
        this.#host.say(failure(translate("vot.selectFrame")));
        return;
      }
      asked = { ...request, scope: frame };
    }
    void this.#host.send(stepOf(this.#host.board(), asked)).then((refusal) => {
      if (refusal !== null) this.#host.say(failure(refusal));
    });
  }
}
