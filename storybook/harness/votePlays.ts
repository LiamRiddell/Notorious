/// <reference lib="dom" />
/**
 * @module
 * The person's side of a dot vote (#1010, ADR-0243), on the chrome story: while a vote is open
 * the bar says how many dots are left and who is done, Add dot and Take back follow the selected
 * block, only the person who started the vote is offered End vote and Cancel, a badge sits on a
 * block holding the person's own dots, and when no vote is open a count a vote left is a badge too.
 * The bar and the badges are the voting plugin's (ADR-0364), drawn by the composition; the play
 * sets the vote they read as the open board's part would.
 */
import type { VoteState } from "@notorious/protocol";
import type { VoteView } from "../../packages/plugin-voting/src/boardVotes.ts";
import { DEFAULT_VOTE_KINDS } from "../../packages/plugin-voting/src/voteCommands.ts";
import { SHOWN_VOTE } from "../../packages/plugin-voting/src/voteShown.ts";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { chromeReady } from "./chromePlays.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * A vote with five dots each, two placed on `n1`.
 */
function openVote(facilitator: boolean): VoteState {
  return {
    by: { kind: "person", name: "Ana" },
    facilitator,
    scope: "board",
    kinds: DEFAULT_VOTE_KINDS,
    dots: 5,
    mine: [{ block: "n1", count: 2 }],
    voters: 4,
    done: 1,
  };
}

/**
 * Who the play shows the vote for, in place of the open board's part.
 */
const PLAY = {};

/**
 * Shows `view` on the board, as the open board's part does when the vote changes.
 */
function showVote(view: VoteView): void {
  SHOWN_VOTE.set(PLAY, view);
}

/**
 * The bar's button with `label`, or a failure.
 */
function barButton(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll("[data-vote-bar] button")]
    .find((button) => button.textContent === label);
  if (!(found instanceof HTMLButtonElement)) {
    throw new StoryCheckError(`no ${label} button`);
  }
  return found;
}

/**
 * Checks the bar and badges for a facilitator, for another person, and once the vote has ended.
 */
export async function showsADotVote(): Promise<void> {
  await chromeReady();
  await settledHarness();
  expectTrue(
    document.querySelector("[data-vote-bar]") === null,
    "no bar before a vote",
  );
  // The facilitator sees the count of dots left and both ways to close the vote.
  showVote({ vote: openVote(true), badges: [] });
  await waitUntil(
    () => document.querySelector("[data-vote-bar]") !== null,
    "the bar shows",
  );
  const bar = document.querySelector("[data-vote-bar]");
  expectEqual(
    bar?.textContent?.startsWith("3 of 5 dots left, 1 of 4 people done"),
    true,
    "the dots left and who is done",
  );
  expectEqual(
    barButton("End vote").disabled,
    false,
    "the facilitator can end it",
  );
  expectEqual(barButton("Cancel").disabled, false, "and cancel it");
  // Nothing is selected, so there is no block to add a dot to or take one from.
  expectEqual(
    barButton("Add dot").disabled,
    true,
    "Add dot needs a selected block",
  );
  expectEqual(
    barButton("Take back").disabled,
    true,
    "Take back needs a selected block",
  );
  // Another person is offered neither.
  showVote({ vote: openVote(false), badges: [] });
  await waitUntil(
    () =>
      ![...document.querySelectorAll("[data-vote-bar] button")].some((button) =>
        button.textContent === "End vote"
      ),
    "End vote goes for a person who did not start it",
  );
  // A count the vote left is drawn once none is open.
  showVote({
    vote: null,
    badges: [{ id: "n1", x: 0, y: 0, w: 100, h: 100, mine: 0, total: 7 }],
  });
  await waitUntil(
    () => document.querySelector("[data-vote-bar]") === null,
    "the bar goes",
  );
  const badge = document.querySelector("[data-vote-badge='n1']");
  expectEqual(badge?.textContent, "7", "the count the vote left");
  showVote({ vote: null, badges: [] });
}
