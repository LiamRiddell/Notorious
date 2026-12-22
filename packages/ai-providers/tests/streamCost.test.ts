/**
 * @module
 * What the adapter costs while a reply streams (ADR-0530 decision 8, the cost reading): 5,000
 * chunks go through the server, the fenced `fetch`, the SDK's parser, the adapter and the turn
 * runner, and the time each one takes is read. The page applies a streamed chunk in under 4 ms
 * (`chat.stream.apply`) and a keystroke takes under 16 ms (`canvas.keystroke`); the adapter runs in
 * a worker, off the page's thread, so the part of the cost that can reach the page is the message
 * per event, and this reading shows the worker produces events far faster than a frame needs them.
 * The bound here is loose on purpose so a slow computer does not fail it; the reading is logged.
 */
import { assertEquals } from "@std/assert";
import { startFixtureServer } from "./fixtureServer.ts";
import { MOVE_TOOL_REQUEST, providerFor, sseOf } from "./support.ts";
import { runTurn } from "../src/turnRunner.ts";
import { assertFasterThan } from "#test-kit";

Deno.test("a long reply streams through the adapter and the turn at a cost far below a frame", async () => {
  // Many small chunks, cut in the middle by the network, then the gap between the events is read.
  const chunks = Array.from({ length: 5000 }, (_, index) => ({
    id: "c",
    object: "chat.completion.chunk",
    choices: [{ index: 0, delta: { content: `word${index} ` }, finish_reason: null }],
  }));
  const server = startFixtureServer(() => ({
    contentType: "text/event-stream",
    body: sseOf(chunks),
    pieceSize: 1400,
  }));
  try {
    const { provider } = providerFor(server.address);
    const gaps: number[] = [];
    let last = performance.now();
    let events = 0;
    for await (
      const event of runTurn({
        model: provider,
        messages: MOVE_TOOL_REQUEST.messages,
        tools: [],
        executeTool: () => Promise.resolve({ ok: true, text: "" }),
        signal: new AbortController().signal,
      })
    ) {
      if (event.type !== "text") continue;
      const now = performance.now();
      gaps.push(now - last);
      last = now;
      events += 1;
    }
    assertEquals(events, 5000);
    gaps.sort((earlier, later) => earlier - later);
    const p95 = gaps[Math.floor(gaps.length * 0.95)] ?? 0;
    const mean = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
    // The reading goes to the test output, where the pull request quotes it.
    const reading = `reading: 5000 chunks, mean ${(mean * 1000).toFixed(0)} us, ` +
      `p95 ${(p95 * 1000).toFixed(0)} us per event
`;
    Deno.stderr.writeSync(new TextEncoder().encode(reading));
    assertFasterThan(p95, 4, `p95 ${p95} ms per event is past the 4 ms apply budget`);
  } finally {
    await server.close();
  }
});
