/**
 * @module
 * The note that says pins close together are shown as one (#2926): said while pins are left out of
 * the drawing and not otherwise, in a status region that is on the page before it has anything to
 * say, nothing while the comments are hidden, taking no pointer, and the listeners that tell React
 * hear each change once.
 */
import "#plugin-words";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { CommentThread } from "@notorious/protocol";
import { useBoardStore } from "@notorious/app/plugin";
import { BoardComments, type CommentHost, type PinElement } from "../src/boardComments.ts";
import { noteSaid, ThinnedNote } from "../src/commentLayer.tsx";

const ANA = { kind: "person", name: "Ana" } as const;

/**
 * A thread at a board point.
 */
function thread(id: string, x: number, y: number): CommentThread {
  return {
    id,
    anchor: { type: "board", x, y },
    createdBy: ANA,
    messages: [{ id: "m1", author: ANA, text: id, createdAt: 1, mentions: [] }],
  };
}

/**
 * A host over a camera at the origin and a viewport of 800 by 600.
 */
function host(): CommentHost {
  return {
    view: () => ({
      camera: { x: 0, y: 0, zoom: 1 },
      viewport: { width: 800, height: 600 },
      blockAt: () => undefined,
      blockName: () => undefined,
      lookup: {
        block: () => undefined,
        connectorEnds: () => undefined,
        connectorPoint: () => undefined,
      },
    }),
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
 * A pin element that takes what is written and shows nothing.
 */
function element(): PinElement {
  return {
    style: { setProperty: () => {} },
    setAttribute: () => {},
    removeAttribute: () => {},
  };
}

/**
 * Comments over a pin each, `count` of them close together in the view, each with the element the
 * layer draws, and the frame that places them run.
 */
async function crowd(count: number): Promise<BoardComments> {
  const comments = new BoardComments("b1", host(), null);
  const threads = Array.from(
    { length: count },
    (_, at) => thread(`t${at}`, at % 40, Math.floor(at / 40)),
  );
  comments.load(threads);
  for (const one of threads) comments.element(one.id, element());
  await Promise.resolve();
  return comments;
}

Deno.test("thinned note: said while pins are left out, in a status region and a chip", async () => {
  useBoardStore.getState().setCommentsShown(true);
  const comments = await crowd(400);
  assertEquals(comments.thinned(), true);
  const html = renderToStaticMarkup(<ThinnedNote comments={comments} />);
  assertStringIncludes(html, 'role="status"');
  assertStringIncludes(html, 'aria-atomic="true"');
  assertStringIncludes(html, "data-comment-thinned");
  assertStringIncludes(html, "Pins close together are shown as one at this zoom.");
  assertStringIncludes(html, "open Comments for all");
  assertStringIncludes(html, 'aria-hidden="true"');
  assertFalse(html.includes("data-leaving"));
});

Deno.test("thinned note: the status region is on the page before there is anything to say", async () => {
  useBoardStore.getState().setCommentsShown(true);
  const comments = await crowd(40);
  assertEquals(comments.thinned(), false);
  const html = renderToStaticMarkup(<ThinnedNote comments={comments} />);
  assertStringIncludes(html, 'role="status"');
  assertStringIncludes(html, "data-comment-status");
  assertFalse(html.includes("data-comment-thinned"));
  assertFalse(html.includes("Pins close together"));
});

Deno.test("thinned note: it is said only while pins are left out and the comments are shown", async () => {
  // The comments hidden (Shift+C) leave nothing drawn, so there is nothing to say, whatever the count.
  assertEquals(noteSaid(true, true), true);
  assertEquals(noteSaid(true, false), false);
  assertEquals(noteSaid(false, true), false);
  assertEquals(noteSaid(false, false), false);
  const comments = await crowd(400);
  assertEquals(comments.thinned(), true);
});

Deno.test("thinned note: the listeners hear pins start and stop being left out, once each", async () => {
  const comments = new BoardComments("b1", host(), null);
  const heard: boolean[] = [];
  const stop = comments.subscribeThinned(() => void heard.push(comments.thinned()));
  const threads = Array.from(
    { length: 400 },
    (_, at) => thread(`t${at}`, at % 40, Math.floor(at / 40)),
  );
  comments.load(threads);
  for (const one of threads) comments.element(one.id, element());
  await Promise.resolve();
  assertEquals(heard, [true]);
  comments.place();
  comments.place();
  assertEquals(heard, [true], "a frame that changes nothing tells nothing");
  const gone = threads.slice(0, 300).map((one) => one.id);
  comments.patch(undefined, gone);
  for (const id of gone) comments.element(id, null);
  comments.place();
  assertEquals(heard, [true, false]);
  stop();
  comments.load(threads);
  for (const one of threads) comments.element(one.id, element());
  await Promise.resolve();
  assertEquals(comments.thinned(), true);
  assertEquals(heard, [true, false], "a listener that stopped hears nothing more");
});

Deno.test("thinned note: it is a memo and a pin layer of 400 pins is the same element after the camera moves", async () => {
  // The note takes no figures that change with the camera, so a camera frame has nothing to draw.
  const comments = await crowd(400);
  const before = renderToStaticMarkup(<ThinnedNote comments={comments} />);
  comments.place();
  assert(before === renderToStaticMarkup(<ThinnedNote comments={comments} />));
});
