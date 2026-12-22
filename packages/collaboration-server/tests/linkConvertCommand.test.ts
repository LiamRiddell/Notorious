/**
 * @module
 * A link card's view through the board actor (#182, ADR-0270): `board.link.convert` shows video
 * link cards as embeds, 16:9 with their width, left and top kept, many as one change and one undo
 * step, and gives them back as plain cards; a card already in the view changes nothing; a card
 * whose address is no listed video, a block of another kind, a missing block and hostile input are
 * refused by name and leave the board whole; a card locked in place refuses it; a resize of an
 * embed keeps its 16:9 whatever height is asked for.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { Board, LINK_CARD_PICTURE_HEIGHT } from "@notorious/model";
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

const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

/**
 * A server with one board, a person and an agent subscribed, two video cards a and b, a page
 * card p and a sticky s.
 */
async function setup() {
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
  // Each request is sent, batched and answered before the next.
  const send = async <T>(request: Promise<T>): Promise<T> => {
    await settle();
    clock.advance(BATCH_MS);
    await settle();
    return await request;
  };
  // Two video cards of different widths, a page card and a sticky, all added by the person.
  const person = present(clients[0], "person");
  const agent = present(clients[1], "agent");
  await send(person.run(BOARD, [
    add({ id: "a", kind: "linkCard", x: 10, y: 20, w: 320, h: 80, href: VIDEO }),
    add({
      id: "b",
      kind: "linkCard",
      x: 500,
      y: 20,
      w: 480,
      h: 80,
      href: "https://vimeo.com/76979871",
    }),
    add({ id: "p", kind: "linkCard", x: 0, y: 400, w: 320, h: 80, href: "https://example.com/" }),
    add({ id: "s", kind: "sticky", x: 0, y: 800, w: 200, h: 200 }),
  ]));
  clock.advance(EDITING_IDLE_MS + 1);
  return { actor, person, agent, send, clock };
}

/**
 * A call that adds a block.
 */
function add(block: Record<string, unknown>): CommandCall {
  return { command: "board.block.add", input: { block } };
}

/**
 * A call that shows link cards in a view.
 */
function convert(ids: readonly unknown[], view: unknown): CommandCall {
  return { command: "board.link.convert", input: { ids, view } };
}

/**
 * Block `id`'s place, size and stored view as the board reads them.
 */
function box(board: Board | undefined, id: string): unknown[] {
  const block = board?.block(id);
  return [block?.x, block?.y, block?.w, block?.h, block?.style.linkView];
}

Deno.test("link convert: videos become 16:9 embeds, one change and one undo", async () => {
  const { actor, person, send } = await setup();
  const done = await send(person.run(BOARD, [convert(["a", "b"], "embed")]));
  assert(done.type === "done" && done.seq !== null);
  assertEquals(box(actor.board, "a"), [10, 20, 320, 180, "embed"]);
  assertEquals(box(actor.board, "b"), [500, 20, 480, 270, "embed"]);
  assertEquals(actor.board?.block("a")?.href, VIDEO, "its address is kept");
  await send(person.history(BOARD, "undo"));
  assertEquals(box(actor.board, "a"), [10, 20, 320, 80, undefined]);
  assertEquals(box(actor.board, "b"), [500, 20, 480, 80, undefined]);
  await send(person.history(BOARD, "redo"));
  assertEquals(box(actor.board, "a"), [10, 20, 320, 180, "embed"]);
});

Deno.test("link convert: back to a card takes the view and the extra height away", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [convert(["a"], "embed")]));
  const back = await send(person.run(BOARD, [convert(["a"], "card")]));
  assert(back.type === "done" && back.seq !== null);
  // A video's card goes back to the height a new one has, room for its thumbnail (#1947).
  assertEquals(box(actor.board, "a"), [10, 20, 320, LINK_CARD_PICTURE_HEIGHT, undefined]);
  // Undo returns the embed.
  await send(person.history(BOARD, "undo"));
  assertEquals(box(actor.board, "a"), [10, 20, 320, 180, "embed"]);
});

