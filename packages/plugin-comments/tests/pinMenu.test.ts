/**
 * @module
 * The menu a right-click on a comment pin opens (#1834): which rows a thread allows (Delete only for
 * the writer of its first message, Reopen once resolved, Mark read while unread, Close thread while
 * its card is open), what each row runs, the point it opens at, and the card's delete question that
 * Delete thread asks for. Hostile: look-alike and prototype names, values that are no row, a menu
 * for a thread that is gone, points that are not finite.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import type { CommentAuthor, CommentThread } from "@notorious/protocol";
import { BoardComments, type CommentHost } from "../src/boardComments.ts";
import {
  choosePinRow,
  menuPoint,
  ownsThread,
  PIN_MENU_ROWS,
  type PinMenuFacts,
  pinMenuItems,
} from "../src/pinMenu.tsx";

const ANA = { kind: "person", name: "Ana" } as const;
const BEN = { kind: "person", name: "Ben" } as const;

/**
 * A thread by `by` holding one message.
 */
function thread(id: string, by: CommentAuthor): CommentThread {
  return {
    id,
    anchor: { type: "board", x: 10, y: 10 },
    createdBy: by,
    messages: [{ id: `${id}m0`, author: by, text: `Text of ${id}`, createdAt: 1, mentions: [] }],
  };
}

/**
 * The words of the rows of a menu, in order.
 */
function labels(facts: PinMenuFacts): string[] {
  return pinMenuItems(facts).flatMap((item) =>
    typeof item === "object" && item.type === "item" ? [String(item.label)] : []
  );
}

/**
 * Comments held by a host that records what it runs and the links it copies.
 */
function comments() {
  const runs: string[] = [];
  const copied: string[] = [];
  const host: CommentHost = {
    view: () => null,
    run: (command, input) => {
      runs.push(`${command} ${JSON.stringify(input)}`);
      return Promise.resolve(true);
    },
    follow: () => {},
    me: () => ANA,
    peers: () => [],
    newId: () => "n1",
    glideTo: () => {},
    copyLink: (id) => void copied.push(id),
  };
  const board = new BoardComments("b1", host, null);
  board.load([thread("mine", ANA), thread("theirs", BEN)]);
  return { board, runs, copied };
}

const READ: PinMenuFacts = { open: false, tone: "read", mine: true };

Deno.test("pin menu: the rows of a thread the person started, read and closed", () => {
  assertEquals(labels(READ), [
    "Open thread",
    "Resolve",
    "Mark unread",
    "Copy link to thread",
    "Delete thread",
  ]);
});

Deno.test("pin menu: Close thread while open, Mark read while unread, Reopen once resolved", () => {
  assertEquals(labels({ ...READ, open: true })[0], "Close thread");
  assertEquals(labels({ ...READ, tone: "unread" })[2], "Mark read");
  assertEquals(labels({ ...READ, tone: "resolved" })[1], "Reopen");
});

Deno.test("pin menu: Delete thread is offered only for the writer of the first message", () => {
  assert(!labels({ ...READ, mine: false }).includes("Delete thread"));
  assertEquals(labels({ ...READ, mine: false }).length, 4);
  const separators = pinMenuItems(READ).filter((item) =>
    typeof item === "object" && item.type === "separator"
  );
  assertEquals(separators.length, 1, "Delete sits apart");
  assertEquals(
    pinMenuItems({ ...READ, mine: false }).some((item) =>
      typeof item === "object" && item.type === "separator"
    ),
    false,
  );
});

Deno.test("pin menu: every row's value is its own", () => {
  const values = pinMenuItems(READ).flatMap((item) =>
    typeof item === "object" && item.type === "item" ? [item.value] : []
  );
  assertEquals(values, Object.values(PIN_MENU_ROWS));
  assertEquals(new Set(values).size, values.length);
});

Deno.test("pin menu: the person owns a thread by kind and exact name, not by a look-alike", () => {
  assert(ownsThread(thread("a", ANA), ANA));
  assert(!ownsThread(thread("a", BEN), ANA));
  assert(!ownsThread(thread("a", ANA), null));
  assert(!ownsThread({ ...thread("a", ANA), messages: [] }, ANA));
  // A Cyrillic "а" in a name that reads as Ana's, and an agent of the same name.
  const alike = { kind: "person", name: "Anа" } as const;
  assert(!ownsThread(thread("a", alike), ANA));
  assert(!ownsThread(thread("a", { kind: "agent", name: "Ana" }), ANA));
});

Deno.test("pin menu: Open thread opens the card and, while open, closes it", () => {
  const { board } = comments();
  choosePinRow(board, "theirs", PIN_MENU_ROWS.open, READ);
  assertEquals(board.state().open, "theirs");
  choosePinRow(board, "theirs", PIN_MENU_ROWS.open, { ...READ, open: true });
  assertEquals(board.state().open, null);
});

