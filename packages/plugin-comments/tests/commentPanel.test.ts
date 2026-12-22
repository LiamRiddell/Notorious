/**
 * @module
 * Resolved threads, read points and the Comments panel (#209, ADR-0188): a pin's tone (unread,
 * read, resolved), the badge count, the panel's search, filter, sort and resolved switch, the rows
 * in view of a 20,000-thread list, a thread opened marking itself read, a click in the panel
 * gliding to the pin, and the commands the controls run (the panel's window of rows is the virtual
 * list's, tested in packages/app/tests/rowWindowRows.test.ts). Hostile: prototype words as ids and
 * names, markup and look-alike text in a search, numbers that are not finite, a list of 20,000.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import type { CommentThread } from "@notorious/protocol";
import { BoardComments, type CommentHost, readMap } from "../src/boardComments.ts";
import {
  filterOf,
  PANEL_DEFAULT,
  PANEL_ROW_HEIGHT,
  panelThreads,
  pinTone,
  placeLabel,
  sortOf,
  threadMatches,
  unreadThreads,
} from "../src/commentModel.ts";
import { drawnThreads, pinLabel, pinState } from "../src/commentLayer.tsx";
import { commentsButtonLabel } from "../src/commentsPanel.tsx";

const ANA = { kind: "person", name: "Ana" } as const;
const BEN = { kind: "person", name: "Ben" } as const;

/**
 * A thread by `by` with messages at the times given, each from `by` unless `others` names the
 * indexes written by Ben.
 */
function thread(
  id: string,
  times: readonly number[],
  by: typeof ANA | typeof BEN = BEN,
  text = `Text of ${id}`,
): CommentThread {
  return {
    id,
    anchor: { type: "board", x: 10, y: 10 },
    createdBy: by,
    messages: times.map((createdAt, at) => ({
      id: `${id}m${at}`,
      author: by,
      text,
      createdAt,
      mentions: [],
    })),
  };
}

/**
 * A host recording the commands it runs and the places it glides to.
 */
function host() {
  // A camera at the origin over an empty board that names no block; links followed are not
  // recorded here.
  const runs: string[] = [];
  const glides: { x: number; y: number }[] = [];
  const made: CommentHost = {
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
    follow: () => {},
    run: (command) => {
      runs.push(command);
      return Promise.resolve(true);
    },
    me: () => ANA,
    peers: () => [],
    newId: () => "n1",
    glideTo: (point) => void glides.push(point),
    copyLink: () => void runs.push("app.comment.copy_link"),
  };
  return { made, runs, glides };
}

Deno.test("pin tone: unread while others wrote past the read point, resolved over both", () => {
  const theirs = thread("a", [1, 2]);
  assertEquals(pinTone(theirs, undefined, ANA), "unread");
  assertEquals(pinTone(theirs, "am1", ANA), "read");
  assertEquals(pinTone(theirs, "am0", ANA), "unread");
  assertEquals(
    pinTone(thread("b", [1], ANA), undefined, ANA),
    "read",
    "your own is never unread",
  );
  assertEquals(
    pinTone(theirs, undefined, null),
    "read",
    "no reader, nothing unread",
  );
  const resolved = { ...theirs, resolved: { by: ANA, at: 9 } };
  assertEquals(pinTone(resolved, undefined, ANA), "resolved");
});

Deno.test("badge: counts threads with unread messages, resolved ones left out", () => {
  const threads = [
    thread("a", [1]),
    thread("b", [1]),
    { ...thread("c", [1]), resolved: { by: ANA, at: 2 } },
    thread("d", [1], ANA),
  ];
  assertEquals(unreadThreads(threads, new Map(), ANA), 2);
  assertEquals(unreadThreads(threads, new Map([["a", "am0"]]), ANA), 1);
  assertEquals(unreadThreads(threads, new Map(), null), 0);
  assertEquals(unreadThreads([], new Map(), ANA), 0);
});

