import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { Peer } from "@notorious/protocol";
import {
  AGENT_IDLE_MS,
  AGENT_LEASE_MS,
  AGENT_MAX_HOLD_MS,
  EDITING_IDLE_MS,
  LockTable,
} from "../module.ts";

const person: Peer = { kind: "person", name: "Kai", session: "s1" };
const otherPerson: Peer = { kind: "person", name: "Sam", session: "s4" };
const agent: Peer = { kind: "agent", name: "Agent 1", session: "s2" };
const agent2: Peer = { kind: "agent", name: "Agent 2", session: "s3" };

/**
 * f1 holds f2, which holds a; b stands alone.
 */
const parents = new Map<string, string | null>([["f1", null], ["f2", "f1"], ["a", "f2"], [
  "b",
  null,
]]);
const table = () => new LockTable({ parentOf: (id) => parents.get(id) ?? null });

Deno.test("locks: a lock refuses others and names its holder and expiry", () => {
  const locks = table();
  assertEquals(locks.acquire(agent, ["b"], "held", 0), null);
  const refused = locks.acquire(agent2, ["b"], "held", 10);
  assertEquals(refused?.code, "locked");
  assertEquals(refused?.locks, [{
    block: "b",
    kind: "held",
    holder: agent,
    expires: AGENT_LEASE_MS,
  }]);
  assert(refused?.message.includes("Agent 1"));
  assertEquals(locks.blocking(agent.session, ["b"]), [], "the holder is not blocked");
  assertEquals(locks.blocking(agent2.session, ["b"]).length, 1);
});

Deno.test("locks: a frame's lock covers what is inside it, at any depth", () => {
  const locks = table();
  locks.acquire(person, ["f1"], "held", 0);
  assertEquals(locks.blocking(agent.session, ["a"]).map((lock) => lock.block), ["f1"]);
  assertEquals(locks.acquire(agent, ["a"], "held", 0)?.code, "locked");
  assertEquals(locks.blocking(agent.session, ["b"]), []);
});

Deno.test("locks: locking a frame is refused while someone holds something inside it", () => {
  const locks = table();
  locks.acquire(agent, ["a"], "held", 0);
  const refused = locks.acquire(agent2, ["f1"], "held", 0);
  assertEquals(refused?.locks.map((lock) => lock.block), ["a"]);
});

Deno.test("locks: a request takes every block or none", () => {
  const locks = table();
  locks.acquire(agent, ["b"], "held", 0);
  assertEquals(locks.acquire(agent2, ["f1", "b"], "held", 0)?.code, "locked");
  assertEquals(locks.list().map((lock) => lock.block), ["b"], "f1 was not half taken");
});

Deno.test("locks: an editing lock ends after a pause, and edits keep it alive", () => {
  const locks = table();
  assert(locks.touch(agent, ["b"], 0));
  assertEquals(locks.list()[0]?.expires, EDITING_IDLE_MS);
  locks.touch(agent, ["b"], 4_000);
  assertEquals(locks.expire(EDITING_IDLE_MS + 100), false, "renewed by the second edit");
  assertEquals(locks.expire(4_000 + EDITING_IDLE_MS), true);
  assertEquals(locks.size, 0);
});

Deno.test("locks: an edit never takes over another's lock or downgrades the holder's own held lock", () => {
  const locks = table();
  locks.acquire(agent, ["b"], "held", 0);
  locks.touch(agent2, ["b"], 1);
  assertEquals(locks.list()[0]?.holder, agent);
  locks.touch(agent, ["b"], 2);
  assertEquals(locks.list()[0]?.kind, "held");
  assertEquals(locks.acquire(agent, ["b"], "editing", 3), null);
  assertEquals(locks.list()[0]?.kind, "held");
});

Deno.test("locks: a person's held lock has no expiry; an agent's is a lease", () => {
  const locks = table();
  locks.acquire(person, ["b"], "held", 0);
  locks.acquire(agent, ["a"], "held", 0);
  assertEquals(locks.list().map((lock) => [lock.block, lock.expires]), [
    ["a", AGENT_LEASE_MS],
    ["b", null],
  ]);
  assert(locks.expire(AGENT_LEASE_MS));
  assertEquals(locks.list().map((lock) => lock.block), ["b"]);
  assert(!locks.expire(10 * AGENT_MAX_HOLD_MS), "a person's lock lasts until released");
});

Deno.test("locks: renewing extends a lease, but never past thirty minutes from taking it", () => {
  const locks = table();
  locks.acquire(agent, ["b"], "held", 0);
  for (let time = 20_000; time < AGENT_MAX_HOLD_MS + 60_000; time += 20_000) {
    locks.renew(agent.session, time);
    locks.expire(time);
  }
  assertEquals(locks.size, 0, "gone at the hold limit");
  locks.acquire(agent, ["b"], "held", 0);
  locks.renew(agent.session, AGENT_MAX_HOLD_MS - 1_000);
  assertEquals(locks.list()[0]?.expires, AGENT_MAX_HOLD_MS);
  assert(AGENT_IDLE_MS < AGENT_MAX_HOLD_MS);
});

Deno.test("locks: a holder releases only their own locks; leaving releases them all", () => {
  const locks = table();
  locks.acquire(agent, ["b"], "held", 0);
  locks.acquire(agent2, ["a"], "held", 0);
  assertEquals(locks.release(agent2.session, ["b"]), false);
  assertEquals(locks.release(agent.session, ["b", "missing"]), true);
  assertEquals(locks.releaseSession(agent2.session), true);
  assertEquals(locks.releaseSession(agent2.session), false);
  assertEquals(locks.size, 0);
});

