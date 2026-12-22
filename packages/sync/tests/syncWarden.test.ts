/**
 * The sync worker's end of the warden port (ADR-0444, #1680): each question waits under its own id
 * for its answer, a failure or its deadline; an answer that does not read, names no question
 * waiting or names a path the pass never asked about settles nothing; a closed port refuses.
 */
import { assertEquals, assertInstanceOf, assertRejects } from "@std/assert";
import { MAX_WARDEN_PATHS, type WardenAsk } from "@notorious/protocol";
import { DisposedError, IOError, TimeoutError } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { ownField } from "@notorious/validation";
import { PROTOTYPE_WORDS } from "#test-kit";
import { NO_WARDEN, PortWarden, type WardenPort } from "../module.ts";

/**
 * A port stand in: keeps every question sent, and lets the test answer as the vault worker.
 */
class FakePort implements WardenPort {
  onmessage: ((event: MessageEvent) => void) | null = null;
  readonly sent: WardenAsk[] = [];
  closed = false;
  /**
   * Answers every question with these paths, or leaves it for the test when null.
   */
  answer: ((ask: WardenAsk) => unknown) | null = null;

  postMessage(message: WardenAsk): void {
    this.sent.push(message);
    const answer = this.answer;
    if (answer !== null) queueMicrotask(() => this.reply(answer(message)));
  }

  close(): void {
    this.closed = true;
  }

  reply(data: unknown): void {
    this.onmessage?.(new MessageEvent("message", { data }));
  }
}

/**
 * Runs `body` with the error log read into `lines`.
 */
async function withLog(body: (lines: string[]) => Promise<void>): Promise<void> {
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    await body(lines);
  } finally {
    unroute();
  }
}

const paths = (count: number) => Array.from({ length: count }, (_, index) => `tree/${index}.chg`);

Deno.test("port warden: an answer vouches for the paths asked about, and held files come back", async () => {
  const port = new FakePort();
  port.answer = (ask) =>
    ask.type === "warden.held"
      ? { type: "warden.answer", id: ask.id, paths: ["tree/held.chg"] }
      : { type: "warden.answer", id: ask.id, paths: ask.paths.slice(0, 1) };
  const warden = new PortWarden(port);
  assertEquals([...await warden.superseded(["a/1", "a/2"])], ["a/1"]);
  assertEquals([...await warden.held()], ["tree/held.chg"]);
  assertEquals(port.sent.map((ask) => ask.id), [1, 2]);
  // An empty list asks nothing.
  assertEquals((await warden.superseded([])).size, 0);
  assertEquals(port.sent.length, 2);
});

Deno.test("port warden: boundary: a long list goes in batches the message schema allows", async () => {
  const port = new FakePort();
  port.answer = (ask) => ({
    type: "warden.answer",
    id: ask.id,
    paths: ask.type === "warden.superseded" ? ask.paths : [],
  });
  const warden = new PortWarden(port);
  const asked = paths(MAX_WARDEN_PATHS * 2 + 1);
  assertEquals((await warden.superseded(asked)).size, asked.length);
  assertEquals(
    port.sent.map((ask) => ask.type === "warden.superseded" ? ask.paths.length : 0),
    [MAX_WARDEN_PATHS, MAX_WARDEN_PATHS, 1],
  );
});

Deno.test("port warden: hostile: an answer naming a path never asked about vouches for nothing", async () => {
  const port = new FakePort();
  port.answer = (ask) => ({
    type: "warden.answer",
    id: ask.id,
    paths: ["notorious.json", "docs/01JB8Q00000000000000000DOC/doc.json", ...PROTOTYPE_WORDS],
  });
  const warden = new PortWarden(port);
  assertEquals((await warden.superseded(["tree/changes/1.chg"])).size, 0);
});

Deno.test("port warden: a failed answer rejects with the vault worker's reason", async () => {
  const port = new FakePort();
  port.answer = (ask) => ({ type: "warden.failed", id: ask.id, reason: "no vault open" });
  const warden = new PortWarden(port);
  const error = await assertRejects(() => warden.held(), IOError);
  assertEquals(error.message.includes("no vault open"), true);
});

Deno.test("port warden: an unanswered question times out, and its late answer settles nothing", async () => {
  const port = new FakePort();
  const warden = new PortWarden(port, 5);
  await assertRejects(() => warden.superseded(["a/1"]), TimeoutError);
  // The answer that arrives after the deadline answers no question waiting.
  port.reply({ type: "warden.answer", id: 1, paths: ["a/1"] });
  port.answer = (ask) => ({ type: "warden.answer", id: ask.id, paths: [] });
  assertEquals((await warden.held()).size, 0);
});

