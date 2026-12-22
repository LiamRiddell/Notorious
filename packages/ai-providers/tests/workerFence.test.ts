/**
 * @module
 * The model worker's fence, tested on a real worker started the way the shell host starts one
 * (ADR-0213, ADR-0530 decision 2, ADR-0532): net to one host and port, no read, no write, no
 * environment, nothing to run, and of the system only the host name, which the `ai` package's
 * dependency reads when it loads and which the worker never sends anywhere. The adapter and the SDK
 * load and stream inside it, and everything a provider package might try beyond that is refused by
 * the runtime and by name. This is the "run with every other permission denied" the spike's
 * acceptance asks for.
 */
import { assert, assertEquals } from "@std/assert";
import { ownField } from "@notorious/validation";
import { fixtureAnswer, startFixtureServer } from "./fixtureServer.ts";

const FENCE_PERMISSIONS = (fence: string): Deno.PermissionOptionsObject => ({
  read: false,
  write: false,
  env: false,
  sys: ["hostname"],
  run: false,
  ffi: false,
  net: [fence],
});

/**
 * Starts a worker with the model worker's permissions and waits until it says it is ready.
 */
function startFenced(file: string, fence: string): Promise<Worker> {
  const worker = new Worker(new URL(file, import.meta.url), {
    type: "module",
    deno: { permissions: FENCE_PERMISSIONS(fence) },
  });
  return new Promise((resolve, reject) => {
    worker.addEventListener("error", (event) => reject(new TypeError(event.message)), {
      once: true,
    });
    worker.addEventListener("message", () => resolve(worker), { once: true });
  });
}

/**
 * The next message of a kind from a worker.
 */
function nextMessage(worker: Worker, accept: (data: unknown) => boolean): Promise<unknown> {
  return new Promise((resolve) => {
    const listener = (event: MessageEvent) => {
      if (!accept(event.data)) return;
      worker.removeEventListener("message", listener);
      resolve(event.data);
    };
    worker.addEventListener("message", listener);
  });
}

Deno.test("a worker with its one net entry and the host name loads the SDK and is refused everything else by name", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaText.sse"));
  const other = startFixtureServer(() => fixtureAnswer("ollamaText.sse"));
  const worker = await startFenced("./probeWorker.ts", `127.0.0.1:${server.port}`);
  try {
    const answered = nextMessage(worker, (data) => typeof data === "object");
    worker.postMessage({ elsewhere: `${other.address}/models` });
    assertEquals(await answered, {
      env: "NotCapable",
      read: "NotCapable",
      write: "NotCapable",
      hostname: "allowed",
      osRelease: "NotCapable",
      networkInterfaces: "NotCapable",
      loadAverage: "NotCapable",
      run: "NotCapable",
      otherHost: "NotCapable",
    });
    assertEquals(other.requests.length, 0, "the other server was never reached");
  } finally {
    worker.terminate();
    await server.close();
    await other.close();
  }
});

/**
 * Runs one turn on the stream worker and collects its messages until it ends.
 */
async function runOnWorker(
  address: string,
  fence: string,
  answerCall?: (name: string) => { ok: boolean; text: string },
): Promise<Array<Record<string, unknown>>> {
  // Messages from the worker are kept, and a call it posts is answered by the host side of the test.
  const worker = await startFenced("../src/streamWorker.ts", fence);
  const seen: Array<Record<string, unknown>> = [];
  const finished = new Promise<void>((resolve) => {
    worker.addEventListener("message", (event: MessageEvent<Record<string, unknown>>) => {
      seen.push(event.data);
      if (event.data["type"] === "tool.call" && answerCall !== undefined) {
        const name = String(event.data["name"]);
        // A result for another turn comes first and must not settle this one.
        const callId = event.data["callId"];
        worker.postMessage({ type: "tool.result", id: 99, callId, ok: true, text: "WRONG TURN" });
        worker.postMessage({ type: "tool.result", id: 1, callId, ...answerCall(name) });
      }
      if (event.data["type"] === "stream.ended" || event.data["type"] === "stream.refused") {
        resolve();
      }
    });
  });
  worker.postMessage({
    type: "stream.start",
    id: 1,
    shape: "openai-compatible",
    address,
    model: "llama3.2:3b",
    key: null,
    messages: [{ role: "user", text: "Move b1." }],
    tools: [{
      name: "board_block_move",
      description: "Moves a block",
      parameters: { type: "object" },
    }],
  });
  await finished;
  worker.terminate();
  return seen;
}

