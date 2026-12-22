/**
 * @module
 * The person's side of a dot vote (#1010, ADR-0243), the voting plugin's model: dots left and on a
 * block, the badges, the step a plan becomes, the frame a start names, and how the bar reads.
 * Hostile: prototype names as ids and a board of more voted blocks than the badges show.
 */
import { messageText } from "@notorious/app/plugin";
import "#plugin-words";
import { assertEquals } from "@std/assert";
import type { BoardPartBlock } from "@notorious/app/plugin";
import type { VoteState, VoteStep } from "@notorious/protocol";
import {
  BoardVotes,
  dotsLeft,
  dotsOn,
  MAX_VOTE_BADGES,
  SELECTED_FRAME,
  selectedFrame,
  stepOf,
  voteBadges,
  type VoteView,
} from "../src/boardVotes.ts";
import { badgeText, voteSummary } from "../src/voteLayer.tsx";

function block(id: string, extra: Partial<BoardPartBlock> = {}, kind = "sticky"): BoardPartBlock {
  return { id, kind, x: 10, y: 20, w: 100, h: 80, ...extra };
}

function vote(mine: VoteState["mine"] = [], dots = 5): VoteState {
  return {
    by: { kind: "person", name: "Ana" },
    facilitator: true,
    scope: "board",
    kinds: ["sticky"],
    dots,
    mine,
    voters: 3,
    done: 1,
  };
}

Deno.test("votes: dots left and on a block", () => {
  const open = vote([{ block: "a", count: 2 }, { block: "b", count: 1 }]);
  assertEquals(dotsLeft(open), 2);
  assertEquals(dotsOn(open, "a"), 2);
  assertEquals(dotsOn(open, "zzz"), 0);
  assertEquals(dotsOn(null, "a"), 0);
  // More placed than given (a vote that changed under the person) never reads below none.
  assertEquals(dotsLeft(vote([{ block: "a", count: 9 }], 5)), 0);
});

Deno.test("votes: badges show own dots in a vote and counts only when none is open", () => {
  const blocks = [block("a", { votes: 4 }), block("b"), block("c", { votes: 2 })];
  const during = voteBadges(blocks, vote([{ block: "b", count: 1 }]));
  assertEquals(during.map((badge) => [badge.id, badge.mine, badge.total]), [["b", 1, 0]]);
  const after = voteBadges(blocks, null);
  assertEquals(after.map((badge) => [badge.id, badge.mine, badge.total]), [["a", 0, 4], [
    "c",
    0,
    2,
  ]]);
  assertEquals(voteBadges([], null), []);
});

Deno.test("votes: hostile ids and a huge board stay bounded and plain", () => {
  const names = ["__proto__", "constructor", "toString", "hasOwnProperty"];
  const blocks = names.map((id) => block(id, { votes: 1 }));
  assertEquals(voteBadges(blocks, vote([{ block: "__proto__", count: 1 }])).length, 1);
  assertEquals(voteBadges(blocks, null).map((badge) => badge.id), names);
  const many = Array.from(
    { length: MAX_VOTE_BADGES + 50 },
    (_, at) => block(`b${at}`, { votes: 1 }),
  );
  assertEquals(voteBadges(many, null).length, MAX_VOTE_BADGES);
  assertEquals(Object.getPrototypeOf(Object.prototype), null);
});

Deno.test("votes: a plan becomes the step the core takes", () => {
  assertEquals(
    stepOf("B", { action: "start", dots: 3, scope: "board", kinds: ["sticky"] }),
    { board: "B", action: "start", dots: 3, scope: "board", kinds: ["sticky"] },
  );
  assertEquals(stepOf("B", { action: "place", block: "n1" }), {
    board: "B",
    action: "place",
    block: "n1",
  });
  assertEquals(stepOf("B", { action: "end" }), { board: "B", action: "end" });
});

Deno.test("votes: a start in the selection scope names the one selected frame", () => {
  const blocks = [block("f", {}, "frame"), block("s")];
  assertEquals(selectedFrame(blocks, ["f"]), "f");
  assertEquals(selectedFrame(blocks, ["s"]), null);
  assertEquals(selectedFrame(blocks, ["f", "s"]), null);
  assertEquals(selectedFrame(blocks, []), null);
  assertEquals(selectedFrame(blocks, ["gone"]), null);
});

function harness(selection: string[], blocks: BoardPartBlock[], refusal: string | null = null) {
  const sent: VoteStep[] = [];
  const said: string[] = [];
  const views: VoteView[] = [];
  const votes = new BoardVotes({
    board: () => "B",
    send: (step) => {
      sent.push(step);
      return Promise.resolve(refusal);
    },
    blocks: () => blocks,
    selection: () => selection,
    publish: (view) => views.push(view),
    say: (message) => said.push(messageText(message)),
  });
  return { votes, sent, said, views };
}

Deno.test("votes: the board's vote is published, and a step is sent as asked", async () => {
  const { votes, sent, views } = harness([], [block("a", { votes: 3 })]);
  votes.set(null);
  assertEquals(views[0]?.badges.length, 1);
  assertEquals(votes.shows, true);
  votes.set(vote());
  assertEquals(votes.vote?.dots, 5);
  assertEquals(views[1]?.badges.length, 0);
  assertEquals(votes.shows, false);
  votes.request({ action: "place", block: "a" });
  await Promise.resolve();
  assertEquals(sent, [{ board: "B", action: "place", block: "a" }]);
});

Deno.test("votes: a refusal is said and nothing is guessed", async () => {
  const { votes, said, views } = harness([], [], "no vote is open");
  votes.request({ action: "end" });
  await new Promise((done) => setTimeout(done, 0));
  assertEquals(said, ["no vote is open"]);
  assertEquals(views, []);
});

Deno.test("votes: starting in the selected frame needs one frame selected", async () => {
  const blocks = [block("f", {}, "frame")];
  const none = harness([], blocks);
  none.votes.request({ action: "start", dots: 5, scope: SELECTED_FRAME, kinds: ["sticky"] });
  assertEquals(none.sent, []);
  assertEquals(none.said, ["Select one frame to start a vote in it"]);
  const some = harness(["f"], blocks);
  some.votes.request({ action: "start", dots: 5, scope: SELECTED_FRAME, kinds: ["sticky"] });
  await Promise.resolve();
  assertEquals(some.sent[0]?.scope, "f");
});

Deno.test("votes: the bar and badges read plainly", () => {
  assertEquals(
    voteSummary(vote([{ block: "a", count: 2 }])),
    "3 of 5 dots left, 1 of 3 people done",
  );
  assertEquals(
    voteSummary({ ...vote(), dots: 1, voters: 1 }),
    "1 of 1 dot left, 1 of 1 person done",
  );
  assertEquals(badgeText(7), "7");
  assertEquals(badgeText(100), "99+");
});
