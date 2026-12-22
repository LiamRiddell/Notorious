/**
 * Beginning an edit again after the person's own earlier connection (#143, ADR-0187): a begin
 * refused only by locks the person's own earlier sessions hold is asked again until they lapse;
 * every other refusal, and a wait past the lease, is answered at once.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { LockDetails, Peer, RefusalCode, ServerMessage } from "@notorious/protocol";
import {
  beginThroughOwnLapse,
  blockedByOwnEarlierSession,
  EDIT_RETRY_BUDGET_MS,
  EDIT_RETRY_MS,
} from "../src/editRetry.ts";

const own: Peer = { kind: "person", name: "Kai", session: "s1" };
const current = "s2";
const other: Peer = { kind: "person", name: "Sam", session: "s7" };
const agent: Peer = { kind: "agent", name: "Scout", session: "s1" };

const lock = (holder: Peer): LockDetails => ({
  block: "n1",
  kind: "editing",
  holder,
  expires: 5_000,
});
const refused = (locks: LockDetails[], code: RefusalCode = "locked"): ServerMessage => ({
  type: "refused",
  id: 1,
  code,
  message: "x",
  locks,
  retryAfter: null,
});
const done: ServerMessage = { type: "done", id: 1, seq: null };
const isOwn = (session: string) => session === "s1";

Deno.test("edit retry: only locks of the person's own earlier sessions are waited out", () => {
  assert(blockedByOwnEarlierSession(refused([lock(own)]), current, isOwn));
  assert(
    blockedByOwnEarlierSession(
      refused([lock(own), lock({ ...own, session: "s1" })]),
      current,
      isOwn,
    ),
  );
  // Someone else, an agent, a mixture, the current session itself, nobody named, other codes,
  // other messages: all answered at once.
  assert(!blockedByOwnEarlierSession(refused([lock(other)]), current, isOwn));
  assert(!blockedByOwnEarlierSession(refused([lock(agent)]), current, isOwn));
  assert(!blockedByOwnEarlierSession(refused([lock(own), lock(other)]), current, isOwn));
  assert(!blockedByOwnEarlierSession(refused([lock(own)]), "s1", isOwn));
  assert(!blockedByOwnEarlierSession(refused([]), current, isOwn));
  assert(!blockedByOwnEarlierSession(refused([lock(own)], "locked_block"), current, isOwn));
  assert(!blockedByOwnEarlierSession(refused([lock(own)], "missing"), current, isOwn));
  assert(!blockedByOwnEarlierSession(done, current, isOwn));
  assert(!blockedByOwnEarlierSession(refused([lock(own)]), undefined, () => false));
});

Deno.test("edit retry: a hostile session name is just a name", () => {
  for (const word of PROTOTYPE_WORDS) {
    const holder: Peer = { kind: "person", name: word, session: word };
    assert(
      !blockedByOwnEarlierSession(refused([lock(holder)]), current, (name) => name === "s1"),
      word,
    );
    assert(
      blockedByOwnEarlierSession(refused([lock(holder)]), current, (name) => name === word),
      word,
    );
  }
});

/**
 * A world with a clock that only sleep moves, and replies served in turn.
 */
function world(replies: ServerMessage[]) {
  let at = 0;
  const slept: number[] = [];
  const asked: number[] = [];
  const parts = {
    attempt: () => {
      asked.push(at);
      return Promise.resolve(replies.shift() ?? done);
    },
    current: () => current,
    isOwn,
    sleep: (ms: number) => {
      slept.push(ms);
      at += ms;
      return Promise.resolve();
    },
    now: () => at,
  };
  return { parts, slept, asked };
}

Deno.test("edit retry: a begin refused by the person's own lock is asked again until it lapses", async () => {
  const { parts, slept, asked } = world([refused([lock(own)]), refused([lock(own)]), done]);
  assertEquals((await beginThroughOwnLapse(parts)).type, "done");
  assertEquals(slept, [EDIT_RETRY_MS, EDIT_RETRY_MS]);
  assertEquals(asked, [0, 500, 1_000]);
});

Deno.test("edit retry: a begin that is taken, or refused for anyone else, is answered at once", async () => {
  for (
    const first of [done, refused([lock(other)]), refused([lock(agent)]), refused([], "missing")]
  ) {
    const { parts, slept, asked } = world([first]);
    assertEquals((await beginThroughOwnLapse(parts)).type, first.type);
    assertEquals([slept, asked], [[], [0]]);
  }
});

Deno.test("edit retry: it stops asking once the lease and a second have passed", async () => {
  const { parts, asked } = world(Array.from({ length: 100 }, () => refused([lock(own)])));
  const reply = await beginThroughOwnLapse(parts);
  assertEquals(reply.type, "refused");
  const last = asked.at(-1) ?? 0;
  assert(last >= EDIT_RETRY_BUDGET_MS, `asked until ${last}`);
  assert(last <= EDIT_RETRY_BUDGET_MS + EDIT_RETRY_MS, "and no longer");
  assertEquals(asked.length, EDIT_RETRY_BUDGET_MS / EDIT_RETRY_MS + 1);
});

Deno.test("edit retry: another person taking the block while it waits ends the waiting", async () => {
  const { parts, slept } = world([refused([lock(own)]), refused([lock(other)])]);
  const reply = await beginThroughOwnLapse(parts);
  assert(reply.type === "refused");
  assertEquals(reply.locks.map((held) => held.holder.name), ["Sam"]);
  assertEquals(slept.length, 1);
});
