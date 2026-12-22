/**
 * @module
 * `board.clipboard.paste` through the board actor (#193): text, HTML or an address from another
 * app becomes one note as one change, named in `created`, the same for a person and an agent,
 * taken back by one undo; long text arrives whole; text of nothing but spaces changes nothing;
 * too much text, a broken character and hostile markup are refused or read as text.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { TOO_MUCH_TEXT } from "@notorious/commands";
import type { CommandCall } from "@notorious/protocol";
import {
  BATCH_MS,
  CollaborationClient,
  CollaborationServer,
  EDITING_IDLE_MS,
  inProcessPair,
} from "../module.ts";
import { settle, SimulatedClock } from "./simulatedClock.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A server with one board holding a frame, and a person and an agent on it.
 */
async function setup() {
  // One board on one server; a person and an agent each say hello and follow it.
  const clock = new SimulatedClock();
  const server = new CollaborationServer({ clock });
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
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  // The board starts with one frame.
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [{
    command: "board.block.add",
    input: { block: { id: "f1", kind: "frame", x: 0, y: 0, w: 1000, h: 800, title: "Plan" } },
  }]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send };
}

/**
 * The call that pastes `content` centered on `at`.
 */
function paste(content: Record<string, unknown>, at = { x: 3000, y: 3000 }): CommandCall {
  return { command: "board.clipboard.paste", input: { ...content, at } };
}

Deno.test("clipboard paste: one note as one change, the same for a person and an agent", async () => {
  const { actor, person, agent, send } = await setup();
  const text = "# Plan\r\n\r\nBook flights\r\n";
  const mine = await send(person.run(BOARD, [paste({ text })]));
  const theirs = await send(agent.run(BOARD, [paste({ text }, { x: 5000, y: 5000 })]));
  assert(mine.type === "done" && theirs.type === "done");
  const [first, second] = [present(mine.created?.[0]), present(theirs.created?.[0])];
  const note = present(actor.board.block(first));
  const same = present(actor.board.block(second));
  assertEquals([note.kind, note.title, note.text], ["note", "Plan", "Book flights"]);
  assertEquals([same.kind, same.title, same.text], [note.kind, note.title, note.text]);
  assertEquals([note.x, note.y, note.w, note.h, note.parent], [2840, 2910, 320, 180, null]);
  // Undo takes the note away in one step.
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.block(first), undefined);
});

Deno.test("clipboard paste: HTML, an address, a frame under the point, long text", async () => {
  const { actor, agent, send } = await setup();
  const html = await send(agent.run(BOARD, [
    paste({ html: "<h1>Plan</h1><ul><li>a</li></ul><script>x()</script>" }, { x: 500, y: 400 }),
  ]));
  assert(html.type === "done");
  const note = present(actor.board.block(present(html.created?.[0])));
  assertEquals([note.text, note.parent], ["# Plan\n\n- a", "f1"]);
  const url = await send(agent.run(BOARD, [paste({ text: "https://аpple.com/x" })]));
  assert(url.type === "done");
  // A lone address is a link card (#181, ADR-0120), its look-alike host kept in ASCII.
  const link = present(actor.board.block(present(url.created?.[0])));
  assertEquals([link.kind, link.title, link.href], ["linkCard", "", "https://xn--pple-43d.com/x"]);
  // Pasted as it is, it stays a note holding the text exactly as it came.
  const plain = await send(agent.run(BOARD, [paste({ text: "https://аpple.com/x", asIs: true })]));
  assert(plain.type === "done");
  const kept = present(actor.board.block(present(plain.created?.[0])));
  assertEquals([kept.kind, kept.title, kept.text, kept.href], [
    "note",
    "",
    "https://аpple.com/x",
    undefined,
  ]);
  const long = "line\n".repeat(60_000).trimEnd();
  const big = await send(agent.run(BOARD, [paste({ text: long })]));
  assert(big.type === "done", big.type === "refused" ? big.message : "");
  assertEquals(actor.board.block(present(big.created?.[0]))?.text, long);
});