Deno.test("pin look: blue unread, card read, gray resolved, a label that says which", () => {
  // The state names the sheet's rule (COMMENT_PIN_CSS): selection, card, muted, dashed.
  assertEquals(pinState("unread", false), "unread");
  assertEquals(pinState("resolved", false), "resolved");
  assertEquals(pinState("read", false), "read");
  assertEquals(pinState("unread", true), "draft", "a draft stays plain");
  const one = thread("a", [1]);
  assertEquals(pinLabel(one, "unread"), "Comment, Ben, 1 message, unread");
  assertEquals(
    pinLabel(one, "resolved"),
    "Comment, Ben, 1 message, resolved",
  );
  assertEquals(pinLabel(one), "Comment, Ben, 1 message");
  assertEquals(pinLabel(undefined), "New comment");
  // The label is said through the translate function it is given: the drawing component's own,
  // which is what makes the pin draw again with the language.
  const said: string[] = [];
  const spy = (id: string) => {
    said.push(id);
    return `<${id}>`;
  };
  assertEquals(pinLabel(one, "read", spy), "<thr.pin>");
  assertEquals(pinLabel(undefined, "read", spy), "<thr.newComment>");
  assertEquals(said, ["thr.pin", "thr.newComment"]);
  // A hostile author name is plain text and cut: no direction mark, no zero-width letter, no
  // thousand letters in a label.
  const hostile = pinLabel({
    ...one,
    createdBy: { kind: "person", name: `\u202eBen\u200b${"x".repeat(1000)}` },
  });
  assert(!hostile.includes("\u202e") && !hostile.includes("\u200b"), "hidden characters out");
  assert(hostile.length < 200, `${hostile.length} letters`);
  // An agent's thread says so, since its badge is only drawn (#208).
  assertEquals(
    pinLabel({ ...one, createdBy: { kind: "agent", name: "Scout" } }),
    "Comment, Scout (agent), 1 message",
  );
});

Deno.test("panel search: every word, any case, as plain text", () => {
  const found = thread("a", [1], BEN, "Check the <b>budget</b> line");
  assertEquals(threadMatches(found, ""), true);
  assertEquals(threadMatches(found, "   "), true);
  assertEquals(threadMatches(found, "BUDGET line"), true);
  assertEquals(threadMatches(found, "ben"), true, "a writer's name");
  assertEquals(threadMatches(found, "<b>"), true, "markup is only characters");
  assertEquals(threadMatches(found, "budget missing"), false);
  assertEquals(threadMatches(found, ".*"), false, "not a pattern");
  assertEquals(
    threadMatches(thread("a", [1], BEN, "é"), "é"),
    true,
    "one Unicode form",
  );
  assertEquals(
    threadMatches(thread("a", [1], BEN, "pay​ment"), "payment"),
    false,
  );
});

Deno.test("panel list: resolved hidden until asked for, filters, sorts and ties", () => {
  const base = thread("m", [5]);
  const mention = {
    ...base,
    messages: base.messages.map((message) => ({ ...message, mentions: [ANA] })),
  };
  const threads = [
    thread("a", [1, 4], BEN, "Quarterly budget"),
    thread("b", [3], ANA),
    mention,
    { ...thread("r", [2]), resolved: { by: ANA, at: 3 } },
  ];
  const ids = (
    query: Partial<typeof PANEL_DEFAULT>,
    reads = new Map<string, string>(),
  ) =>
    panelThreads(threads, reads, ANA, { ...PANEL_DEFAULT, ...query }).map((
      one,
    ) => one.id);
  assertEquals(ids({}), ["m", "a", "b"], "newest first, resolved left out");
  assertEquals(ids({ sort: "oldest" }), ["b", "a", "m"]);
  assertEquals(
    ids({ resolved: true, sort: "oldest" }),
    ["r", "b", "a", "m"],
  );
  assertEquals(ids({ filter: "mine" }), ["b"]);
  assertEquals(ids({ filter: "mentions" }), ["m"]);
  assertEquals(ids({ filter: "unread" }), ["m", "a"]);
  assertEquals(ids({ filter: "unread" }, new Map([["a", "am1"]])), ["m"]);
  assertEquals(ids({ text: "quarterly BUDGET" }), ["a"]);
  assertEquals(ids({ text: "nothing like this" }), []);
  // Two threads with the same newest time keep one order.
  const tied = [thread("y", [1]), thread("x", [1])];
  assertEquals(
    panelThreads(tied, new Map(), ANA, PANEL_DEFAULT).map((one) => one.id),
    ["x", "y"],
  );
});

