/**
 * @module
 * The people resource of a board (#1254, ADR-0227 fourth addendum): how an agent is brought
 * along. Ordinary: the resource lists everyone else on the board with their view and whom they
 * follow, and names who brings the agent; subscribed, the agent is told when someone joins,
 * leaves, or starts or stops bringing it. Boundary: a bring of everyone and a bring by name, a
 * bring of someone else, the agent's own entry, a cursor that only moves (no notification), and
 * an unsubscribe. Hostile: a writer flipping a bring every frame reaches the agent at most once a
 * second, prototype words as sessions and names stay plain, and a full board reads in time.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair, type PresenceEntry, type Transport } from "@notorious/protocol";
import { fieldsOf, number, read, text } from "@notorious/validation";
import { AgentSession, boardUri, McpGateway, readAddress } from "../module.ts";
import {
  attentionKey,
  boardPeople,
  bringsAgent,
  PEOPLE_GAP_MS,
  PeopleWatch,
} from "../src/peopleResource.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const AGENT = "s1";
const VIEW = { x: 10, y: 20, w: 800, h: 600 };

/**
 * What the fake board server reads of each message.
 */
const SENT = fieldsOf({ type: text({ max: 64 }), id: number({ min: 0, max: 1e9, whole: true }) });

/**
 * A writer on the board: a person looking at VIEW unless `kind` says agent, bringing `bring`.
 */
function writer(
  session: string,
  name: string,
  over: Partial<PresenceEntry> = {},
): PresenceEntry {
  return {
    session,
    name,
    kind: "person",
    cursor: null,
    selection: [],
    view: VIEW,
    ...over,
  };
}

/**
 * An agent on the board: no screen, so no view.
 */
function agent(session: string, name: string): PresenceEntry {
  return { session, name, kind: "agent", cursor: null, selection: [] };
}

const SELF = agent(AGENT, "Scout");

Deno.test("people: everyone else, their views, whom they follow, and who brings the agent", () => {
  const read = boardPeople([
    SELF,
    writer("s2", "Ayo", { bring: { everyone: true, sessions: [] } }),
    writer("s3", "Bea", { follows: "s2" }),
    agent("s4", "Other agent"),
  ], AGENT);
  assertEquals(read.you, AGENT);
  assertEquals(read.people.map((person) => person.session), ["s2", "s3", "s4"]);
  assertEquals(read.people[0], {
    session: "s2",
    name: "Ayo",
    kind: "person",
    view: VIEW,
    follows: null,
    bringingYou: true,
  });
  assertEquals(read.people[1]?.follows, "s2");
  assertEquals(read.people[2]?.view, null, "an agent has no screen");
  assertEquals(read.bringingYou, ["s2"]);
});

Deno.test("people: a bring by name reaches only who it names; the agent never brings itself", () => {
  const named = writer("s2", "Ayo", { bring: { everyone: false, sessions: [AGENT] } });
  const other = writer("s3", "Bea", { bring: { everyone: false, sessions: ["s9"] } });
  assert(bringsAgent(named, AGENT));
  assert(!bringsAgent(other, AGENT));
  assert(!bringsAgent(writer(AGENT, "Scout", { bring: { everyone: true, sessions: [] } }), AGENT));
  assert(!bringsAgent(named, ""), "before hello the agent has no session");
  assertEquals(boardPeople([named, other], AGENT).bringingYou, ["s2"]);
  assertEquals(boardPeople([], AGENT), { you: AGENT, people: [], bringingYou: [] });
});

Deno.test("people: the key changes for who is here and who brings the agent, not for a cursor", () => {
  const here = [SELF, writer("s2", "Ayo")];
  const moved = [SELF, writer("s2", "Ayo", { cursor: { x: 5, y: 5 }, view: { ...VIEW, x: 900 } })];
  assertEquals(attentionKey(here, AGENT), attentionKey(moved, AGENT));
  const bringing = [SELF, writer("s2", "Ayo", { bring: { everyone: true, sessions: [] } })];
  assert(attentionKey(here, AGENT) !== attentionKey(bringing, AGENT));
  assert(attentionKey(here, AGENT) !== attentionKey([SELF], AGENT), "someone left");
  assertEquals(
    attentionKey([SELF], AGENT),
    attentionKey([], AGENT),
    "the agent itself is not counted",
  );
});

/**
 * A watch over a hand-run clock and timers, keeping what it sent.
 */
