/**
 * @module
 * Every call an agent makes is charged, and what it follows is bounded (#792, #793): a read sent
 * again with an id the gateway already answered takes a call from the budget, as only a write's
 * retry is answered from memory; a subscribe takes a call too, a session follows at most
 * `MAX_SUBSCRIPTIONS` resources, and a block link it follows hears of a batch that touched one of
 * its blocks (`linkTouched`). Boundary: the cap exactly, the same address again, a batch whose
 * blocks are not known. Hostile: prototype words as block ids, twenty thousand subscribes, a
 * block link on another board.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { fieldsOf, number, read, text } from "@notorious/validation";
import {
  AgentSession,
  boardUri,
  type Budget,
  linkTouched,
  MAX_SUBSCRIPTIONS,
  McpGateway,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000XYZ";

/**
 * The link to `blocks` on `board`, as Copy link writes it.
 */
function link(blocks: readonly string[], board = BOARD): string {
  return `${boardUri(board)}/blocks/${blocks.join(",")}`;
}

Deno.test("link touched: a batch that touched one of the link's blocks", () => {
  assert(linkTouched(link(["a", "b"]), BOARD, ["b"]));
  assert(linkTouched(link(["a"]), BOARD, ["z", "a"]));
  assertEquals(linkTouched(link(["a", "b"]), BOARD, ["c"]), false);
});

Deno.test("link touched: boundary: blocks not known, another board, an address that is no link", () => {
  assert(linkTouched(link(["a"]), BOARD, []), "a batch whose blocks are not known");
  assertEquals(linkTouched(link(["a"], OTHER), BOARD, ["a"]), false);
  assertEquals(linkTouched(boardUri(BOARD), BOARD, []), false);
  assertEquals(linkTouched(boardUri(BOARD, "activity"), BOARD, ["a"]), false);
  assertEquals(linkTouched(`${boardUri(BOARD)}/blocks/`, BOARD, []), false);
  assertEquals(linkTouched(`${link(["a"])} `, BOARD, ["a"]), false, "with space around it");
});

Deno.test("link touched: hostile: prototype words, a separator in an id, an oversized link", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assert(linkTouched(link([word]), BOARD, [word]), word);
      assertEquals(linkTouched(link(["a"]), BOARD, [word]), false, word);
    }
  });
  // A block named "a,b" is not the two blocks a and b.
  assertEquals(linkTouched(link(["a", "b"]), BOARD, ["a,b"]), false);
  const many = Array.from({ length: 101 }, (_, index) => `b${index}`);
  assertEquals(linkTouched(link(many), BOARD, ["b0"]), false, "past 100 ids it is no link");
});

/**
 * The type and id of what a connection sends, read as the fake board needs them.
 */
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A board that welcomes and subscribes every connection, answers every run as done, and sends
 * a batch touching `blocks` to every connection when `push` is called.
 */
function fakeBoard() {
  const servers: Transport[] = [];
  const connect = (): Transport => {
    const [server, client] = inProcessPair();
    servers.push(server);
    server.onMessage((raw) => {
      // A hello is welcomed, a subscribe answered with an empty board, a run answered as done.
      const { type, id } = read(SENT, raw);
      if (type === "hello") {
        server.send({ type: "welcome", id, peer: { kind: "agent", name: "a", session: "s1" } });
      } else if (type === "subscribe") {
        const state = new Uint8Array();
        server.send({
          type: "subscribed",
          id,
          board: BOARD,
          seq: 0,
          state,
          locks: [],
          presence: [],
        });
      } else {
        server.send({ type: "done", id, seq: 1, locks: [] });
      }
    });
    return client;
  };
  const push = (seq: number, blocks: string[]) => {
    const commits = [{ session: "s9", id: 1, seq, blocks, note: null }];
    for (const server of servers) {
      server.send({ type: "changes", board: BOARD, seq, update: new Uint8Array(), commits });
    }
  };
  return { connect, push };
}

/**
 * A gateway on the fake board with `budget` and a clock that never moves, a writing agent's
 * session, and the notifications it is sent.
 */
function setUp(budget: Budget) {
  const board = fakeBoard();
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: board.connect,
    budget,
    now: () => 1_000,
  });
  const start = { id: 0, method: "initialize", params: {} };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  const sent: unknown[] = [];
  gateway.attach(session, (message) => sent.push(message));
  const ask = (id: number, method: string, params: Record<string, unknown>) =>
    gateway.handle(session, { kind: "request", request: { id, method, params } });
  return { board, gateway, session, sent, ask };
}

/**
 * A batch adding note `id` to the board.
 */
function batch(id: string) {
  const block = { id, kind: "note", x: 0, y: 0, w: 320, h: 120 };
  return { board: BOARD, commands: [{ command: "board.block.add", input: { block } }] };
}

/**
 * Whether a response refused the call for the budget.
 */
function limited(response: unknown): boolean {
  return /rate_limited|too many calls/.test(JSON.stringify(response));
}