Deno.test("panel controls: a value that names no filter or sort reads as the first", () => {
  assertEquals(filterOf("unread"), "unread");
  assertEquals(filterOf("mine"), "mine");
  assertEquals(filterOf("mentions"), "mentions");
  for (const word of ["", "all", "ALL", ...PROTOTYPE_WORDS]) {
    assertEquals(filterOf(word), "all");
  }
  assertEquals(sortOf("oldest"), "oldest");
  for (const word of ["", "newest", "Oldest", ...PROTOTYPE_WORDS]) {
    assertEquals(sortOf(word), "newest");
  }
});

Deno.test("panel: 20,000 threads are filtered quickly", () => {
  const threads = Array.from(
    { length: 20_000 },
    (_, at) => thread(`t${at}`, [at]),
  );
  const started = performance.now();
  const rows = panelThreads(threads, new Map(), ANA, {
    ...PANEL_DEFAULT,
    text: "text of t19",
  });
  assertFasterThan(performance.now() - started, 500, "under half a second");
  assert(rows.length > 0);
});

Deno.test("board comments (#209): load takes read points, a patch replaces them", () => {
  const comments = new BoardComments("b1", host().made, null);
  comments.load([thread("a", [1, 2])], [{ thread: "a", message: "am0" }]);
  assertEquals(comments.tone("a"), "unread");
  assertEquals(comments.unread(), 1);
  comments.patchReads([{ thread: "a", message: "am1" }]);
  assertEquals(comments.tone("a"), "read");
  assertEquals(comments.unread(), 0);
  const before = comments.state();
  comments.patchReads(undefined);
  assert(
    comments.state() === before,
    "a patch without read points changes nothing",
  );
  assertEquals(comments.tone("gone"), "read");
});

Deno.test("board comments (#209): opening an unread thread marks it read, a read one does not", () => {
  const { made, runs } = host();
  const comments = new BoardComments("b1", made, null);
  comments.load([thread("a", [1]), thread("b", [1], ANA)]);
  comments.show("b");
  assertEquals(runs, []);
  comments.show("a");
  assertEquals(runs, ["board.comment.mark_read"]);
  comments.show(null);
  assertEquals(runs.length, 1);
});

Deno.test("board comments (#209): controls run the board's commands", async () => {
  const { made, runs } = host();
  const comments = new BoardComments("b1", made, null);
  comments.load([thread("a", [1])]);
  await comments.resolve("a", true);
  await comments.resolve("a", false);
  await comments.markUnread("a");
  await comments.markRead("a");
  await comments.markAllRead();
  assertEquals(runs, [
    "board.comment.resolve",
    "board.comment.reopen",
    "board.comment.mark_unread",
    "board.comment.mark_read",
    "board.comment.mark_all_read",
  ]);
});

Deno.test("board comments (#209): a click in the panel glides to the pin and opens the card", () => {
  const { made, glides } = host();
  const comments = new BoardComments("b1", made, null);
  comments.load([thread("a", [1], ANA)]);
  comments.focus("a");
  assertEquals(glides, [{ x: 10, y: 10 }]);
  assertEquals(comments.state().open, "a");
  comments.focus("nothing");
  assertEquals(glides.length, 1, "no pin, no glide");
  assertEquals(comments.state().open, "nothing");
});

