/**
 * @module
 * A board's activity resource reads the vault's activity log (#617): a board that changed before
 * the agent connected shows its history, as `activity_read` does, and a change the connection
 * saw before the core logged it shows once (`boardActivity` in resources.ts). Boundary: no log, a
 * log that fails, the most changes kept, a board actor that started its numbers again. Hostile:
 * prototype words and separator-shaped block ids, a log answering for another board, thousands
 * of entries.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { type ActivityEntry, inProcessPair, type Transport } from "@notorious/protocol";
import { fieldsOf, number, read, text } from "@notorious/validation";
import {
  type Activity,
  ACTIVITY_LENGTH,
  AgentSession,
  boardActivity,
  boardUri,
  McpGateway,
  NO_WRITER_NAME,
  type Scope,
  type ThreadRunner,
} from "../module.ts";

const VAULT = "01JB8Q00000000000000000VLT";
const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000XYZ";

/**
 * A log entry: change `seq` on `board`, by `name` (null for no writer), touching `blocks`.
 */
function logged(
  seq: number,
  options: { board?: string; name?: string | null; blocks?: string[]; note?: string | null } = {},
): ActivityEntry {
  const name = options.name === undefined ? "Sam" : options.name;
  const blocks = options.blocks ?? [`b${seq}`];
  return {
    id: seq,
    board: options.board ?? BOARD,
    seq,
    at: seq,
    author: name === null ? null : { kind: "person", name },
    thread: null,
    note: options.note ?? null,
    blocks,
    blockCount: blocks.length,
    counts: {
      blocks: { added: 0, changed: blocks.length, removed: 0 },
      connectors: { added: 0, changed: 0, removed: 0 },
    },
  };
}

/**
 * A change as a connection saw it.
 */
function seen(seq: number, author = "Research", blocks = [`b${seq}`]): Activity {
  return { seq, author, blocks, note: null };
}

/**
 * Log entries for changes `from` to `to`, newest first, as the log answers.
 */
function history(from: number, to: number): ActivityEntry[] {
  const out: ActivityEntry[] = [];
  for (let seq = to; seq >= from; seq--) out.push(logged(seq));
  return out;
}

Deno.test("board activity: the log's entries oldest first, then what only the connection saw", () => {
  const changes = boardActivity(
    [logged(3), logged(2, { name: null, note: "tidy" }), logged(1)],
    [seen(3, "Sam"), seen(4)],
  );
  assertEquals(changes, [
    { seq: 1, author: "Sam", blocks: ["b1"], note: null },
    { seq: 2, author: NO_WRITER_NAME, blocks: ["b2"], note: "tidy" },
    { seq: 3, author: "Sam", blocks: ["b3"], note: null },
    { seq: 4, author: "Research", blocks: ["b4"], note: null },
  ]);
  // A change both hold, with the same number, blocks and note, shows once.
  assertEquals(boardActivity([logged(4)], [seen(4)]).length, 1);
  assertEquals(boardActivity([], []), []);
});

Deno.test("board activity: boundary: the newest changes up to the limit, and a limit that is none", () => {
  const all = boardActivity(history(1, 300), [seen(301)]);
  assertEquals(all.length, ACTIVITY_LENGTH);
  assertEquals(all.at(0)?.seq, 302 - ACTIVITY_LENGTH);
  assertEquals(all.at(-1)?.seq, 301, "the newest is kept");
  assertEquals(boardActivity(history(1, 5), [], 2).map((change) => change.seq), [4, 5]);
  assertEquals(boardActivity(history(1, 5), [], 0), []);
  assertEquals(boardActivity(history(1, 5), [], -1), []);
  assertEquals(boardActivity(history(1, 5), [], 2.9).length, 2);
  assertEquals(boardActivity(history(1, 5), [], Number.NaN).length, 5);
  assertEquals(boardActivity(history(1, 5), [], Number.POSITIVE_INFINITY).length, 5);
});

Deno.test("board activity: boundary: a board actor that numbered again from 1 keeps both changes", () => {
  // The board was closed and opened again: the log holds change 1 from before, and the
  // connection saw a new change 1 the core has not logged yet.
  const changes = boardActivity([logged(1, { blocks: ["old"] })], [seen(1, "Research", ["new"])]);
  assertEquals(changes.map((change) => change.blocks), [["old"], ["new"]]);
});

Deno.test("board activity: hostile: separator-shaped block ids and prototype words stay apart", async () => {
  // One block named `a","b` is not the two blocks `a` and `b`.
  const changes = boardActivity([logged(1, { blocks: ['a","b'] })], [seen(1, "x", ["a", "b"])]);
  assertEquals(changes.length, 2);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const entry = logged(1, { name: word, blocks: [word], note: word });
      const shown = boardActivity([entry], [{ seq: 1, author: word, blocks: [word], note: word }]);
      assertEquals(shown, [{ seq: 1, author: word, blocks: [word], note: word }], word);
    }
  });
});

Deno.test("board activity: hostile: thousands of entries on both sides stay quick", () => {
  const log = history(1, 5_000);
  const connection = Array.from({ length: 5_000 }, (_, index) => seen(index + 2_501));
  const started = performance.now();
  const changes = boardActivity(log, connection);
  const took = performance.now() - started;
  assertEquals(changes.length, ACTIVITY_LENGTH);
  assertEquals(changes.at(-1)?.seq, 7_500);
  assertFasterThan(took, 100, `merging 10,000 entries took ${took} ms`);
});