function watched(presence: readonly PresenceEntry[] = [SELF]) {
  const sent: { bringingYou: readonly string[]; people: number }[] = [];
  const clock = { now: 0 };
  const timers = new Map<number, { at: number; run: () => void }>();
  let next = 0;
  const watch = new PeopleWatch(
    {
      send: (meta) => void sent.push(meta),
      now: () => clock.now,
      after: (ms, run) => {
        const id = next++;
        timers.set(id, { at: clock.now + ms, run });
        return () => void timers.delete(id);
      },
    },
    presence,
    AGENT,
  );
  // Moves the clock on and runs the timers that are due.
  const advance = (ms: number) => {
    clock.now += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.at > clock.now) continue;
      timers.delete(id);
      timer.run();
    }
  };
  return { watch, sent, advance, timers };
}

Deno.test("people watch: told when a bring starts and stops, never for the presence it began with", () => {
  const { watch, sent, advance } = watched([SELF, writer("s2", "Ayo")]);
  watch.hear([SELF, writer("s2", "Ayo", { cursor: { x: 1, y: 1 } })], AGENT);
  assertEquals(sent, [], "a cursor that moved is not news");
  watch.hear([SELF, writer("s2", "Ayo", { bring: { everyone: true, sessions: [] } })], AGENT);
  assertEquals(sent, [{ bringingYou: ["s2"], people: 1 }]);
  advance(PEOPLE_GAP_MS);
  watch.hear([SELF, writer("s2", "Ayo")], AGENT);
  assertEquals(sent.at(-1), { bringingYou: [], people: 1 });
});

Deno.test("people watch: hostile: a bring flipped every frame reaches the agent once a second", () => {
  const { watch, sent, advance } = watched();
  const on = [SELF, writer("s2", "Ayo", { bring: { everyone: true, sessions: [] } })];
  const off = [SELF, writer("s2", "Ayo")];
  // Ten seconds of a bring turned on and off at 60 frames a second.
  for (let frame = 0; frame < 600; frame++) {
    watch.hear(frame % 2 === 0 ? on : off, AGENT);
    advance(1_000 / 60);
  }
  assert(sent.length <= 11, `told ${sent.length} times in ten seconds`);
  assert(sent.length >= 1, "but told");
});

Deno.test("people watch: a change inside the gap is told when the gap ends, unless it was undone", () => {
  const { watch, sent, advance, timers } = watched();
  watch.hear([SELF, writer("s2", "Ayo")], AGENT);
  assertEquals(sent.length, 1, "Ayo joined");
  watch.hear([SELF, writer("s2", "Ayo"), writer("s3", "Bea")], AGENT);
  assertEquals(sent.length, 1, "held inside the gap");
  advance(PEOPLE_GAP_MS);
  assertEquals(sent.at(-1)?.people, 2, "Bea joined, told as the gap ended");
  // Bea comes and goes inside one gap: nothing is told for it.
  watch.hear([SELF, writer("s2", "Ayo")], AGENT);
  watch.hear([SELF, writer("s2", "Ayo"), writer("s3", "Bea")], AGENT);
  advance(PEOPLE_GAP_MS);
  assertEquals(sent.length, 2);
  // Past the gap a change is told at once; one inside the next gap is held, and stopping drops it.
  watch.hear([SELF], AGENT);
  assertEquals(sent.length, 3, "both left, told at once");
  watch.hear([SELF, writer("s9", "Late")], AGENT);
  watch.stop();
  advance(PEOPLE_GAP_MS);
  watch.hear([SELF, writer("s8", "Later")], AGENT);
  assertEquals(sent.length, 3, "nothing told once stopped");
  assertEquals(timers.size, 0, "no timer left behind");
});

Deno.test("people: hostile: prototype words as sessions and names, and a full board in time", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const read = boardPeople(
        [writer(word, word, { bring: { everyone: false, sessions: [AGENT] } })],
        AGENT,
      );
      assertEquals(read.people[0]?.name, word);
      assertEquals(read.bringingYou, [word]);
    }
  });
  const crowd = Array.from({ length: 1_000 }, (_, i) => writer(`s${i + 2}`, `Person ${i}`));
  const started = performance.now();
  for (let round = 0; round < 10; round++) attentionKey(crowd, AGENT);
  assertFasterThan(performance.now() - started, 200, "a thousand writers, ten rounds");
});

Deno.test("people: the address reads, and a lookalike one does not", () => {
  assertEquals(readAddress(boardUri(BOARD, "people")), { board: BOARD, part: "people" });
  assertEquals(readAddress(`${boardUri(BOARD)}/People`), undefined);
  assertEquals(readAddress(`${boardUri(BOARD)}/people/`), undefined);
  assertEquals(readAddress(`${boardUri(BOARD)}/peopłe`), undefined);
});

/**
 * A board server that welcomes the agent as AGENT, subscribes it with `presence`, and hands back
 * its end so a test can send presence after.
 */
