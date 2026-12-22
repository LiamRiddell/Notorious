/**
 * @module
 * The voting plugin's part of an open board and its handlers (ADR-0364, #1010): the part shows the
 * vote the snapshot holds, follows `board.votes` and the counts a patch brings, sends each step to
 * the core as `board.vote` and says a refusal, and clears what it showed on closing only when it set
 * it; the handlers reach it through the board's port, and a board with no voting part refuses by
 * name. Hostile: an event whose data does not fit, prototype names as blocks, a core that fails, a
 * board closing after the next one opened.
 */
import { messageText } from "@notorious/app/plugin";
import "#plugin-words";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  type BoardPartBlock,
  type BoardPartHost,
  type BoardSnapshot,
  PageCommandError,
  type PluginPort,
} from "@notorious/app/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  type BoardPatchView,
  CORE_METHOD_TABLE,
  type CoreMethodName,
  type CoreMethodReply,
  type VoteState,
} from "@notorious/protocol";
import { check, type Schema } from "@notorious/validation";
import { DEFAULT_VOTE_KINDS } from "../src/voteCommands.ts";
import { VOTE_HANDLERS } from "../src/voteHandlers.ts";
import { NO_VOTE, ShownVoteStore } from "../src/voteShown.ts";
import { VOTES_EVENT, VotingBoardPart } from "../src/votingBoardPart.ts";
import { pluginPortStandIn } from "#plugin-port";

/**
 * Edits to the selection that change nothing, for a port whose handler edits no selection.
 */
const NO_SELECTION_EDITS: PluginPort["selectionEdits"] = {
  unlocked: () => ({ free: [], locked: 0 }),
  changeable: () => [],
  write: () => Promise.resolve(null),
  lockedHint: () => "",
};

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A vote Ana started, with two of the person's dots on `a`.
 */
const OPEN: VoteState = {
  by: { kind: "person", name: "Ana" },
  facilitator: true,
  scope: "board",
  kinds: ["sticky"],
  dots: 5,
  mine: [{ block: "a", count: 2 }],
  voters: 3,
  done: 1,
};

/**
 * A board host whose core answers each `board.vote` with `answer`, recording what it is asked and
 * what is said.
 */
function host(
  blocks: BoardPartBlock[] = [],
  selection: string[] = [],
  answer: () => Promise<unknown> = () => Promise.resolve({ ok: true, seq: 1 }),
) {
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const said: string[] = [];
  // The answer is read through the method's reply schema, as the page's bridge reads it.
  const call = async <Name extends CoreMethodName>(
    method: Name,
    params: Record<string, unknown>,
  ): Promise<CoreMethodReply<Name>> => {
    calls.push({ method, params });
    const schema: Schema<CoreMethodReply<Name>> = CORE_METHOD_TABLE[method].reply;
    const read = check(schema, await answer(), method);
    if (!read.ok) throw new RangeError(`the core answered ${method} with something unreadable`);
    return read.value;
  };
  const board: BoardPartHost = {
    now: () => 0,
    send: () => {},
    self: () => ({ session: "s1", name: "Sam" }),
    board: () => BOARD,
    blocks: () => blocks,
    selection: () => selection,
    say: (message) => void said.push(messageText(message)),
    call,
    camera: () => null,
    viewport: () => ({ width: 0, height: 0 }),
    glide: () => {},
    blockRect: () => undefined,
    pointer: () => null,
    menuPoint: () => null,
    toWindow: (at) => at,
    busy: () => false,
    allowsBringing: () => true,
    redrawCursors: () => {},
  };
  return { board, calls, said, blocks };
}

/**
 * A block of the board.
 */
function block(id: string, votes?: number): BoardPartBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    ...(votes === undefined ? {} : { votes }),
  };
}

/**
 * The snapshot of a board holding `vote`, its other fields empty.
 */