Deno.test("locks: a person breaks agents' locks, never another person's, and an agent breaks none", () => {
  const locks = table();
  locks.acquire(agent, ["a"], "held", 0);
  locks.acquire(otherPerson, ["b"], "held", 0);
  assertEquals(locks.breakLocks(agent2, ["a"], 1)?.code, "not_allowed");
  const refused = locks.breakLocks(person, ["a", "b"], 1);
  assertEquals(refused?.code, "not_allowed");
  assertEquals(refused?.locks.map((lock) => lock.holder.name), ["Sam"]);
  assertEquals(locks.size, 2, "nothing broken when a person's lock was named");
  assertEquals(locks.breakLocks(person, ["a"], 1), null);
  assertEquals(locks.list().map((lock) => lock.block), ["b"]);
});

Deno.test("locks: breaking on a block breaks an agent's lock on a frame around it (#477)", () => {
  const locks = table();
  locks.acquire(agent, ["f1"], "held", 0);
  locks.acquire(agent2, ["b"], "held", 0);
  assertEquals(locks.blocking(person.session, ["a"]).map((lock) => lock.block), ["f1"]);
  assertEquals(locks.breakLocks(person, ["a"], 1), null);
  // A break answered done leaves the block free to change; a lock elsewhere stays.
  assertEquals(locks.blocking(person.session, ["a"]), []);
  assertEquals(locks.list().map((lock) => lock.block), ["b"]);
});

Deno.test("locks: one break clears an agent's locks on a block and on every frame round it", () => {
  const locks = table();
  locks.acquire(agent, ["a"], "editing", 0);
  locks.acquire(agent2, ["f2"], "held", 0);
  assertEquals(locks.breakLocks(person, ["a", "a"], 1), null);
  assertEquals(locks.size, 0);
  assertEquals(locks.blocking(person.session, ["a", "f1", "f2"]), []);
});

Deno.test("locks: a person's lock on a frame round the block refuses the break, naming them", () => {
  const locks = table();
  locks.acquire(otherPerson, ["f1"], "held", 0);
  locks.acquire(agent, ["b"], "held", 0);
  const refused = locks.breakLocks(person, ["a", "b"], 1);
  assertEquals(refused?.code, "not_allowed");
  assertEquals(refused?.locks.map((lock) => [lock.block, lock.holder.name]), [["f1", "Sam"]]);
  assertEquals(locks.size, 2, "nothing broken when a person's lock stands in the way");
  // The person's own lock on the frame is no obstacle, and is not broken.
  const own = table();
  own.acquire(person, ["f1"], "held", 0);
  own.acquire(agent, ["a"], "held", 0);
  assertEquals(own.breakLocks(person, ["a"], 1), null);
  assertEquals(own.list().map((lock) => lock.holder.name), ["Kai"]);
});

Deno.test("locks: breaking on a frame leaves an agent's lock on what it holds", () => {
  // A lock inside a frame does not stop the frame changing, so breaking on the frame keeps it.
  const locks = table();
  locks.acquire(agent, ["a"], "held", 0);
  assertEquals(locks.blocking(person.session, ["f1"]), []);
  assertEquals(locks.breakLocks(person, ["f1"], 1), null);
  assertEquals(locks.list().map((lock) => lock.block), ["a"]);
});

Deno.test("hostile: a break over a frame loop, a deep chain or unknown ids ends and breaks nothing wrong", () => {
  const loop = new LockTable({ parentOf: (id) => (id === "x" ? "y" : "x") });
  loop.acquire(agent, ["x"], "held", 0);
  assertEquals(loop.breakLocks(person, ["y"], 1), null);
  assertEquals(loop.size, 0);
  const deep = new LockTable({ parentOf: (id) => `p${Number(id.slice(1)) + 1}` });
  deep.acquire(agent, ["p500"], "held", 0);
  assertEquals(deep.breakLocks(person, ["p0"], 1), null);
  assertEquals(deep.size, 1, "a lock past 64 frames up neither blocks nor is broken");
  const words = new LockTable({ parentOf: (id) => (id === "inner" ? "constructor" : null) });
  words.acquire(agent, ["constructor"], "held", 0);
  assertEquals(words.breakLocks(person, ["inner", ...PROTOTYPE_WORDS, "missing"], 1), null);
  assertEquals(words.size, 0);
  assertEquals(Object.getOwnPropertyNames(Object.prototype).includes("polluted"), false);
});

Deno.test("locks: block ids that are prototype words are ordinary keys", () => {
  const locks = new LockTable({ parentOf: () => null });
  for (const word of PROTOTYPE_WORDS) assertEquals(locks.acquire(agent, [word], "held", 0), null);
  assertEquals(locks.size, PROTOTYPE_WORDS.length);
  assertEquals(locks.acquire(agent2, ["__proto__"], "held", 0)?.code, "locked");
});

Deno.test("locks: a frame loop in a hostile document cannot hang a check", () => {
  const loop = new LockTable({ parentOf: (id) => (id === "x" ? "y" : "x") });
  loop.acquire(agent, ["x"], "held", 0);
  assertEquals(loop.blocking(agent2.session, ["y"]).map((lock) => lock.block), ["x"]);
  const deep = new LockTable({ parentOf: (id) => `p${Number(id.slice(1)) + 1}` });
  deep.acquire(agent, ["p500"], "held", 0);
  assertEquals(deep.blocking(agent2.session, ["p0"]), [], "the walk stops at 64 frames");
});
