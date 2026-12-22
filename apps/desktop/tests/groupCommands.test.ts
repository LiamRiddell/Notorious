/**
 * @module
 * Groups through the board actor (#188, ADR-0126): `board.block.group` adds a group around
 * blocks that share a parent, in one change and one undo step, and puts them in one run of the
 * stacking order; `board.block.ungroup` removes one level and keeps every member where it is;
 * moving and resizing a group reach its members; the group's box follows its members
 * after every change; a group left with one member dissolves; and what cannot be grouped is
 * refused by name, leaving the board as it was. The group commands are the groups plugin's
 * (@notorious/plugin-groups), handed to the server as the app's board worker hands them
 * (ADR-0392); fitting a group to its members after every change is the core's.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, present } from "#test-kit";
import { Board, drawOrder, MAX_GROUP_DEPTH } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "@notorious/collaboration-server";
import { settle, SimulatedClock } from "@notorious/collaboration-server/testing";
import { createRegistry } from "@notorious/commands";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A call that adds sticky `id` at `x`, `y`, inside `parent` when given.
 */
function sticky(id: string, x: number, y: number, parent?: string): CommandCall {
  const block = { id, kind: "sticky", x, y, w: 200, h: 200, ...(parent ? { parent } : {}) };
  return { command: "board.block.add", input: { block } };
}

/**
 * A call that groups `blocks`, as group `id` when given.
 */
function group(blocks: readonly string[], id?: string): CommandCall {
  return { command: "board.block.group", input: { blocks, ...(id ? { id } : {}) } };
}

/**
 * A call that ungroups `groups`.
 */
function ungroup(groups: readonly string[]): CommandCall {
  return { command: "board.block.ungroup", input: { groups } };
}

/**
 * A server with one board and a person and an agent subscribed to it.
 */
async function setup() {
  // A person and an agent, each connected and subscribed before anything is sent.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock, registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  const actor = server.openBoard(BOARD, Board.create());
  const clients: CollaborationClient[] = [];
  for (const name of ["Sam", "Agent 1"]) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind: name === "Sam" ? "person" : "agent", name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    clients.push(client);
  }
  // Each request is sent, batched and answered before the next; a new change starts each time.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    const answer = await request;
    clock.advance(EDITING_IDLE_MS + 1);
    return answer;
  };
  const board = () => actor.board;
  return {
    board,
    person: present(clients[0], "person"),
    agent: present(clients[1], "agent"),
    send,
    clock,
  };
}

/**
 * Each block's place as `id x y w h`, for comparing a board before and after.
 */
function places(board: Board, ids: readonly string[]): string[] {
  return ids.map((id) => {
    const block = board.block(id);
    return block === undefined ? `${id} gone` : `${id} ${block.x} ${block.y} ${block.w} ${block.h}`;
  });
}

/**
 * The board's blocks from the bottom up.
 */
function stacked(board: Board): string[] {
  return drawOrder([...board.blocks().values()]);
}

Deno.test("group command: two stickies become one group's members, one undo step", async () => {
  const { board, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [sticky("a", 0, 0), sticky("b", 400, 100)]));
  const done = await send(agent.run(BOARD, [group(["a", "b"], "g")]));
  assert(done.type === "done", JSON.stringify(done));
  assertEquals(done.created, ["g"]);
  assertEquals(board().block("g")?.kind, "group");
  assertEquals(places(board(), ["g"]), ["g 0 0 600 300"]);
  assertEquals([board().parentOf("a"), board().parentOf("b")], ["g", "g"]);
  // The group stacks directly above its members.
  assertEquals(stacked(board()), ["a", "b", "g"]);
  clock.advance(BATCH_MS);
  await settle();
  assertEquals(person.replica(BOARD)?.parentOf("b"), "g", "every replica sees the group");
  await send(agent.history(BOARD, "undo"));
  assertEquals([board().hasBlock("g"), board().parentOf("a")], [false, null]);
  await send(agent.history(BOARD, "redo"));
  assertEquals(board().parentOf("a"), "g");
});

Deno.test("group command: moving the group moves every member by the same offset, as one step", async () => {
  const { board, agent, send } = await setup();
  await send(agent.run(BOARD, [sticky("a", 0, 0), sticky("b", 400, 100)]));
  await send(agent.run(BOARD, [group(["a", "b"], "g")]));
  await send(
    agent.run(BOARD, [{ command: "board.block.move", input: { id: "g", x: 50, y: -30 } }]),
  );
  assertEquals(places(board(), ["a", "b", "g"]), [
    "a 50 -30 200 200",
    "b 450 70 200 200",
    "g 50 -30 600 300",
  ]);
  await send(agent.history(BOARD, "undo"));
  assertEquals(places(board(), ["a", "b", "g"]), [
    "a 0 0 200 200",
    "b 400 100 200 200",
    "g 0 0 600 300",
  ]);
});

