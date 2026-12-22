/**
 * @module
 * What keeps a board of 10,000 comments from drawing every pin on each change (#2983): a pin reads
 * its own thread and its own tone, so a patch to one thread leaves every other pin's snapshot the
 * very same value, and the pin is a memo over values. Hostile: thousands of threads, a patch for
 * a thread already gone, ids that name prototype properties, a layer drawn with no comments.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { CommentThread } from "@notorious/protocol";
import { useBoardStore } from "@notorious/app/plugin";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BoardComments, type CommentHost } from "../src/boardComments.ts";
import { CommentLayer, PinView } from "../src/commentLayer.tsx";
import { FIRST_PINS, PINS_PER_FRAME, pinsMounted } from "../src/pinMounting.ts";

const ANA = { kind: "person", name: "Ana" } as const;
const BEN = { kind: "person", name: "Ben" } as const;

/**
 * A thread at a board point.
 */
function thread(id: string, at: number): CommentThread {
  return {
    id,
    anchor: { type: "board", x: at % 100, y: Math.floor(at / 100) },
    createdBy: ANA,
    messages: [{ id: "m1", author: ANA, text: id, createdAt: 1, mentions: [] }],
  };
}

/**
 * A host with no scene and Ana at the keyboard.
 */
function host(): CommentHost {
  return {
    view: () => null,
    run: () => Promise.resolve(true),
    follow: () => {},
    me: () => ANA,
    peers: () => [],
    newId: () => "d",
    glideTo: () => {},
    copyLink: () => {},
  };
}

/**
 * Comments holding `count` threads.
 */
function crowd(count: number): BoardComments {
  const comments = new BoardComments("b1", host(), null);
  comments.load(Array.from({ length: count }, (_, at) => thread(`t${at}`, at)));
  return comments;
}

Deno.test("pin view: a patch to one thread leaves every other pin's thread and tone as they were", () => {
  const comments = crowd(10_000);
  const others = ["t0", "t1", "t5000", "t9999"];
  const threadsBefore = others.map((id) => comments.threadOf(id));
  const tonesBefore = others.map((id) => comments.tone(id));
  comments.patch([{ ...thread("t2", 2), createdBy: BEN }], undefined);
  assert(comments.threadOf("t2")?.createdBy === BEN, "the patched thread is the new one");
  others.forEach((id, at) => {
    assert(comments.threadOf(id) === threadsBefore[at], `${id} is the same thread object`);
    assertEquals(comments.tone(id), tonesBefore[at]);
  });
});

Deno.test("pin view: opening a card and marking reads change no other pin's thread", () => {
  const comments = crowd(2_000);
  const before = comments.threadOf("t10");
  comments.show("t11");
  comments.patchReads([{ thread: "t11", message: "m1" }]);
  assert(comments.threadOf("t10") === before);
  assertEquals(comments.state().open, "t11");
});

Deno.test("pin view: a patch for a thread that is gone and prototype names change nothing", () => {
  const comments = crowd(10);
  const before = comments.threadOf("t3");
  comments.patch(undefined, ["nothing", ...PROTOTYPE_WORDS]);
  assert(comments.threadOf("t3") === before);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(comments.threadOf(word), undefined);
    assertEquals(comments.tone(word), "read");
  }
});

Deno.test("pin view: the pin is a memo, so a layer drawn again with the same values draws none", () => {
  assertEquals(Reflect.get(PinView, "$$typeof"), Symbol.for("react.memo"));
});

Deno.test("pin view: a board of 3,000 comments draws the first pins at once and the rest frame by frame", () => {
  useBoardStore.getState().setCommentsShown(true);
  const html = renderToStaticMarkup(<CommentLayer comments={crowd(3_000)} />);
  assertEquals((html.match(/data-comment-pin="/g) ?? []).length, FIRST_PINS);
});

Deno.test("pin view: a board of up to the first pins draws every pin at once, and none for no comments", () => {
  useBoardStore.getState().setCommentsShown(true);
  const whole = renderToStaticMarkup(<CommentLayer comments={crowd(FIRST_PINS)} />);
  assertEquals((whole.match(/data-comment-pin="/g) ?? []).length, FIRST_PINS);
  const empty = renderToStaticMarkup(<CommentLayer comments={crowd(0)} />);
  assertFalse(empty.includes("data-comment-pin"));
});

Deno.test("pin view: the open thread is drawn whatever its place in a board too long to draw at once", () => {
  useBoardStore.getState().setCommentsShown(true);
  const comments = crowd(1_000);
  comments.show("t900");
  const html = renderToStaticMarkup(<CommentLayer comments={comments} />);
  assertEquals((html.match(/data-comment-pin="/g) ?? []).length, FIRST_PINS + 1);
  assert(html.includes('data-comment-pin="t900"'));
});

Deno.test("pin view: pins are mounted a frame at a time, never fewer than before or more than there are", () => {
  assertEquals(pinsMounted(FIRST_PINS, 10_000), FIRST_PINS + PINS_PER_FRAME);
  assertEquals(pinsMounted(0, 10_000), FIRST_PINS + PINS_PER_FRAME);
  assertEquals(pinsMounted(9_950, 10_000), 10_000);
  assertEquals(pinsMounted(5_000, 300), 300);
  let mounted = FIRST_PINS;
  let frames = 0;
  while (mounted < 10_000) {
    const next = pinsMounted(mounted, 10_000);
    assert(next > mounted, "each frame mounts more");
    assert(next - mounted <= PINS_PER_FRAME, "no frame mounts more than its share");
    mounted = next;
    frames++;
  }
  assert(frames <= 70, `10,000 pins take ${frames} frames`);
});

Deno.test("pin view: counts that are not counts mount nothing and never throw", () => {
  for (const total of [0, -1, Number.NaN, Number.NEGATIVE_INFINITY, Number.POSITIVE_INFINITY]) {
    assertEquals(pinsMounted(FIRST_PINS, total), 0);
  }
  assertEquals(pinsMounted(Number.NaN, 1_000), FIRST_PINS + PINS_PER_FRAME);
  assertEquals(pinsMounted(-5, 1_000), FIRST_PINS + PINS_PER_FRAME);
  assertEquals(pinsMounted(Number.POSITIVE_INFINITY, 1_000), FIRST_PINS + PINS_PER_FRAME);
  assertEquals(pinsMounted(12.9, 5), 5);
});