Deno.test("link convert: a card already in the view changes nothing", async () => {
  const { person, send } = await setup();
  const plain = await send(person.run(BOARD, [convert(["a"], "card")]));
  assert(plain.type === "done");
  assertEquals(plain.seq, null, "a plain card shown as a card");
  await send(person.run(BOARD, [convert(["a"], "embed")]));
  const again = await send(person.run(BOARD, [convert(["a"], "embed")]));
  assert(again.type === "done");
  assertEquals(again.seq, null, "an embed shown as an embed");
});

Deno.test("link convert: a page, another kind and a missing block are refused whole", async () => {
  const { actor, agent, send } = await setup();
  const page = await send(agent.run(BOARD, [convert(["a", "p"], "embed")]));
  assert(page.type === "refused");
  assertEquals(page.code, "bad_block");
  assert(page.message.includes("not a YouTube, Vimeo or Loom video"), page.message);
  assertEquals(box(actor.board, "a"), [10, 20, 320, 80, undefined], "refused whole");
  const sticky = await send(agent.run(BOARD, [convert(["a", "s"], "embed")]));
  assert(sticky.type === "refused");
  assertEquals(sticky.code, "bad_block");
  assert(sticky.message.includes("not a link card"), sticky.message);
  const missing = await send(agent.run(BOARD, [convert(["gone"], "embed")]));
  assert(missing.type === "refused");
  assertEquals(missing.code, "missing");
  // A page card can still be shown as a card.
  const fine = await send(agent.run(BOARD, [convert(["p"], "card")]));
  assert(fine.type === "done");
});

Deno.test("link convert: hostile ids and views are refused by name", async () => {
  const { actor, agent, send } = await setup();
  const hostile: [unknown[], unknown][] = [
    [["a"], "Embed"],
    [["a"], "player"],
    [["a"], 1],
    [["a"], null],
    [["a"], "x".repeat(10 * 1024 * 1024)],
    [[], "embed"],
    [[1], "embed"],
    [["a", "a"], "embed"],
    ...PROTOTYPE_WORDS.map((word): [unknown[], unknown] => [[word], "embed"]),
    ...PROTOTYPE_WORDS.map((word): [unknown[], unknown] => [["a"], word]),
  ];
  for (const [ids, view] of hostile) {
    const refused = await send(agent.run(BOARD, [convert(ids, view)]));
    assert(
      refused.type === "refused",
      `${JSON.stringify(ids).slice(0, 40)} ${String(view).slice(0, 20)}`,
    );
  }
  assertEquals(box(actor.board, "a"), [10, 20, 320, 80, undefined]);
  assertEquals(Object.hasOwn(Object.prototype, "linkView"), false);
});

Deno.test("link convert: a card locked in place refuses it, naming who locked it", async () => {
  const { actor, person, agent, send, clock } = await setup();
  await send(person.run(BOARD, [{ command: "board.block.lock", input: { ids: ["a"] } }]));
  clock.advance(EDITING_IDLE_MS + 1);
  const refused = await send(agent.run(BOARD, [convert(["a", "b"], "embed")]));
  assert(refused.type === "refused");
  assertEquals(refused.code, "locked_block");
  assert(refused.message.includes("Sam"), refused.message);
  assertEquals(box(actor.board, "b"), [500, 20, 480, 80, undefined], "refused whole");
});

Deno.test("link convert: resizing an embed keeps 16:9, whatever height is asked for", async () => {
  const { actor, person, send } = await setup();
  await send(person.run(BOARD, [convert(["a"], "embed")]));
  const resize = (id: string, w: number, h: number): CommandCall => ({
    command: "board.block.resize",
    input: { id, w, h },
  });
  await send(person.run(BOARD, [resize("a", 640, 10)]));
  assertEquals(box(actor.board, "a"), [10, 20, 640, 360, "embed"]);
  // A plain card is resized as asked.
  await send(person.run(BOARD, [resize("p", 400, 120)]));
  assertEquals(
    [actor.board?.block("p")?.w, actor.board?.block("p")?.h],
    [400, 120],
  );
});
