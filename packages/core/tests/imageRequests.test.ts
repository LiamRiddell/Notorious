import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { type ImageRequest, MAX_PICTURE_BLOCKS } from "@notorious/protocol";
import {
  COPY_IMAGE_COMMAND,
  type ImageRequestHost,
  ImageRequests,
  MAX_WAITING_IMAGES,
} from "../src/imageRequests.ts";

const BOARD = "01J0000000000000000000000B";

const IMAGE = { data: "iVBORw==", width: 10, height: 8, scale: 2, scaledDown: false };

/**
 * A host whose window shows `shown`, keeping every request it sends.
 */
function hostShowing(shown: readonly string[]) {
  const sent: ImageRequest[] = [];
  let next = 0;
  const host: ImageRequestHost = {
    showing: (board) => shown.includes(board),
    send: (request) => sent.push(request),
    newId: () => `image-${next++}`,
  };
  return { host, sent };
}

Deno.test("image requests: no window showing the board refuses at once and sends nothing", async () => {
  const { host, sent } = hostShowing([]);
  const requests = new ImageRequests(host);
  const outcome = await requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"] });
  assert(!outcome.ok);
  assertEquals(outcome.code, "no_board");
  assert(outcome.message.includes(BOARD));
  assertEquals(sent, []);
  assertEquals(requests.waiting, 0);
});

Deno.test("image requests: the window's picture answers the agent, at the scale asked or 2", async () => {
  const { host, sent } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const asked = requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1", "n2"] });
  assertEquals(sent, [{ request: "image-0", board: BOARD, blocks: ["n1", "n2"], scale: 2 }]);
  assertEquals(requests.waiting, 1);
  assert(requests.answer({ request: "image-0", image: IMAGE, refusal: null }));
  assertEquals(await asked, { ok: true, image: IMAGE });
  assertEquals(requests.waiting, 0);
  const thrice = requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"], scale: 3 });
  assertEquals(sent[1]?.scale, 3);
  requests.answer({ request: "image-1", image: { ...IMAGE, scale: 3 }, refusal: null });
  assert((await thrice).ok);
});

Deno.test("image requests: the window's refusal reaches the agent with its code", async () => {
  const { host } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const asked = requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["gone"] });
  requests.answer({
    request: "image-0",
    image: null,
    refusal: { code: "missing", message: "none of the blocks named is on the board" },
  });
  assertEquals(await asked, {
    ok: false,
    code: "missing",
    message: "none of the blocks named is on the board",
  });
});

Deno.test("image requests: an answer with both a picture and a refusal, or neither, is refused invalid", async () => {
  const { host } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const both = requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"] });
  requests.answer({
    request: "image-0",
    image: IMAGE,
    refusal: { code: "invalid", message: "x" },
  });
  const neither = requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"] });
  requests.answer({ request: "image-1", image: null, refusal: null });
  for (const outcome of [await both, await neither]) {
    assert(!outcome.ok);
    assertEquals(outcome.code, "invalid");
  }
});

Deno.test("image requests: an answer to a request no longer waiting changes nothing", async () => {
  const { host } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const asked = requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"] });
  assert(requests.answer({ request: "image-0", image: IMAGE, refusal: null }));
  // The window sends it again after resuming its events, and a request never made.
  assertEquals(requests.answer({ request: "image-0", image: IMAGE, refusal: null }), false);
  assertEquals(requests.answer({ request: "never", image: IMAGE, refusal: null }), false);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(requests.answer({ request: word, image: IMAGE, refusal: null }), false, word);
  }
  assert((await asked).ok);
});

Deno.test("image requests: a window that does not answer in time is refused no_board", async () => {
  const { host } = hostShowing([BOARD]);
  const requests = new ImageRequests(host, 5);
  const outcome = await requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"] });
  assert(!outcome.ok);
  assertEquals(outcome.code, "no_board");
  assert(outcome.message.includes("did not paint"));
  assertEquals(requests.waiting, 0);
  // Its answer, late, finds nothing waiting.
  assertEquals(requests.answer({ request: "image-0", image: IMAGE, refusal: null }), false);
});

Deno.test("image requests: past the most that may wait, an agent is refused rate_limited", async () => {
  const { host, sent } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const waiting = Array.from(
    { length: MAX_WAITING_IMAGES },
    () => requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"] }),
  );
  const refused = await requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"] });
  assert(!refused.ok);
  assertEquals(refused.code, "rate_limited");
  assertEquals(sent.length, MAX_WAITING_IMAGES);
  // Closing refuses every one still waiting.
  requests.refuseAll("the app is closing");
  for (const outcome of await Promise.all(waiting)) {
    assertEquals(outcome, { ok: false, code: "no_board", message: "the app is closing" });
  }
  assertEquals(requests.waiting, 0);
});

Deno.test("image requests: hostile input is refused invalid before any window is asked", async () => {
  await expectPrototypeUntouched(async () => {
    const { host, sent } = hostShowing([BOARD]);
    const requests = new ImageRequests(host);
    const inputs: unknown[] = [
      null,
      {},
      { blocks: [] },
      { blocks: ["n1", "n1"] },
      { blocks: Array.from({ length: 10_001 }, (_, at) => `n${at}`) },
      { blocks: ["n1"], scale: 0 },
      { blocks: ["n1"], scale: 5 },
      { blocks: ["n1"], scale: 2.5 },
      { blocks: ["n1"], scale: Number.NaN },
      { blocks: ["n1"], extra: true },
      JSON.parse('{"blocks":["n1"],"__proto__":{"polluted":true}}'),
      ...TEXT_EDGES.map((text) => ({ blocks: [text] })),
    ];
    for (const input of inputs) {
      const outcome = await requests.request(COPY_IMAGE_COMMAND, BOARD, input);
      assert(!outcome.ok, JSON.stringify(input)?.slice(0, 80));
      assertEquals(outcome.code, "invalid");
    }
    for (const word of ["board.block.read", "", ...PROTOTYPE_WORDS]) {
      const outcome = await requests.request(word, BOARD, { blocks: ["n1"] });
      assert(!outcome.ok && outcome.code === "invalid", word);
    }
    assertEquals(sent, []);
    // Prototype words are ordinary ids, painted like any other.
    const asked = requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: [...PROTOTYPE_WORDS] });
    assertEquals(sent[0]?.blocks, [...PROTOTYPE_WORDS]);
    requests.refuseAll("done");
    assert(!(await asked).ok);
  });
});