Deno.test("port warden: hostile: a stray or unreadable answer is logged or passed over, never settling", async () => {
  await withLog(async (lines) => {
    const port = new FakePort();
    const warden = new PortWarden(port, 1_000);
    const waiting = warden.superseded(["a/1"]);
    // An answer to no question, one that does not read, a prototype name and an oversized list.
    port.reply({ type: "warden.answer", id: 99, paths: ["a/1"] });
    port.reply({ type: "warden.answer", id: 1 });
    port.reply({ type: "__proto__", id: 1, paths: [] });
    port.reply(JSON.parse('{"__proto__":{"type":"warden.answer"},"id":1,"paths":[]}'));
    port.reply({ type: "warden.answer", id: 1, paths: paths(MAX_WARDEN_PATHS + 1) });
    port.reply({ type: "warden.failed", id: 1, reason: "x".repeat(301) });
    port.reply(null);
    assertEquals(lines.length, 6);
    // The real answer still settles the question.
    port.reply({ type: "warden.answer", id: 1, paths: ["a/1"] });
    assertEquals([...await waiting], ["a/1"]);
  });
});

Deno.test("port warden: closing rejects every question waiting, and every one after", async () => {
  const port = new FakePort();
  const warden = new PortWarden(port, 1_000);
  const first = warden.superseded(["a/1"]);
  const second = warden.held();
  warden.close();
  assertEquals(port.closed, true);
  assertEquals(port.onmessage, null);
  await assertRejects(() => first, DisposedError);
  await assertRejects(() => second, DisposedError);
  await assertRejects(() => warden.held(), DisposedError);
  assertEquals(port.sent.length, 2);
});

Deno.test("port warden: a real message channel carries the questions and answers", async () => {
  const channel = new MessageChannel();
  channel.port2.onmessage = (event) => {
    const id: unknown = ownField(event.data, "id");
    channel.port2.postMessage({ type: "warden.answer", id, paths: ["a/2"] });
  };
  const warden = new PortWarden(channel.port1, 5_000);
  try {
    assertEquals([...await warden.superseded(["a/1", "a/2"])], ["a/2"]);
  } finally {
    warden.close();
    channel.port2.close();
  }
});

Deno.test("no warden vouches for nothing and holds nothing", async () => {
  assertEquals((await NO_WARDEN.superseded(["a/1"])).size, 0);
  assertEquals((await NO_WARDEN.held()).size, 0);
  assertInstanceOf(await NO_WARDEN.held(), Set);
});

Deno.test("port warden: held names only the chunk files a pass is about to send, in batches the schema allows", async () => {
  const port = new FakePort();
  // The vault worker holds the first chunk of every batch it is asked about.
  port.answer = (ask) => ({
    type: "warden.answer",
    id: ask.id,
    paths: ask.type === "warden.held" ? (ask.paths ?? []).slice(0, 1) : [],
  });
  const warden = new PortWarden(port);
  const chunk = (index: number) =>
    `docs/01JB8Q00000000000000000DOC/changes/R/${chunkNumber(index)}.chg`;
  const chunks = Array.from({ length: MAX_WARDEN_PATHS * 2 + 5 }, (_, index) => chunk(index + 1));
  // Files that are no chunk's, hostile names among them, are never put to the vault worker.
  const others = ["notorious.json", "assets/blobs/x", "docs/a/doc.json", ...PROTOTYPE_WORDS];
  const held = await warden.held([...others, ...chunks]);
  const asked = port.sent.flatMap((ask) => ask.type === "warden.held" ? ask.paths ?? [] : []);
  assertEquals(asked.length, chunks.length);
  assertEquals(asked.some((path) => !path.endsWith(".chg")), false);
  assertEquals(
    port.sent.every((ask) =>
      (ask.type !== "warden.held") || (ask.paths ?? []).length <= MAX_WARDEN_PATHS
    ),
    true,
  );
  assertEquals(port.sent.length, 3);
  assertEquals(held.size, 3);
  // Nothing to ask about still asks once, for the files already held.
  const none = await warden.held([]);
  assertEquals(none.size, 0);
  assertEquals(port.sent.length, 4);
});

/**
 * A chunk file's six digit number.
 */
function chunkNumber(index: number): string {
  return String(index).padStart(6, "0");
}