Deno.test("board comments (#209): hostile: read points named like prototype properties", () => {
  const points = PROTOTYPE_WORDS.map((word) => ({
    thread: word,
    message: `${word}m0`,
  }));
  const reads = readMap(points);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(reads.get(word), `${word}m0`);
  }
  assertEquals(
    readMap([{ thread: "a", message: "x" }, { thread: "a", message: "y" }]).get(
      "a",
    ),
    "y",
  );
  const comments = new BoardComments("b1", host().made, null);
  comments.load(PROTOTYPE_WORDS.map((word) => thread(word, [1])), points);
  assertEquals(comments.unread(), 0);
  assertEquals(Reflect.get(Object.prototype, "polluted"), undefined);
});

Deno.test("Comments button: its name says how many threads are unread, up to 99+", () => {
  assertEquals(commentsButtonLabel(0), "Comments");
  assertEquals(commentsButtonLabel(1), "Comments, 1 unread thread");
  assertEquals(commentsButtonLabel(12), "Comments, 12 unread threads");
  assertEquals(commentsButtonLabel(2000), "Comments, 99+ unread threads");
  // A count that is not a positive number is none.
  assertEquals(commentsButtonLabel(-3), "Comments");
  assertEquals(commentsButtonLabel(NaN), "Comments");
});

Deno.test("panel row place: on canvas, the block's name, on a line, or what was deleted", () => {
  const board = { type: "board", x: 1, y: 2 } as const;
  const block = { type: "block", block: "b1", x: 0.5, y: 0.5 } as const;
  const line = { type: "connector", connector: "c1", along: 0.5 } as const;
  assertEquals(placeLabel(board, undefined, false), "On canvas");
  assertEquals(placeLabel(block, "Launch plan", false), "Launch plan");
  assertEquals(placeLabel(block, "Launch plan", true), "Attached block was deleted");
  assertEquals(placeLabel(block, undefined, false), "Attached block was deleted");
  assertEquals(placeLabel(line, undefined, false), "On a line");
  assertEquals(placeLabel(line, undefined, true), "Attached line was deleted");
  // A name is only text, whatever it holds.
  assertEquals(placeLabel(block, "<b>x</b>", false), "<b>x</b>");
});

Deno.test("pins drawn: resolved only when shown, none when hidden, the open one always", () => {
  const open = thread("a", [1]);
  const done = { ...thread("b", [1]), resolved: { by: ANA, at: 2 } };
  const ids = (shown: boolean, resolved: boolean, opened: string | null = null) =>
    drawnThreads([open, done], opened, shown, resolved).map((one) => one.id);
  assertEquals(ids(true, false), ["a"]);
  assertEquals(ids(true, true), ["a", "b"]);
  assertEquals(ids(false, true), []);
  // The open thread stays drawn, resolved or hidden, so the panel can show where it is.
  assertEquals(ids(false, false, "b"), ["b"]);
  assertEquals(ids(true, false, "b"), ["a", "b"]);
  // An open id that names no thread, or a prototype word, draws nothing more.
  for (const word of ["missing", ...PROTOTYPE_WORDS]) assertEquals(ids(false, false, word), []);
});

Deno.test("panel rows: the row height holds the padding and the four lines of a row (#1113)", () => {
  // 8 + 8 padding, a name line, two excerpt lines and a place line of up to two lines, as the
  // story plays measure in the longer pseudo-language.
  assert(PANEL_ROW_HEIGHT >= 132, "a row is not shorter than the lines it holds");
  assertEquals(Number.isInteger(PANEL_ROW_HEIGHT), true, "whole pixels, so rows never blur");
  // The panel's virtual list windows rows of this height (packages/app/tests/rowWindowRows.test.ts).
  assertEquals(PANEL_ROW_HEIGHT, 132);
});