/**
 * The type and id of what a connection sends, read as the fake board needs them.
 */
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A board at change `seq` that welcomes and subscribes every connection, and sends a batch of
 * changes when `push` is called.
 */
function fakeBoard(seq: number) {
  const servers: Transport[] = [];
  const connect = (): Transport => {
    const [server, client] = inProcessPair();
    servers.push(server);
    server.onMessage((raw) => {
      // A hello is welcomed and a subscribe answered with an empty board at change `seq`.
      const message = read(SENT, raw);
      if (message.type === "hello") {
        const peer = { kind: "agent", name: "Research", session: "s1" };
        server.send({ type: "welcome", id: message.id, peer });
      } else if (message.type === "subscribe") {
        const state = new Uint8Array();
        server.send({
          type: "subscribed",
          id: message.id,
          board: BOARD,
          seq,
          state,
          locks: [],
          presence: [],
        });
      }
    });
    return client;
  };
  // A batch of one change, sent to every connection the board has.
  const push = (next: number, blocks: string[]) => {
    const commits = [{ session: "s9", id: 1, seq: next, blocks, note: null }];
    const update = new Uint8Array();
    for (const server of servers) {
      server.send({ type: "changes", board: BOARD, seq: next, update, commits });
    }
  };
  return { connect, push };
}

/**
 * A log answering `entries` and noting each question, or failing when `entries` is null.
 */
function fakeLog(entries: () => ActivityEntry[] | null) {
  const asked: unknown[] = [];
  const log: ThreadRunner = {
    post: () => Promise.reject(new Error("not in these tests")),
    read: () => Promise.reject(new Error("not in these tests")),
    activity: (query, vault) => {
      asked.push({ query, vault });
      const answer = entries();
      return answer === null
        ? Promise.reject(new Error("the vault worker failed"))
        : Promise.resolve({ entries: answer, threads: [], states: [] });
    },
  };
  return { log, asked };
}

let nextId = 100;

/**
 * A gateway on `board` with `log` (none when undefined), and an agent session with `scope`.
 */
function setUp(board: ReturnType<typeof fakeBoard>, log: ThreadRunner | undefined, scope: Scope) {
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: board.connect,
    ...(log === undefined ? {} : { threads: log }),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session };
}

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The text of the activity resource of the board, as the agent reads it.
 */
async function readActivity(gateway: McpGateway, session: AgentSession): Promise<string> {
  const uri = boardUri(BOARD, "activity");
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: nextId++, method: "resources/read", params: { uri } },
  });
  const result = response !== null && "result" in response ? response.result : undefined;
  const contents = isRecord(result) ? result["contents"] : undefined;
  const first: unknown = Array.isArray(contents) ? contents[0] : undefined;
  const text = isRecord(first) ? first["text"] : undefined;
  assert(typeof text === "string", `no contents in ${JSON.stringify(response)}`);
  return text;
}

/**
 * The numbers of the changes a resource read shows.
 */
function seqsOf(text: string): number[] {
  return [...text.matchAll(/"seq":(\d+),"author"/g)].map((match) => Number(match[1]));
}

const WHOLE: Scope = { readOnly: true, boards: "all", vault: VAULT };

Deno.test("activity resource: a board that changed before the agent connected shows its history", async () => {
  const board = fakeBoard(487);
  const { log, asked } = fakeLog(() => history(485, 487));
  const { gateway, session } = setUp(board, log, WHOLE);
  const text = await readActivity(gateway, session);
  assertEquals(seqsOf(text), [485, 486, 487]);
  assert(text.startsWith('{"seq":487,'), "the board's own change counter");
  assertEquals(asked, [{
    query: { board: BOARD, thread: null, before: null, limit: ACTIVITY_LENGTH },
    vault: VAULT,
  }]);
});

Deno.test("activity resource: a change the core has not logged yet shows once, before and after", async () => {
  const board = fakeBoard(2);
  let entries = history(1, 2);
  const { log } = fakeLog(() => entries);
  const { gateway, session } = setUp(board, log, WHOLE);
  await readActivity(gateway, session);
  board.push(3, ["b3"]);
  await Promise.resolve();
  assertEquals(seqsOf(await readActivity(gateway, session)), [1, 2, 3], "seen, not logged");
  entries = history(1, 3);
  assertEquals(seqsOf(await readActivity(gateway, session)), [1, 2, 3], "logged and seen");
});

Deno.test("activity resource: boundary: with no log, or a log that fails, what the connection saw", async () => {
  for (const log of [undefined, fakeLog(() => null).log]) {
    const board = fakeBoard(4);
    const { gateway, session } = setUp(board, log, WHOLE);
    assertEquals(seqsOf(await readActivity(gateway, session)), []);
    board.push(5, ["b5"]);
    await Promise.resolve();
    assertEquals(seqsOf(await readActivity(gateway, session)), [5]);
  }
});

Deno.test("activity resource: hostile: a log that answers for another board shows none of it", async () => {
  const board = fakeBoard(9);
  const { log } = fakeLog(() => [logged(9, { board: OTHER }), logged(8)]);
  const { gateway, session } = setUp(board, log, { readOnly: true, boards: [BOARD] });
  assertEquals(seqsOf(await readActivity(gateway, session)), [8]);
});