Deno.test("call budget: a read sent again with a used id is charged (#792)", async () => {
  const { gateway, ask } = setUp({ burst: 2, perSecond: 0.001 });
  assertEquals(
    limited(await ask(1, "tools/call", { name: "board_batch", arguments: batch("n1") })),
    false,
  );
  const answers = [];
  for (let index = 0; index < 50; index++) {
    answers.push(limited(await ask(1, "tools/call", { name: "board_list", arguments: {} })));
  }
  assertEquals(answers.filter((refused) => !refused).length, 1, "one call was left in the burst");
  await gateway.closeAll();
});

Deno.test("call budget: a write's retry is still answered from memory, free", async () => {
  const { gateway, ask } = setUp({ burst: 1, perSecond: 0.001 });
  const first = await ask(7, "tools/call", { name: "board_batch", arguments: batch("n1") });
  assertEquals(limited(first), false);
  for (let index = 0; index < 5; index++) {
    const again = await ask(7, "tools/call", { name: "board_batch", arguments: batch("n1") });
    assertEquals(again, first, "the first answer, not a refusal");
  }
  assert(limited(await ask(8, "tools/call", { name: "board_batch", arguments: batch("n2") })));
  await gateway.closeAll();
});

Deno.test("subscriptions: a subscribe takes a call from the budget (#793)", async () => {
  const { gateway, session, ask } = setUp({ burst: 2, perSecond: 0.001 });
  const answers = [];
  for (let index = 0; index < 5; index++) {
    answers.push(
      limited(await ask(index + 1, "resources/subscribe", { uri: link([`b${index}`]) })),
    );
  }
  assertEquals(answers, [false, false, true, true, true]);
  assertEquals(session.subscriptions.size, 2);
  // An unsubscribe costs nothing, so an agent can always let go.
  assert("result" in (await ask(9, "resources/unsubscribe", { uri: link(["b0"]) }) ?? {}));
  await gateway.closeAll();
});

Deno.test("subscriptions: boundary: a session follows at most MAX_SUBSCRIPTIONS resources", async () => {
  const { gateway, session, ask } = setUp({ burst: 10_000, perSecond: 0.001 });
  for (let index = 0; index < MAX_SUBSCRIPTIONS; index++) {
    await ask(index + 1, "resources/subscribe", { uri: link([`b${index}`]) });
  }
  assertEquals(session.subscriptions.size, MAX_SUBSCRIPTIONS);
  const over = await ask(1_000, "resources/subscribe", { uri: link(["over"]) });
  assert(JSON.stringify(over).includes(`you follow ${MAX_SUBSCRIPTIONS} resources already`));
  // The same address again is no new one, and letting go of one makes room.
  assert("result" in (await ask(1_001, "resources/subscribe", { uri: link(["b0"]) }) ?? {}));
  await ask(1_002, "resources/unsubscribe", { uri: link(["b1"]) });
  assert("result" in (await ask(1_003, "resources/subscribe", { uri: link(["over"]) }) ?? {}));
  assertEquals(session.subscriptions.size, MAX_SUBSCRIPTIONS);
  await gateway.closeAll();
});

Deno.test("subscriptions: a block link hears of a batch that touched its blocks, only that", async () => {
  const { board, gateway, sent, ask } = setUp({ burst: 100, perSecond: 0.001 });
  await ask(1, "resources/subscribe", { uri: link(["a", "b"]) });
  await ask(2, "resources/subscribe", { uri: link(["c"]) });
  board.push(1, ["b", "z"]);
  await Promise.resolve();
  const uris = sent.map((message) => JSON.stringify(message).match(/"uri":"([^"]+)"/)?.[1]);
  assertEquals(uris, [link(["a", "b"])]);
  board.push(2, ["z"]);
  await Promise.resolve();
  assertEquals(sent.length, 1, "a batch that touched none of them sends nothing");
  await gateway.closeAll();
});

Deno.test("subscriptions: hostile: twenty thousand subscribes are refused quickly and hold little", async () => {
  const { gateway, session, ask } = setUp({ burst: 1_000_000, perSecond: 0.001 });
  const started = performance.now();
  let accepted = 0;
  await expectPrototypeUntouched(async () => {
    for (let index = 0; index < 20_000; index++) {
      const word = PROTOTYPE_WORDS[index % PROTOTYPE_WORDS.length] ?? "x";
      const uri = link(Array.from({ length: 100 }, (_, each) => `${word}${index}x${each}`));
      const answer = await ask(index + 1, "resources/subscribe", { uri });
      if (answer !== null && "result" in answer) accepted++;
    }
  });
  const took = performance.now() - started;
  assertEquals(accepted, MAX_SUBSCRIPTIONS);
  assertEquals(session.subscriptions.size, MAX_SUBSCRIPTIONS);
  assertFasterThan(took, 5_000, `twenty thousand subscribes took ${took} ms`);
  await gateway.closeAll();
});