Deno.test("the stream worker runs a whole turn, tool call included, on its one net entry", async () => {
  // The worker is fenced to one server, a tool call is answered, and the words are read from the events.
  const server = startFixtureServer((_request, number) =>
    number === 1 ? fixtureAnswer("ollamaToolCall.sse") : fixtureAnswer("ollamaText.sse")
  );
  try {
    const seen = await runOnWorker(
      server.address,
      `127.0.0.1:${server.port}`,
      () => ({ ok: true, text: "moved" }),
    );
    const call = seen.find((message) => message["type"] === "tool.call");
    assertEquals(call?.["name"], "board_block_move");
    assertEquals(call?.["input"], { id: "b1", x: 120 });
    const words = seen.flatMap((message) => {
      const event = message["event"];
      return typeof event === "object" && event !== null && "text" in event
        ? [String(event.text)]
        : [];
    });
    assertEquals(words.join(""), "Three notes.");
    assertEquals(seen.at(-1), { type: "stream.ended", id: 1, outcome: "answered" });
    assertEquals(server.requests.length, 2);
    const second = server.requests[1]?.body ?? "";
    assert(second.includes("moved") && !second.includes("WRONG TURN"), "only this turn's result");
  } finally {
    await server.close();
  }
});

Deno.test("a reply cut at the model's length limit ends the stream marked truncated, the call in it never run", async () => {
  const server = startFixtureServer(() => fixtureAnswer("openaiToolCallCut.sse"));
  try {
    let asked = 0;
    const seen = await runOnWorker(server.address, `127.0.0.1:${server.port}`, () => {
      asked += 1;
      return { ok: true, text: "moved" };
    });
    assertEquals(asked, 0, "a call cut off is never put to the gateway");
    assertEquals(seen.at(-1), {
      type: "stream.ended",
      id: 1,
      outcome: "answered",
      truncated: "length",
    });
    assertEquals(server.requests.length, 1, "no second request");
  } finally {
    await server.close();
  }
});

Deno.test("an address that is not the one the worker is fenced to is refused by our fetch, the turn ends with a code", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaText.sse"));
  const other = startFixtureServer(() => fixtureAnswer("ollamaText.sse"));
  try {
    // The worker is fenced to `server`, but the entry names `other`: the runtime refuses it.
    const seen = await runOnWorker(other.address, `127.0.0.1:${server.port}`);
    const ended = seen.at(-1);
    assertEquals(ended?.["type"], "stream.ended");
    assertEquals(ended?.["outcome"], "failed");
    assertEquals(ended?.["code"], "model.fenced");
    assertEquals(other.requests.length, 0);
  } finally {
    await server.close();
    await other.close();
  }
});

Deno.test("a start message that does not read is refused by the field's name, with no value in the answer", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaText.sse"));
  const worker = await startFenced("../src/streamWorker.ts", `127.0.0.1:${server.port}`);
  try {
    const answered = nextMessage(worker, (data) => typeof data === "object");
    worker.postMessage({ type: "stream.start", id: 1, key: "sk-secret-value", address: 5 });
    const answer = await answered;
    assertEquals(JSON.stringify(answer).includes("sk-secret-value"), false);
    assertEquals(ownField(answer, "type"), "stream.refused");
  } finally {
    worker.terminate();
    await server.close();
  }
});

Deno.test("an address with plain http beyond this computer ends the turn with the address code, nothing sent", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaText.sse"));
  try {
    const seen = await runOnWorker("http://example.com/v1", `127.0.0.1:${server.port}`);
    assertEquals(seen.at(-1), {
      type: "stream.ended",
      id: 1,
      outcome: "failed",
      code: "model.address-refused",
    });
    assertEquals(server.requests.length, 0);
  } finally {
    await server.close();
  }
});