Deno.test("clipboard paste: nothing, too much, broken and hostile input", async () => {
  const { actor, agent, send } = await setup();
  const before = actor.board.blocks().size;
  const blank = await send(agent.run(BOARD, [paste({ text: " \r\n\t" })]));
  assertEquals(blank.type === "done" ? blank.created ?? [] : blank.type, []);
  const tooMuch = await send(agent.run(BOARD, [paste({ text: "x".repeat(1_000_001) })]));
  assert(tooMuch.type === "refused");
  assertEquals([tooMuch.code, tooMuch.message.includes(TOO_MUCH_TEXT)], ["too_large", true]);
  const broken = await send(agent.run(BOARD, [paste({ text: "a\uD800" })]));
  assertEquals(broken.type, "refused");
  const two = await send(agent.run(BOARD, [paste({ text: "a", url: "https://example.com" })]));
  assertEquals(two.type, "refused");
  assertEquals(actor.board.blocks().size, before, "nothing changed");
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const done = await send(agent.run(BOARD, [paste({ text: word })]));
      assert(done.type === "done");
      assertEquals(actor.board.block(present(done.created?.[0]))?.text, word);
    }
  });
});

Deno.test("clipboard paste: cells as stickies in one change, undone in one step (#194)", async () => {
  const { actor, person, agent, send } = await setup();
  const before = actor.board.blocks().size;
  const table = [["Flights", "£300"], ["Hotel", ""], ["Train", "£80"]];
  const done = await send(person.run(BOARD, [paste({ table })]));
  assert(done.type === "done");
  const created = present(done.created);
  assertEquals(created.length, 5, "the empty cell makes nothing");
  const stickies = created.map((id) => present(actor.board.block(id)));
  assertEquals(stickies.map((block) => block.kind), Array(5).fill("sticky"));
  assertEquals(new Set(stickies.map((block) => block.x)).size, 2, "two columns");
  assertEquals(new Set(stickies.map((block) => block.y)).size, 3, "three rows");
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.blocks().size, before, "one undo takes them all");
  // The same cells as text, and lines as stickies, for an agent.
  const text = await send(agent.run(BOARD, [paste({ table, as: "text" })]));
  assert(text.type === "done");
  assertEquals(
    actor.board.block(present(text.created?.[0]))?.text,
    "| Flights | £300 |\n| --- | --- |\n| Hotel |  |\n| Train | £80 |",
  );
  const lines = await send(agent.run(BOARD, [paste({ text: "a\nb\nc\nd", as: "lines" })]));
  assertEquals(lines.type === "done" ? lines.created?.length : lines.type, 4);
  // Past the limits nothing changes.
  const wide = Array.from({ length: 2 }, () => Array.from({ length: 101 }, () => "x"));
  const refused = await send(agent.run(BOARD, [paste({ table: wide })]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "too_large");
});

Deno.test("clipboard paste: Bulk mode's lines in a color and size, one change, one undo (#655)", async () => {
  const { actor, person, agent, send } = await setup();
  const before = actor.board.blocks().size;
  const sticky = { color: "pink", size: "M" };
  const done = await send(person.run(BOARD, [paste({ text: "a\n\nb\nc", as: "lines", sticky })]));
  assert(done.type === "done");
  const made = present(done.created).map((id) => present(actor.board.block(id)));
  assertEquals(made.map((block) => [block.text, block.w, block.style?.fill]), [
    ["a", 300, "pink"],
    ["b", 300, "pink"],
    ["c", 300, "pink"],
  ]);
  await send(person.history(BOARD, "undo"));
  assertEquals(actor.board.blocks().size, before, "one undo takes them all");
  // A color on one note, a color that is no sticky's, and 5,001 lines change nothing.
  for (
    const content of [
      { text: "a", sticky },
      { text: "a\nb", as: "lines", sticky: { color: "constructor" } },
      { text: Array.from({ length: 5_001 }, (_, line) => `${line}`).join("\n"), as: "lines" },
    ]
  ) {
    const refused = await send(agent.run(BOARD, [paste(content)]));
    assertEquals(refused.type, "refused", JSON.stringify(content).slice(0, 60));
  }
  assertEquals(actor.board.blocks().size, before, "nothing changed");
});
