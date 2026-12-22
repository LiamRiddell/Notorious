/**
 * @module
 * Source checks asked of the window (imageRequests.ts, #1905, ADR-0466): `board.mermaid.check`
 * names no block and sends the source with `answer: "check"`; the window's problems answer the
 * agent as they are, a refusal reaches it with its code, and an answer that mixes a check with a
 * picture is refused. Everything that can be refused is refused before a window is asked: a source
 * that is empty, past 50,000 characters or shaped like a script, an input with other fields, and a
 * board no window shows.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { ImageRequest } from "@notorious/protocol";
import {
  CHECK_DIAGRAM_COMMAND,
  type ImageRequestHost,
  ImageRequests,
  MAX_WAITING_IMAGES,
} from "../src/imageRequests.ts";

const BOARD = "01J0000000000000000000000B";

/**
 * A flowchart that reads.
 */
const SOURCE = "flowchart LR\n  a --> b";

/**
 * A host whose window shows `shown`, keeping every request it sends.
 */
function hostShowing(shown: readonly string[]) {
  const sent: ImageRequest[] = [];
  let next = 0;
  const host: ImageRequestHost = {
    showing: (board) => shown.includes(board),
    send: (request) => sent.push(request),
    newId: () => `check-${next++}`,
  };
  return { host, sent };
}

Deno.test("check requests: the source goes to the window with no block, and its problems answer the agent", async () => {
  const { host, sent } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const asked = requests.request(CHECK_DIAGRAM_COMMAND, BOARD, { source: SOURCE });
  assertEquals(sent, [{
    request: "check-0",
    board: BOARD,
    blocks: [],
    scale: 1,
    answer: "check",
    source: SOURCE,
  }]);
  const check = {
    type: "Flowchart",
    problems: [{ message: "Expecting 'NODE'", line: 2, column: 9 }],
  };
  assert(requests.answer({ request: "check-0", image: null, check, refusal: null }));
  assertEquals(await asked, { ok: true, check });
  assertEquals(requests.waiting, 0);
});

Deno.test("check requests: a source that reads is answered with no problem", async () => {
  const { host } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const asked = requests.request(CHECK_DIAGRAM_COMMAND, BOARD, { source: SOURCE });
  const check = { type: "Flowchart", problems: [] };
  requests.answer({ request: "check-0", image: null, check, refusal: null });
  assertEquals(await asked, { ok: true, check });
});

Deno.test("check requests: the window's refusal reaches the agent, and a mixed answer is refused invalid", async () => {
  const { host } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const refused = requests.request(CHECK_DIAGRAM_COMMAND, BOARD, { source: SOURCE });
  requests.answer({
    request: "check-0",
    image: null,
    refusal: { code: "invalid", message: "this window could not read the source" },
  });
  assertEquals(await refused, {
    ok: false,
    code: "invalid",
    message: "this window could not read the source",
  });
  const mixed = requests.request(CHECK_DIAGRAM_COMMAND, BOARD, { source: SOURCE });
  requests.answer({
    request: "check-1",
    image: null,
    check: { type: "Flowchart", problems: [] },
    refusal: { code: "invalid", message: "x" },
  });
  const outcome = await mixed;
  assert(!outcome.ok);
  assertEquals(outcome.code, "invalid");
});

Deno.test("check requests: no window, a full queue and a silent window are refused as pictures are", async () => {
  const none = hostShowing([]);
  const noWindow = await new ImageRequests(none.host).request(CHECK_DIAGRAM_COMMAND, BOARD, {
    source: SOURCE,
  });
  assert(!noWindow.ok);
  assertEquals(noWindow.code, "no_board");
  assertEquals(none.sent, []);
  const { host, sent } = hostShowing([BOARD]);
  const requests = new ImageRequests(host, 10);
  const waiting = Array.from(
    { length: MAX_WAITING_IMAGES },
    () => requests.request(CHECK_DIAGRAM_COMMAND, BOARD, { source: SOURCE }),
  );
  const full = await requests.request(CHECK_DIAGRAM_COMMAND, BOARD, { source: SOURCE });
  assert(!full.ok);
  assertEquals(full.code, "rate_limited");
  assertEquals(sent.length, MAX_WAITING_IMAGES);
  for (const outcome of await Promise.all(waiting)) {
    assert(!outcome.ok);
    assertEquals(outcome.code, "no_board");
  }
});

Deno.test("hostile: a source or an input that cannot be read is refused before any window is asked", async () => {
  const { host, sent } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  await expectPrototypeUntouched(async () => {
    // Each input is refused by the precheck and by the request, and the window hears of none.
    const inputs: unknown[] = [
      {},
      { source: "" },
      { source: "   " },
      { source: "x".repeat(50_001) },
      { source: "flowchart LR\n  a[<script>x</script>] --> b" },
      { source: "flowchart LR\n  a[java\u200Bscript:x] --> b" },
      { source: "flowchart LR\n  a[<b onclick=1>] --> b" },
      { source: SOURCE, blocks: ["n1"] },
      { source: 12 },
      null,
      ...PROTOTYPE_WORDS.map((word) => ({ [word]: SOURCE })),
    ];
    for (const input of inputs) {
      const outcome = await requests.request(CHECK_DIAGRAM_COMMAND, BOARD, input);
      assert(!outcome.ok, JSON.stringify(input)?.slice(0, 60));
      assertEquals(outcome.code, "invalid");
      assertEquals(requests.precheck(CHECK_DIAGRAM_COMMAND, input)?.ok, false);
    }
  });
  assertEquals(sent, []);
  assertEquals(requests.precheck(CHECK_DIAGRAM_COMMAND, { source: SOURCE }), null);
});