Deno.test("group command: resizing the group scales its members about its corner", async () => {
  const { board, agent, send } = await setup();
  await send(agent.run(BOARD, [sticky("a", 0, 0), sticky("b", 400, 100)]));
  await send(agent.run(BOARD, [group(["a", "b"], "g")]));
  await send(
    agent.run(BOARD, [{ command: "board.block.resize", input: { id: "g", w: 1200, h: 600 } }]),
  );
  assertEquals(places(board(), ["a", "b", "g"]), [
    "a 0 0 400 400",
    "b 800 200 400 400",
    "g 0 0 1200 600",
  ]);
});

Deno.test("group command: ungroup keeps every member where it is and as it stacks", async () => {
  const { board, agent, send } = await setup();
  await send(agent.run(BOARD, [sticky("a", 0, 0), sticky("x", 100, 0), sticky("b", 400, 100)]));
  await send(agent.run(BOARD, [group(["a", "b"], "g")]));
  // The members are one run where the topmost was, so x drops under them.
  assertEquals(stacked(board()), ["x", "a", "b", "g"]);
  const before = places(board(), ["a", "b", "x"]);
  await send(agent.run(BOARD, [ungroup(["g"])]));
  assertEquals(board().hasBlock("g"), false);
  assertEquals([board().parentOf("a"), board().parentOf("b")], [null, null]);
  assertEquals(places(board(), ["a", "b", "x"]), before);
  assertEquals(stacked(board()), ["x", "a", "b"]);
  // Undo brings the group back with its own id.
  await send(agent.history(BOARD, "undo"));
  assertEquals([board().block("g")?.kind, board().parentOf("a")], ["group", "g"]);
});

Deno.test("group command: a group with another item nests, and ungroup removes one level", async () => {
  const { board, agent, send } = await setup();
  await send(agent.run(BOARD, [sticky("a", 0, 0), sticky("b", 300, 0), sticky("c", 600, 0)]));
  await send(agent.run(BOARD, [group(["a", "b"], "inner")]));
  await send(agent.run(BOARD, [group(["inner", "c"], "outer")]));
  assertEquals([board().parentOf("inner"), board().parentOf("c")], ["outer", "outer"]);
  assertEquals(places(board(), ["outer"]), ["outer 0 0 800 200"]);
  await send(agent.run(BOARD, [ungroup(["outer"])]));
  assertEquals([board().parentOf("inner"), board().parentOf("a")], [null, "inner"]);
  // Moving the inner group's member alone refits it, and nothing else.
  await send(
    agent.run(BOARD, [{ command: "board.block.move", input: { id: "a", x: -100, y: 0 } }]),
  );
  assertEquals(places(board(), ["inner"]), ["inner -100 0 600 200"]);
});

Deno.test("group command: a group left with one member dissolves in the same change", async () => {
  const { board, person, agent, send } = await setup();
  await send(agent.run(BOARD, [sticky("a", 0, 0), sticky("b", 300, 0), sticky("c", 600, 0)]));
  await send(agent.run(BOARD, [group(["a", "b", "c"], "g")]));
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "c" } }]));
  assertEquals(places(board(), ["g"]), ["g 0 0 500 200"], "the box follows the members left");
  await send(person.run(BOARD, [{ command: "board.block.remove", input: { id: "b" } }]));
  assertEquals([board().hasBlock("g"), board().parentOf("a")], [false, null]);
  // One undo brings back the member and the group around both.
  await send(person.history(BOARD, "undo"));
  assertEquals([board().parentOf("a"), board().parentOf("b")], ["g", "g"]);
  assertEquals(places(board(), ["g"]), ["g 0 0 500 200"]);
});

Deno.test("group command: what cannot be grouped is refused by name, and nothing changes", async () => {
  const { board, person, agent, send } = await setup();
  const frame = { id: "f", kind: "frame", x: 0, y: 500, w: 800, h: 400 };
  await send(person.run(BOARD, [
    sticky("a", 0, 0),
    sticky("b", 300, 0),
    { command: "board.block.add", input: { block: frame } },
    sticky("in", 100, 600, "f"),
    { command: "board.block.lock", input: { ids: ["b"] } },
  ]));
  // Each call that cannot be grouped, the refusal code it gets and the words that name why.
  const cases: [CommandCall, string, string][] = [
    [group(["a", "in"]), "invalid", "different frames"],
    [group(["a", "f"]), "invalid", "frames can't be grouped"],
    [group(["a", "b"]), "locked_block", "unlock items before grouping"],
    [group(["a", "nowhere"]), "missing", "nowhere"],
    [group(["a", "a"]), "invalid", ""],
  ];
  for (const [call, code, words] of cases) {
    const refused = await send(agent.run(BOARD, [call]));
    assert(refused.type === "refused", JSON.stringify(call));
    assertEquals(refused.code, code, JSON.stringify(call));
    assert(refused.message.toLowerCase().includes(words), refused.message);
  }
  const notGroup = await send(agent.run(BOARD, [ungroup(["a"])]));
  assert(notGroup.type === "refused" && notGroup.code === "bad_block", JSON.stringify(notGroup));
  assertEquals([...board().blocks().values()].some((block) => block.kind === "group"), false);
});

