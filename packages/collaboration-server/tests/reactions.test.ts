/**
 * @module
 * Reactions through the board actor (#232, ADR-0184): a person and an agent each react with
 * `board.block.react` and the board names them from the session, never from the call; each takes
 * back only their own; a locked block takes a reaction; undo and redo move only the writer's own
 * reaction; an emoji that is not one grapheme, a missing block and a spoofed author are refused
 * before they reach the board; more than twenty emoji on one block are refused by name. Hostile:
 * a block named like an inherited property takes a reaction as any other, and `Object.prototype`
 * is untouched.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present } from "#test-kit";
import { Board } from "@notorious/model";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000RCT";
const THUMBS_UP = "\u{1F44D}";
const HEART = "\u2764\uFE0F";
const FAMILY = "\u{1F468}‍\u{1F469}‍\u{1F467}";

/**
 * A server with one board, the person Ana and the agent Scout subscribed, and stickies s1 and
 * constructor on it.
 */
async function setup() {
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
  const actor = server.openBoard(BOARD, Board.create());
  // Each client says hello and subscribes before the next connects.
  const clients: CollaborationClient[] = [];
  for (const [kind, name] of [["person", "Ana"], ["agent", "Scout"]] as const) {
    const [serverEnd, clientEnd] = inProcessPair();
    server.connect(serverEnd);
    const client = new CollaborationClient(clientEnd);
    const hello = client.hello({ kind, name });
    await settle();
    await hello;
    const subscribed = client.subscribe(BOARD);
    await settle();
    await subscribed;
    clients.push(client);
  }
  // A request is sent, batched and answered before the next.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    clock.advance(EDITING_IDLE_MS + 1);
    return await request;
  };
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  const made = await send(person.run(
    BOARD,
    ["s1", "constructor"].map((id) => ({
      command: "board.block.add",
      input: { block: { id, kind: "sticky", x: 0, y: 0, w: 200, h: 200 } },
    })),
  ));
  assert(made.type === "done", JSON.stringify(made));
  return { actor, person, agent, send };
}

/**
 * A call that turns `emoji` on or off for block `id`.
 */
function react(
  id: string,
  emoji: string,
  on: boolean,
  more: Record<string, unknown> = {},
): CommandCall {
  return { command: "board.block.react", input: { id, emoji, on, ...more } };
}

/**
 * Who reacted with `emoji` on block `id`, as `kind:name`.
 */
function whoReacted(actor: { board: Board | null }, id: string, emoji: string): string[] {
  const found = actor.board?.block(id)?.reactions?.find((one) => one.emoji === emoji);
  return (found?.by ?? []).map((who) => `${who.kind}:${who.name}`);
}

Deno.test("reactions: a person and an agent react, named from the session", async () => {
  const { actor, person, agent, send } = await setup();
  const first = await send(person.run(BOARD, [react("s1", THUMBS_UP, true)]));
  assert(first.type === "done" && first.seq !== null, JSON.stringify(first));
  await send(agent.run(BOARD, [react("s1", THUMBS_UP, true), react("s1", FAMILY, true)]));
  assertEquals(whoReacted(actor, "s1", THUMBS_UP), ["agent:Scout", "person:Ana"]);
  assertEquals(whoReacted(actor, "s1", FAMILY), ["agent:Scout"]);
  const again = await send(person.run(BOARD, [react("s1", THUMBS_UP, true)]));
  assert(again.type === "done" && again.history?.undo === first.history?.undo, "no step");
  assertEquals(whoReacted(actor, "s1", THUMBS_UP), ["agent:Scout", "person:Ana"]);
});

Deno.test("reactions: each takes back only their own", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [react("s1", THUMBS_UP, true)]));
  await send(agent.run(BOARD, [react("s1", THUMBS_UP, true)]));
  await send(agent.run(BOARD, [react("s1", THUMBS_UP, false)]));
  assertEquals(whoReacted(actor, "s1", THUMBS_UP), ["person:Ana"]);
  const nothing = await send(agent.run(BOARD, [react("s1", THUMBS_UP, false)]));
  assert(nothing.type === "done", JSON.stringify(nothing));
  assertEquals(whoReacted(actor, "s1", THUMBS_UP), ["person:Ana"]);
});

Deno.test("reactions: a spoofed author is refused, and no reaction is made", async () => {
  const { actor, agent, send } = await setup();
  for (const extra of [{ by: "Ana" }, { reactor: { kind: "person", name: "Ana" } }]) {
    const refused = await send(agent.run(BOARD, [react("s1", THUMBS_UP, true, extra)]));
    assert(refused.type === "refused", JSON.stringify(refused));
  }
  assertEquals(actor.board?.block("s1")?.reactions, undefined);
});

Deno.test("reactions: a locked block takes a reaction", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["s1"] } }]));
  const done = await send(agent.run(BOARD, [react("s1", HEART, true)]));
  assert(done.type === "done" && done.seq !== null, JSON.stringify(done));
  assertEquals(whoReacted(actor, "s1", HEART), ["agent:Scout"]);
  const moved = await send(agent.run(BOARD, [{
    command: "board.block.move",
    input: { id: "s1", x: 10, y: 0 },
  }]));
  assert(moved.type === "refused" && moved.code === "locked_block", JSON.stringify(moved));
});

Deno.test("reactions: undo and redo move only the writer's own reaction", async () => {
  const { actor, person, agent, send } = await setup();
  await send(person.run(BOARD, [react("s1", THUMBS_UP, true)]));
  await send(agent.run(BOARD, [react("s1", THUMBS_UP, true)]));
  await send(person.history(BOARD, "undo"));
  assertEquals(
    whoReacted(actor, "s1", THUMBS_UP),
    ["agent:Scout"],
    "Ana's taken back, Scout's kept",
  );
  await send(person.history(BOARD, "redo"));
  assertEquals(whoReacted(actor, "s1", THUMBS_UP), ["agent:Scout", "person:Ana"]);
});

Deno.test("reactions: a bad emoji, a missing block and the twenty-first emoji are refused", async () => {
  const { actor, person, send } = await setup();
  for (const emoji of ["", "ab", "\u{1F44D}\u{1F44D}", "<b>", " ", "​", "1"]) {
    const refused = await send(person.run(BOARD, [react("s1", emoji, true)]));
    assert(refused.type === "refused", `${JSON.stringify(emoji)} ${JSON.stringify(refused)}`);
  }
  const missing = await send(person.run(BOARD, [react("nowhere", THUMBS_UP, true)]));
  assert(missing.type === "refused", JSON.stringify(missing));
  const twenty = Array.from({ length: 20 }, (_, at) => String.fromCodePoint(0x1F400 + at));
  const filled = await send(person.run(BOARD, twenty.map((emoji) => react("s1", emoji, true))));
  assert(filled.type === "done", JSON.stringify(filled));
  const over = await send(person.run(BOARD, [react("s1", THUMBS_UP, true)]));
  assert(over.type === "refused", JSON.stringify(over));
  assertEquals(actor.board?.block("s1")?.reactions?.length, 20);
});

Deno.test("reactions: hostile: a block named like an inherited property takes one", async () => {
  await expectPrototypeUntouched(async () => {
    const { actor, person, send } = await setup();
    const done = await send(person.run(BOARD, [react("constructor", THUMBS_UP, true)]));
    assert(done.type === "done", JSON.stringify(done));
    assertEquals(whoReacted(actor, "constructor", THUMBS_UP), ["person:Ana"]);
  });
});