function fakeBoard(presence: readonly PresenceEntry[]) {
  const servers: Transport[] = [];
  const connect = (): Transport => {
    const [server, client] = inProcessPair();
    servers.push(server);
    server.onMessage((raw) => {
      const { type, id } = read(SENT, raw);
      if (type === "hello") {
        server.send({
          type: "welcome",
          id,
          peer: { kind: "agent", name: "Scout", session: AGENT },
        });
      } else if (type === "subscribe") {
        const state = new Uint8Array();
        server.send({ type: "subscribed", id, board: BOARD, seq: 0, state, locks: [], presence });
      } else server.send({ type: "done", id, seq: 1, locks: [] });
    });
    return client;
  };
  return { connect, servers };
}

/**
 * A gateway on the fake board with one session, its notifications, and a way to send presence.
 */
function gatewayWith(presence: readonly PresenceEntry[], clock = { now: 0 }) {
  const fake = fakeBoard(presence);
  const gateway = new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: () => fake.connect(),
    now: () => clock.now,
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Scout" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  const sent: Record<string, unknown>[] = [];
  gateway.attach(session, (message) => sent.push({ ...message }));
  const call = (id: number, method: string, uri: string) =>
    gateway.handle(session, { kind: "request", request: { id, method, params: { uri } } });
  const presenceNow = async (entries: readonly PresenceEntry[]) => {
    fake.servers[0]?.send({ type: "presence", board: BOARD, presence: entries });
    for (let round = 0; round < 5; round++) await null;
  };
  return { gateway, session, sent, call, presenceNow };
}

/**
 * The text of a resource read's first content, read as JSON.
 */
function contents(response: unknown): unknown {
  const result = response !== null && typeof response === "object" && "result" in response
    ? response.result
    : null;
  const first = result !== null && typeof result === "object" && "contents" in result &&
      Array.isArray(result.contents)
    ? result.contents[0]
    : null;
  const body = first !== null && typeof first === "object" && "text" in first ? first.text : "";
  return JSON.parse(typeof body === "string" ? body : "null");
}

Deno.test("people resource: a person bringing the agent is read and told through MCP", async () => {
  const clock = { now: 0 };
  const { gateway, session, sent, call, presenceNow } = gatewayWith(
    [SELF, writer("s2", "Ayo")],
    clock,
  );
  const uri = boardUri(BOARD, "people");
  await call(2, "resources/subscribe", uri);
  assertEquals(contents(await call(3, "resources/read", uri)), {
    you: AGENT,
    people: [{
      session: "s2",
      name: "Ayo",
      kind: "person",
      view: VIEW,
      follows: null,
      bringingYou: false,
    }],
    bringingYou: [],
  });
  await presenceNow([SELF, writer("s2", "Ayo", { cursor: { x: 3, y: 4 } })]);
  assertEquals(
    sent.filter((message) => message["method"] !== undefined),
    [],
    "a cursor is not news",
  );
  clock.now += PEOPLE_GAP_MS;
  await presenceNow([SELF, writer("s2", "Ayo", { bring: { everyone: false, sessions: [AGENT] } })]);
  assertEquals(sent.at(-1), {
    jsonrpc: "2.0",
    method: "notifications/resources/updated",
    params: { uri, _meta: { "notorious/bringingYou": ["s2"], "notorious/people": 1 } },
  });
  const read = contents(await call(4, "resources/read", uri));
  assertEquals(
    read !== null && typeof read === "object" && "bringingYou" in read && read.bringingYou,
    ["s2"],
  );
  // Unsubscribed, the agent hears no more of it.
  await call(5, "resources/unsubscribe", uri);
  const before = sent.length;
  clock.now += PEOPLE_GAP_MS;
  await presenceNow([SELF]);
  assertEquals(sent.length, before);
  await gateway.close(session);
});

Deno.test("people resource: closing the session stops its watch", async () => {
  const { gateway, session, sent, call, presenceNow } = gatewayWith([SELF]);
  await call(2, "resources/subscribe", boardUri(BOARD, "people"));
  await gateway.close(session);
  const before = sent.length;
  await presenceNow([SELF, writer("s2", "Ayo", { bring: { everyone: true, sessions: [] } })]);
  assertEquals(sent.length, before);
});

Deno.test("people resource: a session that closes while it subscribes watches nothing", async () => {
  const { gateway, session, sent, call, presenceNow } = gatewayWith([SELF]);
  // The subscribe waits on the board's connection; the session closes in the meantime.
  const subscribing = call(2, "resources/subscribe", boardUri(BOARD, "people"));
  await gateway.close(session);
  await subscribing;
  const before = sent.length;
  await presenceNow([SELF, writer("s2", "Ayo", { bring: { everyone: true, sessions: [] } })]);
  assertEquals(sent.length, before, "nothing told after the close");
});
