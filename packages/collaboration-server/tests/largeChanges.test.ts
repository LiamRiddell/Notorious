/**
 * @module
 * Large changes through the board actor (#653, ADR-0112): one change reads the board's frames and
 * connectors once for its lock check, its checks and its edits; undoing a change that added
 * thousands of blocks takes them all away and its redo puts them all back; a change refused after
 * a frame removal leaves the frame and what it holds as they were, read afresh by the next change;
 * an undo whose block someone removed since takes away the rest, and its redo puts back only those.
 */
import "#sticky-kind";
import { assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import type { ServerMessage } from "@notorious/protocol";
import { type ActorClient, BoardActor, EDITING_IDLE_MS } from "../module.ts";

/**
 * A connection to the actor that keeps the answers it is sent.
 */
function client(session: string, name: string, answers: ServerMessage[]): ActorClient {
  return { peer: { kind: "person", name, session }, send: (message) => void answers.push(message) };
}

/**
 * An actor over `board` whose timers never fire, with Ana (s0) and Ben (s1) following it.
 */
function actorOver(board: Board) {
  // The time the test moves on by hand, so an editing lock lapses when it says.
  const time = { now: 0 };
  const actor = new BoardActor("board", board, {
    clock: { now: () => time.now, schedule: () => () => {} },
  });
  const ana: ServerMessage[] = [];
  const ben: ServerMessage[] = [];
  actor.subscribe(client("s0", "Ana", ana), 0);
  actor.subscribe(client("s1", "Ben", ben), 0);
  return { actor, ana, ben, time };
}

/**
 * The call adding sticky `id`, in frame `parent` when given.
 */
function sticky(id: string, x: number, parent?: string) {
  return {
    command: "board.block.add",
    input: {
      block: {
        id,
        kind: "sticky",
        x,
        y: 0,
        w: 100,
        h: 100,
        text: id,
        ...(parent ? { parent } : {}),
      },
    },
  };
}

Deno.test("large changes: undoing 2,000 added stickies takes them all away, and redo puts them back", () => {
  const board = Board.create();
  const { actor, ana } = actorOver(board);
  const calls = Array.from({ length: 2_000 }, (_, index) => sticky(`s${index}`, index * 110));
  actor.run("s0", 1, calls, null);
  assertEquals(board.blocks().size, 2_000);
  actor.history("s0", 2, "undo");
  assertEquals(ana.at(-1)?.type, "done");
  assertEquals(board.blocks().size, 0);
  actor.history("s0", 3, "redo");
  assertEquals(ana.at(-1)?.type, "done");
  assertEquals(board.blocks().size, 2_000);
  assertEquals(board.block("s1999")?.text, "s1999");
  actor.close();
});

Deno.test("large changes: undoing a frame's removal puts its contents back in it", () => {
  const board = Board.create();
  const { actor, ana } = actorOver(board);
  const frame = {
    command: "board.block.add",
    input: { block: { id: "f1", kind: "frame", x: 0, y: 0, w: 2_000, h: 400 } },
  };
  const inside = Array.from({ length: 50 }, (_, index) => sticky(`c${index}`, index * 30, "f1"));
  actor.run("s0", 1, [frame, ...inside], null);
  actor.run("s0", 2, [{ command: "board.block.remove", input: { id: "f1" } }], null);
  assertEquals(board.hasBlock("f1"), false);
  assertEquals(board.childrenOf("c0"), []);
  actor.history("s0", 3, "undo");
  assertEquals(ana.at(-1)?.type, "done");
  assertEquals(board.childrenOf("f1").length, 50);
  assertEquals(board.block("c49")?.parent, "f1");
  actor.close();
});

Deno.test("large changes: a change refused after a frame's removal leaves the frame and its links whole", () => {
  const board = Board.create();
  const { actor, ana } = actorOver(board);
  const frame = {
    command: "board.block.add",
    input: { block: { id: "f1", kind: "frame", x: 0, y: 0, w: 2_000, h: 400 } },
  };
  actor.run("s0", 1, [frame, sticky("a", 10, "f1"), sticky("b", 200, "f1")], null);
  // The removal goes in, then an edit of a block that is not there refuses the whole change.
  actor.run("s0", 2, [
    { command: "board.block.remove", input: { id: "f1" } },
    { command: "board.block.move", input: { id: "missing", x: 0, y: 0 } },
  ], null);
  assertEquals(ana.at(-1)?.type, "refused");
  assertEquals(board.childrenOf("f1").sort(), ["a", "b"]);
  // The next change reads the frame's contents afresh: removing it hands them to the board.
  actor.run("s0", 3, [{ command: "board.block.remove", input: { id: "f1" } }], null);
  assertEquals(ana.at(-1)?.type, "done");
  assertEquals(board.block("a")?.parent, null);
  assertEquals(board.block("b")?.parent, null);
  actor.close();
});

Deno.test("large changes: an undo of added stickies one of which someone removed since takes away the rest", () => {
  const board = Board.create();
  const { actor, ana, ben, time } = actorOver(board);
  actor.run(
    "s0",
    1,
    Array.from({ length: 100 }, (_, index) => sticky(`s${index}`, index * 110)),
    null,
  );
  // Ana pauses, so her editing lock lapses and Ben may remove one of her stickies.
  time.now += EDITING_IDLE_MS + 1;
  actor.run("s1", 1, [{ command: "board.block.remove", input: { id: "s42" } }], null);
  assertEquals(ben.at(-1)?.type, "done");
  actor.history("s0", 2, "undo");
  assertEquals(ana.at(-1)?.type, "done");
  assertEquals(board.blocks().size, 0);
  // The redo puts back the 99 it took, and not the one Ben removed.
  actor.history("s0", 3, "redo");
  assertEquals(board.blocks().size, 99);
  assertEquals(board.hasBlock("s42"), false);
  actor.close();
});
