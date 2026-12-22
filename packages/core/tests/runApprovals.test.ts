/**
 * @module
 * The hold on the built-in agent's writes (agent chat step 10, ADR-0541): a changing call waits for
 * the person; Allow once lets the turn's calls run, Allow for this chat remembers it, Don't allow
 * refuses them; Stop, the run ending and a window closing refuse them and expire the card; a second
 * call joins the card that waits; and an answer that is not for the card that waits (unknown, answered
 * already, a prototype name, oversized) is refused by name and changes nothing.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { InvalidOperationError } from "@notorious/validation/errors";
import { MAX_APPROVAL_STEPS } from "@notorious/protocol/runProgress";
import {
  APPROVAL_WAIT_MS,
  type ApprovalStatus,
  type RunApprovalOptions,
  RunApprovals,
} from "../src/runApprovals.ts";

/**
 * Approvals over stand-ins: every card state told is recorded.
 */
function approvals(patch: Partial<RunApprovalOptions> = {}) {
  const told: Array<{ request: string; status: ApprovalStatus; steps: readonly string[] }> = [];
  const allowed: string[] = [];
  let made = 0;
  const hold = new RunApprovals({
    ask: true,
    chatAllowed: false,
    allowChat: () => allowed.push("chat"),
    tell: (request, status, steps) => told.push({ request, status, steps }),
    newId: () => `request-${++made}`,
    ...patch,
  });
  return { hold, told, allowed };
}

/**
 * Lets pending promises run.
 */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

Deno.test("hold: nothing is held while asking is off or the chat was allowed", async () => {
  for (const patch of [{ ask: false }, { chatAllowed: true }]) {
    const { hold, told } = approvals(patch);
    assertEquals(await hold.hold("c1"), "allowed");
    assertEquals(told, []);
    assertEquals(hold.waiting, false);
  }
});

Deno.test("hold: the first changing call makes one card and waits; Allow once lets it and the turn's later calls run", async () => {
  const { hold, told, allowed } = approvals();
  let verdict: string | null = null;
  const first = hold.hold("c1").then((value) => verdict = value);
  await settle();
  assertEquals(verdict, null, "nothing runs before the person answers");
  assertEquals(told, [{ request: "request-1", status: "waiting", steps: ["c1"] }]);
  assert(hold.waiting);
  hold.answer("request-1", "once");
  await first;
  assertEquals(verdict, "allowed");
  assertEquals(told.at(-1), { request: "request-1", status: "allowed", steps: ["c1"] });
  assertEquals(allowed, [], "once does not allow the chat");
  // The rest of the turn runs with no card.
  assertEquals(await hold.hold("c2"), "allowed");
  assertEquals(told.length, 2);
});

Deno.test("hold: Allow for this chat tells the core to remember it", async () => {
  const { hold, told, allowed } = approvals();
  const held = hold.hold("c1");
  hold.answer("request-1", "chat");
  assertEquals(await held, "allowed");
  assertEquals(allowed, ["chat"]);
  assertEquals(told.at(-1)?.status, "allowedChat");
});

Deno.test("hold: Don't allow refuses every call held, once, and the next write asks again", async () => {
  const { hold, told } = approvals();
  const first = hold.hold("c1");
  const second = hold.hold("c2");
  hold.answer("request-1", "deny");
  assertEquals([await first, await second], ["denied", "denied"]);
  assertEquals(told.at(-1), { request: "request-1", status: "denied", steps: ["c1", "c2"] });
  assertEquals(hold.waiting, false);
  // A second try is a second card, not a way round the first answer.
  const again = hold.hold("c3");
  assertEquals(told.at(-1)?.request, "request-2");
  hold.answer("request-2", "once");
  assertEquals(await again, "allowed");
});

Deno.test("hold: two calls at once are one card with both steps, and one answer lets both go", async () => {
  const { hold, told } = approvals();
  const calls = [hold.hold("c1"), hold.hold("c2")];
  assertEquals(told.map((each) => each.request), ["request-1", "request-1"]);
  assertEquals(told.at(-1)?.steps, ["c1", "c2"]);
  hold.answer("request-1", "once");
  assertEquals(await Promise.all(calls), ["allowed", "allowed"]);
});

Deno.test("hold: the card lists at most the limit, though every call still waits for the answer", async () => {
  const { hold, told } = approvals();
  const calls = Array.from(
    { length: MAX_APPROVAL_STEPS + 30 },
    (_, place) => hold.hold(`c${place}`),
  );
  assertEquals(told.at(-1)?.steps.length, MAX_APPROVAL_STEPS);
  hold.answer("request-1", "deny");
  assert((await Promise.all(calls)).every((verdict) => verdict === "denied"));
});

Deno.test("hold: the same call told twice is listed once", async () => {
  const { hold, told } = approvals();
  const calls = [hold.hold("c1"), hold.hold("c1")];
  assertEquals(told.at(-1)?.steps, ["c1"]);
  hold.close();
  assertEquals(await Promise.all(calls), ["stopped", "stopped"]);
});