Deno.test("pin menu: Resolve closes the card and runs the card's command, Reopen runs its own", () => {
  const { board, runs } = comments();
  board.show("mine");
  choosePinRow(board, "mine", PIN_MENU_ROWS.resolve, { ...READ, open: true });
  assertEquals(board.state().open, null);
  choosePinRow(board, "mine", PIN_MENU_ROWS.resolve, { ...READ, tone: "resolved" });
  assertEquals(runs.filter((run) => run.startsWith("board.comment")), [
    'board.comment.resolve {"thread":"mine"}',
    'board.comment.reopen {"thread":"mine"}',
  ]);
});

Deno.test("pin menu: Mark unread closes the card, Mark read keeps it", () => {
  const { board, runs } = comments();
  // Opening an unread thread's card reads it, so the commands the rows run are those after.
  board.show("theirs");
  const before = runs.length;
  choosePinRow(board, "theirs", PIN_MENU_ROWS.unread, { ...READ, open: true, mine: false });
  assertEquals(board.state().open, null);
  board.show("theirs");
  const between = runs.length;
  choosePinRow(board, "theirs", PIN_MENU_ROWS.unread, { ...READ, open: true, tone: "unread" });
  assertEquals(board.state().open, "theirs");
  assertEquals(runs[before], 'board.comment.mark_unread {"thread":"theirs"}');
  assertEquals(runs[between], 'board.comment.mark_read {"thread":"theirs"}');
});

Deno.test("pin menu: Copy link hands the thread to the host's copy", () => {
  const { board, copied } = comments();
  choosePinRow(board, "theirs", PIN_MENU_ROWS.link, READ);
  assertEquals(copied, ["theirs"]);
});

Deno.test("pin menu: Delete thread opens the card on its question once, and removes nothing", () => {
  const { board, runs } = comments();
  choosePinRow(board, "mine", PIN_MENU_ROWS.remove, READ);
  assertEquals(board.state().open, "mine");
  assertEquals(board.takeDeleteAsk("mine"), true);
  assertEquals(board.takeDeleteAsk("mine"), false, "the request is taken once");
  assertEquals(runs.filter((run) => run.includes("remove")), []);
});

Deno.test("pin menu: Delete thread does nothing for a thread that is not the person's", () => {
  const { board } = comments();
  choosePinRow(board, "theirs", PIN_MENU_ROWS.remove, { ...READ, mine: false });
  assertEquals(board.state().open, null);
  assertEquals(board.takeDeleteAsk("theirs"), false);
});

Deno.test("pin menu: a delete asked for one thread is not taken by another", () => {
  const { board } = comments();
  board.askDelete("mine");
  assertEquals(board.takeDeleteAsk("theirs"), false);
  assertEquals(board.takeDeleteAsk("mine"), false, "asking about another thread cleared it");
});

Deno.test("pin menu: a value that is no row, a prototype word or a look-alike runs nothing", () => {
  const { board, runs, copied } = comments();
  const values = [
    ...PROTOTYPE_WORDS,
    "",
    "pin.remove​",
    "PIN.LINK",
    "pin.lіnk",
    "x".repeat(100_000),
  ];
  for (const value of values) choosePinRow(board, "mine", value, READ);
  assertEquals([runs, copied, board.state().open], [[], [], null]);
});

Deno.test("pin menu: a thread id that is a prototype word is asked and copied as text", () => {
  const { board, copied } = comments();
  for (const word of PROTOTYPE_WORDS) {
    choosePinRow(board, word, PIN_MENU_ROWS.link, READ);
    choosePinRow(board, word, PIN_MENU_ROWS.remove, READ);
    assertEquals(board.takeDeleteAsk(word), true, word);
  }
  assertEquals(copied, [...PROTOTYPE_WORDS]);
});

Deno.test("pin menu: the menu opens at the pointer, or at the pin's middle for a key", () => {
  const pin = { getBoundingClientRect: () => ({ left: 100, top: 40, width: 28, height: 28 }) };
  assertEquals(menuPoint({ clientX: 55, clientY: 66 }, pin), { x: 55, y: 66 });
  assertEquals(menuPoint({ clientX: 0, clientY: 0 }, pin), { x: 114, y: 54 });
  assertEquals(menuPoint({ clientX: 0, clientY: 12 }, pin), { x: 0, y: 12 });
  for (const value of NUMERIC_EDGES) {
    if (Number.isFinite(value)) continue;
    assertEquals(menuPoint({ clientX: value, clientY: 5 }, pin), { x: 114, y: 54 });
    assertEquals(menuPoint({ clientX: 5, clientY: value }, pin), { x: 114, y: 54 });
  }
});