function snapshot(vote?: VoteState | null): BoardSnapshot {
  return {
    board: BOARD,
    seq: 1,
    blocks: [],
    connectors: [],
    locks: [],
    presence: [],
    session: "s1",
    results: [],
    ...(vote === undefined ? {} : { vote }),
  };
}

/**
 * Block `id` as a patch brings it, with the count a vote left.
 */
function patched(id: string, votes: number): BoardPatchView["blocks"][number] {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    votes,
  };
}

/**
 * A patch that changes `blocks`.
 */
function patch(blocks: BoardPatchView["blocks"]): BoardPatchView {
  return { board: BOARD, seq: 2, blocks, removed: [], connectors: [], disconnected: [] };
}

/**
 * Waits for the core's answer to reach the part.
 */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

Deno.test("the part shows the vote the snapshot holds, and none for an older core", () => {
  const shown = new ShownVoteStore();
  const part = new VotingBoardPart(host([block("a"), block("b", 4)]).board, shown);
  part.loaded(snapshot(OPEN));
  assertEquals(shown.shown.vote, OPEN);
  assertEquals(shown.shown.badges.map((badge) => [badge.id, badge.mine]), [["a", 2]]);
  part.loaded(snapshot());
  assertEquals(shown.shown.vote, null);
  assertEquals(shown.shown.badges.map((badge) => [badge.id, badge.total]), [["b", 4]]);
});

Deno.test("the part follows board.votes, and asks for a reload when its data does not fit", async () => {
  await expectPrototypeUntouched(() => followsVotes());
});

/**
 * Feeds the part `board.votes` events that fit and some that do not.
 */
function followsVotes(): void {
  const shown = new ShownVoteStore();
  const part = new VotingBoardPart(host([block("a")]).board, shown);
  const at = (data: unknown) => ({ topic: `board/${BOARD}`, name: VOTES_EVENT, data });
  assertEquals(part.event(at({ board: BOARD, vote: OPEN })), true);
  assertEquals(shown.shown.vote, OPEN);
  assertEquals(part.event(at({ board: BOARD, vote: null })), true);
  assertEquals(shown.shown.vote, null);
  for (const data of [null, "votes", { board: BOARD }, { board: BOARD, vote: { dots: 5 } }]) {
    assertEquals(part.event(at(data)), false, JSON.stringify(data));
  }
  // Another event is not the part's, whatever it carries.
  for (const name of ["board.patch", "board.vote", ...PROTOTYPE_WORDS]) {
    assertEquals(part.event({ topic: `board/${BOARD}`, name, data: null }), true, name);
  }
  assertEquals(shown.shown.vote, null);
}

Deno.test("a patch that brings a count, or one while badges show, draws the badges again", () => {
  const shown = new ShownVoteStore();
  const blocks = [block("a")];
  const part = new VotingBoardPart(host(blocks).board, shown);
  part.loaded(snapshot(null));
  assertEquals(shown.shown, NO_VOTE, "nothing to show yet");
  // A patch with no count leaves the badges alone.
  part.patched(patch([]));
  assertEquals(shown.shown, NO_VOTE);
  // A finished vote's count arrives.
  blocks[0] = block("a", 3);
  part.patched(patch([patched("a", 3)]));
  assertEquals(shown.shown.badges.map((badge) => badge.total), [3]);
  // While a badge shows, a patch that clears it takes it away.
  blocks[0] = block("a");
  part.patched(patch([]));
  assertEquals(shown.shown.badges, []);
});

Deno.test("a step goes to the core as board.vote, and a refusal is said", async () => {
  const refusing = host(
    [block("a")],
    [],
    () => Promise.resolve({ ok: false, code: "missing", message: "no vote is open" }),
  );
  const part = new VotingBoardPart(refusing.board, new ShownVoteStore());
  part.request({ action: "place", block: "a" });
  await settled();
  assertEquals(refusing.calls, [{
    method: "board.vote",
    params: { board: BOARD, action: "place", block: "a" },
  }]);
  assertEquals(refusing.said, ["no vote is open"]);
  // A start in the selected frame with no frame selected never reaches the core.
  part.request({ action: "start", dots: 5, scope: "selection", kinds: ["sticky"] });
  await settled();
  assertEquals(refusing.calls.length, 1);
  assertEquals(refusing.said.at(-1), "Select one frame to start a vote in it");
});

