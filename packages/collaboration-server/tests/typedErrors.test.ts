/**
 * @module
 * The collaboration server's errors are typed (#1285, ADR-0321): a refused edit is an
 * InvalidOperationError that keeps the protocol's refusal code as its `reason`, a text move past
 * its budget is a LimitExceededError, and what the server recovers from (a writer gone while its
 * answer waited, a catch-up it cannot work out, a summary it cannot write) reaches the log.
 */
import { assertEquals, assertInstanceOf, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { ServerMessage } from "@notorious/protocol";
import { InvalidOperationError, LimitExceededError, toWire } from "@notorious/validation/errors";
import { fromWire, routeErrorLog } from "@notorious/validation/errorReports";
import { OperationError } from "../module.ts";
import { SequenceBudgetError, Work } from "../src/textSequence.ts";
import { readCommitMessage } from "../src/commitMessage.ts";
import { keptReplies } from "../src/keptReplies.ts";
import { BoardSink } from "../src/sink.ts";
import { settle } from "./simulatedClock.ts";

/**
 * The codes of the errors `run` logged.
 */
async function loggedCodes(run: () => unknown): Promise<string[]> {
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    await run();
  } finally {
    unroute();
  }
  return lines.map((line) => String(JSON.parse(line).error.code));
}

Deno.test("typed errors: a refused edit is an InvalidOperationError keeping its refusal code", () => {
  const error = new OperationError("locked", "edit 1: the block is locked");
  assertInstanceOf(error, InvalidOperationError);
  assertEquals([error.code, error.name, error.reason], [
    "board.operation-refused",
    "OperationError",
    "locked",
  ]);
  assertEquals(error.message, "edit 1: the block is locked");
  assertEquals(error.severity, "refusal");
  assertEquals(error.context, { reason: "locked" });
  // Across a thread it is read back as its standard class, with its own name.
  const read = fromWire(toWire(error), "board-worker");
  assertInstanceOf(read, InvalidOperationError);
  assertEquals([read.name, read.code], ["OperationError", "board.operation-refused"]);
});

Deno.test("typed errors: a text move past its budget is a LimitExceededError naming the budget", () => {
  const work = new Work(3);
  work.spend(3);
  const error = assertThrows(() => work.spend(1), SequenceBudgetError);
  assertInstanceOf(error, LimitExceededError);
  assertEquals([error.code, error.context["limit"]], ["board.text-budget", 3]);
  // Boundary: no budget at all refuses the first step.
  assertThrows(() => new Work(0).spend(1), SequenceBudgetError);
});

Deno.test("typed errors: hostile: a commit message that is not the actor's JSON carries no authorship", () => {
  const nothing = readCommitMessage(null);
  for (const text of ["{", "{]", '{"note": }', "{\u0000}", ...TEXT_EDGES]) {
    assertEquals(readCommitMessage(text), nothing, text);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(readCommitMessage(`{"${word}": 1}`), nothing, word);
  }
});

Deno.test("typed errors: a writer gone while its answer waited is logged, and the rest still go", async () => {
  let calls = 0;
  const peer = { kind: "agent", name: "Agent", session: "s1" } as const;
  const client = {
    peer,
    send: (_message: ServerMessage) => {
      calls += 1;
      throw new Error("the connection is closed");
    },
  };
  let wait: Promise<void> | null = Promise.resolve();
  const held = keptReplies(client, () => wait);
  const codes = await loggedCodes(async () => {
    held.send({ type: "done", id: 1, seq: 1 });
    wait = null;
    held.send({ type: "done", id: 2, seq: 2 });
    await settle();
  });
  assertEquals(calls, 2);
  assertEquals(codes, ["unexpected", "unexpected"]);
});

Deno.test("typed errors: a catch-up that cannot be worked out is logged and every batch goes instead", async () => {
  const sent: unknown[] = [];
  const port = () => ({ postMessage: (value: unknown) => sent.push(value), onmessage: null });
  const sink = new BoardSink(port(), () => {
    throw new RangeError("history before the cut");
  });
  sink.send(new Uint8Array([1]));
  sent.length = 0;
  const codes = await loggedCodes(() => sink.attach(port(), new Uint8Array([1])));
  assertEquals(codes, ["unexpected"]);
  assertEquals(sent, [new Uint8Array([1])]);
});
