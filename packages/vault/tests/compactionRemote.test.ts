/**
 * A compaction asked of the core over a port (ADR-0414 addendum, #1765): the answer comes back as
 * the state, an error the core reports comes back typed, and a core that stays silent, answers what
 * does not read, answers for no request or closes the port is a typed failure of that compaction,
 * never a hang.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { IOError, TimeoutError } from "@notorious/validation/errors";
import { rebuildOverPort } from "../src/compactionRemote.ts";

const FILES = { snapshots: [], claimed: [], chunks: [new Uint8Array([1, 2, 3])] };

/**
 * The next message the other end of `port` hears.
 */
function nextMessage(port: MessagePort): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    port.onmessage = (event: MessageEvent) => resolve(event.data);
  });
}

Deno.test("remote compaction: the core's answer comes back as the rebuilt state", async () => {
  const { port1, port2 } = new MessageChannel();
  const rebuild = rebuildOverPort(port1);
  const asked = nextMessage(port2);
  const pending = rebuild(FILES);
  const request = await asked;
  assertEquals(request["type"], "compaction.request");
  port2.postMessage({
    type: "compaction.answer",
    id: request["id"],
    reply: {
      type: "compaction.rebuilt",
      state: new Uint8Array([9]),
      route: "canonical",
      unreadable: [],
    },
  });
  const state = await pending;
  assertEquals(state.state, new Uint8Array([9]));
  assertEquals(state.route, "canonical");
  port1.close();
  port2.close();
});

Deno.test("remote compaction: an error the core reports in its wire form is thrown typed", async () => {
  const { port1, port2 } = new MessageChannel();
  const rebuild = rebuildOverPort(port1);
  const asked = nextMessage(port2);
  const pending = rebuild(FILES);
  const request = await asked;
  port2.postMessage({
    type: "compaction.answer",
    id: request["id"],
    reply: {
      type: "compaction.failed",
      error: { name: "IOError", code: "compaction.failed", message: "it failed" },
    },
  });
  const error = await assertRejects(() => pending);
  assert(error instanceof Error);
  port1.close();
  port2.close();
});

Deno.test("remote compaction: a core that stays silent is a timeout of that compaction", async () => {
  const { port1, port2 } = new MessageChannel();
  const rebuild = rebuildOverPort(port1, 50);
  await assertRejects(() => rebuild(FILES), TimeoutError);
  port1.close();
  port2.close();
});

Deno.test("remote compaction: an answer that does not read, or is for no request, changes nothing", async () => {
  const { port1, port2 } = new MessageChannel();
  const rebuild = rebuildOverPort(port1, 200);
  const asked = nextMessage(port2);
  const pending = rebuild(FILES);
  const request = await asked;
  for (
    const hostile of [null, "x", { type: "compaction.answer" }, {
      type: "compaction.answer",
      id: 999,
      reply: {},
    }]
  ) {
    port2.postMessage(hostile);
  }
  port2.postMessage({
    type: "compaction.answer",
    id: 9_999,
    reply: { type: "compaction.rebuilt", state: new Uint8Array(), route: "binary", unreadable: [] },
  });
  // None of them answered this request, so it times out rather than taking a stranger's answer.
  assert(request["id"] !== 9_999);
  await assertRejects(() => pending, TimeoutError);
  port1.close();
  port2.close();
});

Deno.test("remote compaction: too many waiting at once is refused by name", async () => {
  const { port1, port2 } = new MessageChannel();
  const rebuild = rebuildOverPort(port1, 5_000);
  const waiting = Array.from({ length: 8 }, () => rebuild(FILES).catch((error: unknown) => error));
  await assertRejects(() => rebuild(FILES), IOError);
  port1.close();
  port2.close();
  await Promise.race([Promise.all(waiting), new Promise((done) => setTimeout(done, 50))]);
});