Deno.test("closing clears the vote it showed, never the next board's", () => {
  const shown = new ShownVoteStore();
  const first = new VotingBoardPart(host().board, shown);
  first.loaded(snapshot(OPEN));
  const next = new VotingBoardPart(host().board, shown);
  next.loaded(snapshot(OPEN));
  first.close();
  assertEquals(shown.shown.vote, OPEN, "the next board's vote stays");
  next.close();
  assertEquals(shown.shown, NO_VOTE);
  next.close();
  assertEquals(shown.shown, NO_VOTE, "closing twice changes nothing");
});

Deno.test("the shown vote tells its listeners once for each change, and stops when asked", () => {
  const shown = new ShownVoteStore();
  let told = 0;
  const stop = shown.subscribe(() => told++);
  const by = {};
  const view = { vote: OPEN, badges: [] };
  shown.set(by, view);
  shown.set(by, view);
  assertEquals(told, 1, "the same view again tells no one");
  shown.clear({});
  assertEquals(told, 1, "another part cannot clear it");
  stop();
  shown.clear(by);
  assertEquals(told, 1);
  assertEquals(shown.shown, NO_VOTE);
});

/**
 * A port whose board's voting part is `part`.
 */
function port(part: VotingBoardPart | undefined): PluginPort {
  // Only `part` answers; every other member a handler may reach does nothing.
  return pluginPortStandIn({
    part: (plugin) => plugin === "voting" ? part : undefined,
    selectionEdits: NO_SELECTION_EDITS,
  });
}

Deno.test("each vote command's handler asks the board's part for the step its input names", async () => {
  await expectPrototypeUntouched(() => runsEachStep());
});

/**
 * Runs each vote command's handler on a board whose frame `f` is selected.
 */
async function runsEachStep(): Promise<void> {
  const board = host([{ ...block("f"), kind: "frame" }], ["f"]);
  const part = new VotingBoardPart(board.board, new ShownVoteStore());
  const run = (name: string, input: unknown) => VOTE_HANDLERS[name]?.run(input, port(part));
  run("board.vote.start", {});
  run("board.vote.start", { scope: "selection", dots: 3 });
  run("board.vote.place", { id: "a" });
  run("board.vote.take", { id: "a" });
  run("board.vote.end", {});
  run("board.vote.cancel", {});
  await settled();
  assertEquals(board.calls.map((call) => call.params), [
    { board: BOARD, action: "start", dots: 5, scope: "board", kinds: DEFAULT_VOTE_KINDS },
    { board: BOARD, action: "start", dots: 3, scope: "f", kinds: DEFAULT_VOTE_KINDS },
    { board: BOARD, action: "place", block: "a" },
    { board: BOARD, action: "take", block: "a" },
    { board: BOARD, action: "end" },
    { board: BOARD, action: "cancel" },
  ]);
  for (const word of PROTOTYPE_WORDS) run("board.vote.place", { id: word });
  await settled();
  assertEquals(board.calls.at(-1)?.params["block"], PROTOTYPE_WORDS.at(-1));
}

Deno.test("a board with no voting part refuses a vote command by name", () => {
  for (const [name, handler] of Object.entries(VOTE_HANDLERS)) {
    const input = name.endsWith("place") || name.endsWith("take") ? { id: "a" } : {};
    assertThrows(() => handler.run(input, port(undefined)), PageCommandError, name);
  }
  assert(!Object.hasOwn(VOTE_HANDLERS, "__proto__"));
});