Deno.test("image requests: a whole board of 10,000 blocks is asked of the window (#564)", () => {
  const { host, sent } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const blocks = Array.from({ length: 10_000 }, (_, at) => `n${at}`);
  void requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks });
  assertEquals(sent[0]?.blocks.length, 10_000);
  requests.refuseAll("done");
});

Deno.test("image requests: comment pins are asked for only when the agent or the export asks (#208)", async () => {
  const { host, sent } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  void requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"], comments: true });
  void requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"], comments: false });
  void requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"] });
  assertEquals(sent.map((request) => request.comments), [true, undefined, undefined]);
  const odd = await requests.request(COPY_IMAGE_COMMAND, BOARD, {
    blocks: ["n1"],
    comments: "yes",
  });
  assert(!odd.ok);
  assertEquals(odd.code, "invalid");
});

Deno.test("image requests: a preview names its halvings and no scale; refused at once without a window (#160)", async () => {
  const { host, sent } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const asked = requests.requestPreview(BOARD, ["n1", "n2"], "dark", 1);
  assertEquals(sent, [{
    request: "image-0",
    board: BOARD,
    blocks: ["n1", "n2"],
    scale: 1,
    theme: "dark",
    preview: 1,
  }]);
  const area = { x: 0, y: 0, w: 100, h: 50 };
  requests.answer({ request: "image-0", image: { ...IMAGE, area }, refusal: null });
  assertEquals(await asked, { ok: true, image: { ...IMAGE, area } });
  const none = hostShowing([]);
  const refused = await new ImageRequests(none.host).requestPreview(BOARD, ["n1"], "light");
  assert(!refused.ok);
  assertEquals(refused.code, "no_board");
  assertEquals(none.sent, []);
});

Deno.test("image requests: a preview of no blocks or too many is refused before any window is asked (#160)", async () => {
  const { host, sent } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const none = await requests.requestPreview(BOARD, [], "light");
  assert(!none.ok);
  assertEquals(none.code, "invalid");
  const many = await requests.requestPreview(
    BOARD,
    Array.from({ length: 10_001 }, (_, index) => String(index).padStart(26, "0")),
    "light",
  );
  assert(!many.ok);
  assertEquals(many.code, "invalid");
  assertEquals(sent, []);
});

Deno.test("image requests: previews share the limit of pictures waiting at once (#160)", async () => {
  const { host } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const waiting = Array.from(
    { length: MAX_WAITING_IMAGES },
    () => requests.requestPreview(BOARD, ["n1"], "light"),
  );
  const over = await requests.requestPreview(BOARD, ["n1"], "light");
  assert(!over.ok);
  assertEquals(over.code, "rate_limited");
  requests.refuseAll("done");
  await Promise.all(waiting);
});

Deno.test("image requests: a limited reader's boards go to the window, and a whole-vault reader's do not", async () => {
  const { host, sent } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const OTHER = "01J0000000000000000000000C";
  const limited = requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"] }, [
    BOARD,
    OTHER,
    BOARD,
  ]);
  // Listed once each, in order, so the window hides a card to any other board.
  assertEquals(sent[0]?.visible, [BOARD, OTHER]);
  requests.answer({ request: "image-0", image: IMAGE, refusal: null });
  await limited;
  const whole = requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"] });
  assertEquals(Object.hasOwn(sent[1] ?? {}, "visible"), false);
  requests.answer({ request: "image-1", image: IMAGE, refusal: null });
  await whole;
  // An agent that may use no board at all sees none: an empty list is still a list.
  const none = requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"] }, []);
  assertEquals(sent[2]?.visible, []);
  requests.answer({ request: "image-2", image: IMAGE, refusal: null });
  await none;
});

Deno.test("image requests: a scope too large to send is refused before any window is asked", async () => {
  const { host, sent } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  const many = Array.from(
    { length: MAX_PICTURE_BLOCKS + 1 },
    (_, index) => String(index).padStart(26, "0"),
  );
  const outcome = await requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"] }, many);
  assert(!outcome.ok);
  assertEquals(outcome.code, "invalid");
  assertEquals(sent, []);
  assertEquals(requests.waiting, 0);
});

Deno.test("image requests: a scope entry that is no board id is dropped, not sent", async () => {
  const { host, sent } = hostShowing([BOARD]);
  const requests = new ImageRequests(host);
  await expectPrototypeUntouched(async () => {
    const asked = requests.request(COPY_IMAGE_COMMAND, BOARD, { blocks: ["n1"] }, [
      ...PROTOTYPE_WORDS,
      ...TEXT_EDGES,
      BOARD,
    ]);
    // Everything that cannot be a card's target is left out, so the window can read the request.
    assertEquals(sent[0]?.visible, [BOARD]);
    requests.answer({ request: "image-0", image: IMAGE, refusal: null });
    await asked;
  });
});