Deno.test("group command: blocks inside one frame group inside it, and a frame never joins a group", async () => {
  const { board, agent, send } = await setup();
  const frame = { id: "f", kind: "frame", x: 0, y: 0, w: 800, h: 400 };
  await send(agent.run(BOARD, [
    { command: "board.block.add", input: { block: frame } },
    sticky("a", 20, 20, "f"),
    sticky("b", 300, 20, "f"),
  ]));
  await send(agent.run(BOARD, [group(["a", "b"], "g")]));
  assertEquals(board().parentOf("g"), "f");
  const frameIn = await send(agent.run(BOARD, [
    { command: "board.block.add", input: { block: { ...frame, id: "f2", parent: "g" } } },
  ]));
  assert(frameIn.type === "refused" && frameIn.message.includes("member of a group"));
});

Deno.test("adversarial: groups nest at most 32 deep, and hostile ids stay text", async () => {
  const { board, agent, send } = await setup();
  await send(agent.run(BOARD, [sticky("a", 0, 0), sticky("b", 300, 0)]));
  let inside = "a";
  for (let level = 1; level <= MAX_GROUP_DEPTH; level++) {
    const other = `s${level}`;
    await send(agent.run(BOARD, [sticky(other, 0, 300 * level)]));
    const made = await send(agent.run(BOARD, [group([inside, other], `g${level}`)]));
    assert(made.type === "done", `level ${level}: ${JSON.stringify(made)}`);
    inside = `g${level}`;
  }
  const deeper = await send(agent.run(BOARD, [group([inside, "b"], "too-deep")]));
  assert(deeper.type === "refused", JSON.stringify(deeper));
  assert(deeper.message.includes(`${MAX_GROUP_DEPTH} deep`), deeper.message);
  // Prototype words as a group's id are ids like any other.
  const before = Object.getOwnPropertyNames(Object.prototype).join();
  await send(agent.run(BOARD, [ungroup([inside])]));
  for (const id of ["constructor", "__proto__", "toString"]) {
    const done = await send(agent.run(BOARD, [group([`g${MAX_GROUP_DEPTH - 1}`, "b"], id)]));
    assert(done.type === "done", JSON.stringify(done));
    assertEquals(board().block(id)?.kind, "group");
    await send(agent.run(BOARD, [ungroup([id])]));
  }
  assertEquals(Object.getOwnPropertyNames(Object.prototype).join(), before);
  const markup = await send(agent.run(BOARD, [group(["a", "b"], "<script>")]));
  assert(markup.type === "refused" && markup.code === "invalid", JSON.stringify(markup));
});

Deno.test("adversarial: 5,000 members group in one change, and their box is fitted once", async () => {
  const { board, agent, send } = await setup();
  const ids = Array.from({ length: 5_000 }, (_, index) => `m${index}`);
  const adds = ids.map((id, index) =>
    sticky(id, (index % 100) * 210, Math.floor(index / 100) * 210)
  );
  for (let start = 0; start < adds.length; start += 500) {
    const added = await send(agent.run(BOARD, adds.slice(start, start + 500)));
    assert(added.type === "done", JSON.stringify(added).slice(0, 300));
  }
  const started = performance.now();
  const done = await send(agent.run(BOARD, [group(ids, "big")]));
  const took = performance.now() - started;
  assert(done.type === "done", JSON.stringify(done).slice(0, 200));
  assertEquals(board().childrenOf("big").length, 5_000);
  assertEquals(places(board(), ["big"]), ["big 0 0 20990 10490"]);
  assertFasterThan(took, 5_000, `grouping 5,000 took ${took} ms`);
  const tooMany = await send(agent.run(BOARD, [group([...ids, "extra"])]));
  assert(tooMany.type === "refused", "past 5,000 is refused by schema");
});

Deno.test("realistic: a group stacks as one run; a turned member counts by its turned box", async () => {
  const { board, agent, send } = await setup();
  await send(agent.run(BOARD, [sticky("a", 0, 0), sticky("b", 300, 0), sticky("top", 100, 50)]));
  await send(agent.run(BOARD, [group(["a", "b"], "g")]));
  // Arranging a group is the arranging plugin's, tested in apps/desktop/tests/arrangeCommand.test.ts.
  assertEquals(stacked(board()), ["a", "b", "g", "top"]);
  const turned = { id: "s", kind: "textBlock", x: 0, y: 400, w: 200, h: 100, rotation: 90 };
  await send(agent.run(BOARD, [{ command: "board.block.add", input: { block: turned } }]));
  await send(agent.run(BOARD, [group(["s", "top"], "turned")]));
  // The text block turned a quarter is 100 wide and 200 tall about its middle, at 50, 350.
  assertEquals(places(board(), ["turned"]), ["turned 50 50 250 500"]);
});
