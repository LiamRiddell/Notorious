/**
 * @module
 * The board actor's relationship reads (#1270, #1274): a read that asks for relationships is
 * answered from the board's relationship index, made at the first such read and caught up with
 * every batch the actor commits, whoever wrote it; its file is handed on to be saved 2 seconds
 * after the index last changed and when the board closes, and a board opened with a saved file
 * loads it. Hostile reads: focus ids named like inherited properties, missing and repeated.
 */
import "#sticky-kind";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import {
  type ActorClient,
  BoardActor,
  RELATIONSHIP_SAVE_PAUSE_MS,
  type RelationshipStore,
} from "@notorious/collaboration-server";
import { Board, BOARD_SCHEMA, decodeRelationships } from "@notorious/model";
import type { RelationshipQuery, RelationshipSection, ServerMessage } from "@notorious/protocol";

const BOARD = "01JB8Q00000000000000000FWX";

/**
 * A clock whose timers run only when the test says, at the time it says.
 */
class TestClock {
  time = 0;
  readonly #timers: { at: number; run: () => void; live: boolean }[] = [];

  readonly now = (): number => this.time;

  readonly schedule = (run: () => void, ms: number): () => void => {
    const timer = { at: this.time + ms, run, live: true };
    this.#timers.push(timer);
    return () => {
      timer.live = false;
    };
  };

  /**
   * Moves time on by `ms`, running every timer due by then.
   */
  advance(ms: number): void {
    this.time += ms;
    for (const timer of [...this.#timers]) {
      if (!timer.live || timer.at > this.time) continue;
      timer.live = false;
      timer.run();
    }
  }
}

/**
 * An actor on a board with a frame of two notes joined by a connector, a store that keeps what
 * it is asked to save, and an agent subscribed whose answers are kept.
 */
function setUp(saved: Uint8Array | null = null) {
  const board = Board.create();
  board.addBlock({ id: "f", kind: "frame", x: 0, y: 0, w: 900, h: 900, title: "Plans" });
  board.addBlock({
    id: "a",
    kind: "sticky",
    x: 10,
    y: 10,
    w: 100,
    h: 100,
    text: "Ask",
    parent: "f",
  });
  board.addBlock({
    id: "b",
    kind: "sticky",
    x: 200,
    y: 10,
    w: 100,
    h: 100,
    text: "Build",
    parent: "f",
  });
  board.addConnector("ab", "a", "b");
  board.commit("start");
  // Time moves only when the test says, so the pause before a save can be stepped through.
  const clock = new TestClock();
  const saves: Uint8Array[] = [];
  const store: RelationshipStore = { saved, save: (bytes) => void saves.push(bytes) };
  const actor = new BoardActor(BOARD, board, { clock, relationships: store });
  const answers: ServerMessage[] = [];
  const client: ActorClient = {
    peer: { kind: "agent", name: "Reader", session: "s1" },
    send: (message) => void answers.push(message),
  };
  actor.subscribe(client, 0);
  return { board, clock, saves, actor, answers };
}

/**
 * The relationship query of a graph read with its defaults, and `fields` over them.
 */
function query(fields: Partial<RelationshipQuery> = {}): RelationshipQuery {
  return {
    focus: null,
    depth: 2,
    direction: "both",
    detail: "labels",
    ids: "all",
    budget: 8_000,
    ...fields,
  };
}

/**
 * The relationships section of the last answer.
 */
function lastSection(answers: readonly ServerMessage[]): RelationshipSection {
  const last = answers.at(-1);
  assert(last?.type === "blocks", JSON.stringify(last).slice(0, 200));
  return present(last.relationships, "relationships");
}

Deno.test("board relationships: a read with relationships is answered beside its blocks", () => {
  const { actor, answers } = setUp();
  actor.read("s1", 1, ["a"], false, false, query({ focus: ["a"], depth: 1 }));
  const section = lastSection(answers);
  assertStringIncludes(section.text, "subgraph");
  assertStringIncludes(section.text, '["Ask"]');
  assertStringIncludes(section.text, '["Build"]');
  assertEquals(Object.values(section.ids).sort(), ["a", "ab", "b", "f"]);
  // A read that asks for none carries none.
  actor.read("s1", 2, ["a"]);
  const plain = answers.at(-1);
  assert(plain?.type === "blocks" && plain.relationships === undefined);
  actor.close();
});

Deno.test("board relationships: each batch is read in, and since names what changed", () => {
  const { actor, answers } = setUp();
  actor.read("s1", 1, [], false, false, query());
  const first = lastSection(answers);
  const block = { id: "c", kind: "sticky", x: 400, y: 10, w: 100, h: 100, text: "Check" };
  actor.run("s1", 2, [
    { command: "board.block.add", input: { block } },
    { command: "board.connector.add", input: { id: "bc", from: "b", to: "c" } },
  ], null);
  actor.flush();
  actor.read("s1", 3, [], false, false, query({ since: first.version }));
  const delta = lastSection(answers);
  assert(delta.version > first.version);
  assertStringIncludes(delta.text, '["Check"]');
  assertStringIncludes(delta.text, "@-->");
  assert(!delta.text.includes('"Ask"'));
  assertEquals(delta.whole, undefined);
  actor.close();
});

Deno.test("board relationships: the file is saved after a pause and when the board closes", () => {
  const { actor, answers, clock, saves } = setUp();
  // An index no one has read is never made, so nothing is saved.
  actor.run("s1", 1, [{ command: "board.block.move", input: { id: "a", x: 20, y: 20 } }], null);
  actor.flush();
  clock.advance(RELATIONSHIP_SAVE_PAUSE_MS * 2);
  assertEquals(saves.length, 0);
  actor.read("s1", 2, [], false, false, query());
  clock.advance(RELATIONSHIP_SAVE_PAUSE_MS - 1);
  assertEquals(saves.length, 0);
  clock.advance(1);
  assertEquals(saves.length, 1);
  const state = present(decodeRelationships(present(saves[0]), BOARD, BOARD_SCHEMA));
  assertEquals(state.blocks.length, 3);
  // A change after that is saved as the board closes, without waiting.
  actor.run("s1", 3, [{ command: "board.block.move", input: { id: "b", x: 300, y: 20 } }], null);
  actor.flush();
  actor.close();
  assertEquals(saves.length, 2);
  assert(answers.length > 0);
});

Deno.test("board relationships: a board opened with a saved file loads it", () => {
  const first = setUp();
  first.actor.read("s1", 1, [], false, false, query());
  first.actor.close();
  const saved = present(first.saves.at(-1));
  // The same board, a change later, opened again from its document.
  const { board } = first;
  board.setTitle("f", "Plans and goals");
  board.commit("later");
  const store: RelationshipStore = { saved, save: () => {} };
  const actor = new BoardActor(BOARD, board, { relationships: store });
  const answers: ServerMessage[] = [];
  actor.subscribe({
    peer: { kind: "agent", name: "R", session: "s2" },
    send: (message) => void answers.push(message),
  }, 0);
  actor.read("s2", 1, [], false, false, query());
  assertStringIncludes(lastSection(answers).text, '"Plans and goals"');
  actor.close();
});

Deno.test("hostile: focus ids named like inherited properties or missing are answered by name", async () => {
  await expectPrototypeUntouched(() => {
    const { actor, answers } = setUp();
    actor.read("s1", 1, [], false, false, query({ focus: [...PROTOTYPE_WORDS, "a"] }));
    const section = lastSection(answers);
    assertEquals(section.missing, [...PROTOTYPE_WORDS]);
    assert(Object.values(section.ids).includes("a"));
    actor.close();
  });
});