Deno.test("hold: Stop, the run ending or the window closing expires the card and refuses the calls held", async () => {
  const { hold, told } = approvals();
  const held = hold.hold("c1");
  hold.close();
  assertEquals(await held, "stopped");
  assertEquals(told.at(-1), { request: "request-1", status: "expired", steps: ["c1"] });
  assertEquals(hold.waiting, false);
  // Nothing is held afterwards: a late call is refused at once and no card is made.
  assertEquals(await hold.hold("c2"), "stopped");
  assertEquals(told.length, 2);
  // Closed twice, or with nothing waiting, changes nothing.
  hold.close();
  assertEquals(told.length, 2);
});

Deno.test("answer: a request that is not the one waiting is refused by name and nothing changes", async () => {
  const { hold, told } = approvals();
  const held = hold.hold("c1");
  const hostile = [
    "",
    "request-2",
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
    "x".repeat(100_000),
    "request-1 ",
    "REQUEST-1",
    "requеst-1",
  ];
  for (const request of hostile) {
    const refusal = assertThrows(() => hold.answer(request, "once"), InvalidOperationError);
    assertEquals(refusal.code, "agent.approval-unknown");
  }
  assertEquals(told.length, 1, "no answer changed the card");
  assert(hold.waiting);
  hold.answer("request-1", "once");
  assertEquals(await held, "allowed");
});

Deno.test("answer: a card answered twice, or answered after it expired, is refused the second time", async () => {
  const { hold } = approvals();
  const held = hold.hold("c1");
  hold.answer("request-1", "deny");
  await held;
  const again = assertThrows(() => hold.answer("request-1", "once"), InvalidOperationError);
  assertEquals(again.code, "agent.approval-unknown");
  const next = hold.hold("c2");
  hold.close();
  await next;
  assertThrows(() => hold.answer("request-2", "chat"), InvalidOperationError);
});

Deno.test("answer: an answer for another run's card is refused: the card is the run's own", async () => {
  const mine = approvals();
  const theirs = approvals();
  const held = mine.hold.hold("c1");
  // Both runs made `request-1`; each only answers its own, by the registry that finds the run.
  assertThrows(() => theirs.hold.answer("request-1", "once"), InvalidOperationError);
  assert(mine.hold.waiting);
  mine.hold.close();
  await held;
});

Deno.test("hold: a run that ends with calls held leaves nothing pending for ever", async () => {
  const { hold } = approvals();
  const calls = Array.from({ length: 5 }, (_, place) => hold.hold(`c${place}`));
  hold.close();
  const verdicts = await Promise.race([
    Promise.all(calls),
    new Promise<string>((resolve) => setTimeout(() => resolve("hung"), 500)),
  ]);
  assert(Array.isArray(verdicts) && verdicts.every((verdict) => verdict === "stopped"));
});

Deno.test("fault injection: a page that cannot be told never strands a call held: the answer, Stop and the end still let it go", async () => {
  // Each way a card ends (an answer, no, Stop) is tried with a page that throws when it is told.
  const answered = approvals({
    tell: () => {
      throw new Error("the window is gone");
    },
  });
  const first = answered.hold.hold("c1");
  answered.hold.answer("request-1", "once");
  assertEquals(await first, "allowed");
  const denied = approvals({
    tell: () => {
      throw new Error("the bridge threw");
    },
  });
  const second = denied.hold.hold("c1");
  denied.hold.answer("request-1", "deny");
  assertEquals(await second, "denied");
  const stopped = approvals({
    tell: () => {
      throw new Error("the bridge threw");
    },
  });
  const third = stopped.hold.hold("c1");
  stopped.hold.close();
  assertEquals(await third, "stopped");
});

Deno.test("hold: only a step the page was told of is listed on the card, so the card always reads against its schema, and the call still waits", async () => {
  const hostile = ["", "x".repeat(129), "never told", "__proto__"];
  const { hold, told } = approvals({ told: (id) => id === "c1" });
  const calls = [...hostile, "c1"].map((id) => hold.hold(id));
  assertEquals(told.at(-1)?.steps, ["c1"]);
  // Every id listed is one a card may carry: 1 to 128 characters.
  assert(told.every((card) => card.steps.every((id) => id.length >= 1 && id.length <= 128)));
  hold.answer("request-1", "once");
  assert((await Promise.all(calls)).every((verdict) => verdict === "allowed"));
});

Deno.test("hold: a card nobody answers expires by itself, calmly: the calls held are refused, nothing is held afterward", async () => {
  const { hold, told } = approvals({ waitMs: 30 });
  const held = hold.hold("c1");
  assertEquals(await held, "stopped");
  assertEquals(told.at(-1)?.status, "expired");
  assertEquals(hold.waiting, false);
  // The turn is over for writes: a late call is refused at once, with no new card.
  assertEquals(await hold.hold("c2"), "stopped");
  assertEquals(told.length, 2);
  // An answer that arrives after the expiry is refused by name.
  assertThrows(() => hold.answer("request-1", "once"), InvalidOperationError);
});

Deno.test("hold: an answer before the wait is over cancels the backstop", async () => {
  const { hold, told } = approvals({ waitMs: 60 });
  const held = hold.hold("c1");
  hold.answer("request-1", "once");
  assertEquals(await held, "allowed");
  await new Promise((resolve) => setTimeout(resolve, 120));
  assertEquals(told.map((card) => card.status), ["waiting", "allowed"]);
});

Deno.test("approvals: a card left unanswered waits 15 minutes by default", () => {
  assertEquals(APPROVAL_WAIT_MS, 900_000);
});
