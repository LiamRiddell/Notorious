/**
 * A replay shows a block's text formatted as it was at each point (#3999, ADR-0121): its bold and
 * its links, its bullets and its ticks, in a whole frame and in the patch that changed them, read
 * back through the protocol's schema, since a person copies deleted blocks out of these frames. A
 * comparison calls a block that was only formatted changed. `replaySession.test.ts` holds hundreds
 * of random formatted points to the board they came from. Hostile: ten thousand marks typed in
 * front of, and text and ids named like inherited properties.
 */
import "#sticky-kind";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board, BoardHistoryReader, seededRandom } from "@notorious/model";
import type { TextFormat } from "@notorious/model/blocks";
import { parseReplayReply, type TextMark } from "@notorious/protocol";
import { ReplayHost, ReplayIndex, ReplaySession } from "../module.ts";
import { FormatTrack, listSplice, placedMarks, PLAIN } from "../src/formatTrack.ts";
import { sameFields } from "../src/sameFields.ts";

const BOARD = "01JB8Q00000000000000000RPX";
const SITE = "https://example.com/anna";

/**
 * A board with a sticky `s` and a list `t`: change 1 adds both, 2 makes the sticky bold with a link
 * and the list a checklist, 3 ticks its first line, 4 takes the bold away, 5 the link and with it
 * the last of the sticky's formatting, and 6 deletes both.
 */
function history(): Board {
  const board = Board.create();
  board.addBlock({ id: "s", kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: "Ring Anna" });
  const text = "Book the hotel\nCall the bank";
  board.addBlock({ id: "t", kind: "textBlock", x: 0, y: 300, w: 200, h: 80, text });
  board.commit("words");
  board.markText("s", 0, 9, "bold", true);
  board.markText("s", 5, 9, "link", SITE);
  board.setList("t", 0, 28, "check");
  board.commit("formatted");
  board.setList("t", 0, 0, "checked");
  board.commit("ticked");
  board.markText("s", 0, 9, "bold", null);
  board.commit("not bold");
  board.markText("s", 5, 9, "link", null);
  board.commit("plain again");
  for (const id of ["s", "t"]) board.removeBlock(id);
  board.commit("deleted");
  return board;
}

/**
 * A replay index over a board's whole history.
 */
function indexOf(board: Board): ReplayIndex {
  const reader = BoardHistoryReader.open(board.document.exportSnapshot());
  const index = new ReplayIndex();
  while (!reader.done) for (const change of reader.read(50)) index.add(change);
  reader.free();
  return index;
}

const BOLD: TextMark = { from: 0, to: 9, mark: "bold" };
const LINK: TextMark = { from: 5, to: 9, mark: "link", value: SITE };

/**
 * What the frame at `point` shows of block `id`: its marks and its lines' lists.
 */
function shown(session: ReplaySession, point: number, id: string) {
  const block = session.seek({ index: point }, true).blocks.find((each) => each.id === id);
  return block === undefined ? null : [block.marks, block.lines?.map((line) => line.list)];
}

Deno.test("replay formatting: each point shows the text formatted as it was then", () => {
  const session = new ReplaySession(BOARD, indexOf(history()));
  assertEquals(shown(session, 1, "s"), [undefined, undefined]);
  assertEquals(shown(session, 2, "s"), [[BOLD, LINK], undefined]);
  assertEquals(shown(session, 2, "t"), [undefined, ["check", "check"]]);
  assertEquals(shown(session, 3, "t"), [undefined, ["checked", "check"]]);
  assertEquals(shown(session, 4, "s"), [[LINK], undefined]);
  assertEquals(shown(session, 5, "s"), [undefined, undefined], "plain again");
  assertEquals(shown(session, 6, "s"), null, "deleted");
  assertEquals(shown(session, 5, "t"), [undefined, ["checked", "check"]], "the change before it");
});

Deno.test("replay formatting: a patch brings only the block that was formatted", () => {
  const session = new ReplaySession(BOARD, indexOf(history()));
  session.seek({ index: 2 }, true);
  const patch = session.seek({ index: 3 });
  assertEquals([patch.full, patch.blocks.map((block) => block.id)], [false, ["t"]]);
  assertEquals(patch.blocks[0]?.lines, [{ line: 0, list: "checked" }, { line: 1, list: "check" }]);
});

Deno.test("replay formatting: a comparison calls a block that was only formatted changed", () => {
  const session = new ReplaySession(BOARD, indexOf(history()));
  const changed = (from: number, to: number) => {
    const compared = session.compare({ index: from }, { index: to });
    assertEquals([compared.moved, compared.added, compared.removed], [[], [], []]);
    return compared.changed;
  };
  assertEquals(changed(1, 2), ["s", "t"]);
  assertEquals(changed(2, 3), ["t"], "a tick alone");
  assertEquals(changed(3, 4), ["s"], "bold taken away");
});

Deno.test("replay formatting: the host's frame reads back through the protocol's schema", async () => {
  const state = history().document.exportSnapshot();
  const replies: unknown[] = [];
  const host = new ReplayHost((reply) => replies.push(reply), (work) => work());
  host.receive({ type: "replay.open", id: 1, session: "r1", board: BOARD, state }, 1);
  for (let round = 0; round < 50 && replies.length === 0; round++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  host.receive({ type: "replay.seek", id: 2, session: "r1", at: { index: 2 } }, 2);
  const frame = parseReplayReply(replies.at(-1));
  assert(frame.ok && frame.value.type === "replay.frame", JSON.stringify(replies.at(-1)));
  assertEquals(frame.value.blocks.find((block) => block.id === "s")?.marks, [BOLD, LINK]);
});

Deno.test("format track: every point reads back, through typing, marking and listing", () => {
  const random = seededRandom(5);
  const track = new FormatTrack();
  const formats: TextFormat[] = [];
  let marks: TextMark[] = [];
  let lines: NonNullable<TextFormat["lines"]> = [];
  const LISTS = ["bullet", "ordered", "check", "checked"] as const;
  for (let index = 0; index < 300; index++) {
    const roll = random();
    const at = Math.floor(random() * 200);
    // A word typed in front moves every mark after it; a new line moves every item after it.
    if (roll < 0.4) marks = marks.map((mark) => shifted(mark, at, 5));
    else if (roll < 0.6) marks = [...marks, { from: at, to: at + 4, mark: "bold" }];
    else if (roll < 0.7) marks = marks.slice(1);
    else if (roll < 0.8) lines = lines.map((line) => ({ ...line, line: line.line + 1 }));
    else {
      const list = LISTS[index % 4] ?? "check";
      const next = (lines.at(-1)?.line ?? -1) + 1;
      lines = [...lines, index % 2 === 0 ? { line: next, list } : { line: next, list, indent: 2 }];
    }
    marks = marks.toSorted((left, right) => left.from - right.from);
    const format = {
      ...(marks.length === 0 ? {} : { marks }),
      ...(lines.length === 0 ? {} : { lines }),
    };
    track.add(index * 2, format);
    formats.push(format);
  }
  assertEquals(track.at(-1), PLAIN);
  for (const [index, format] of formats.entries()) {
    assertEquals(track.at(index * 2), format);
    assertEquals(track.at(index * 2 + 1), format, "between changes the format stands");
  }
  for (let index = formats.length - 1; index >= 0; index -= 7) {
    assertEquals(track.at(index * 2), formats[index], "backwards, past the last one read");
  }
});

/**
 * `mark` once `length` characters were typed at `at`.
 */
function shifted(mark: TextMark, at: number, length: number): TextMark {
  if (mark.to <= at) return mark;
  return { ...mark, from: mark.from < at ? mark.from : mark.from + length, to: mark.to + length };
}

Deno.test("format track: a word typed in front of ten thousand marks costs one of them to keep", () => {
  const marks = Array.from({ length: 10_000 }, (_, i): TextMark => (
    { from: i * 10, to: i * 10 + 4, mark: "bold" }
  ));
  const typed = marks.map((mark) => shifted(mark, 5, 6));
  const track = new FormatTrack();
  track.add(0, { marks });
  track.add(1, { marks: typed });
  assertEquals(track.at(1).marks, typed);
  assertEquals(track.at(0).marks, marks);
  const same = (one: unknown, other: unknown) => sameFields(one, other);
  const splice = listSplice(placedMarks(marks), placedMarks(typed), same);
  assertEquals(splice, { at: 1, remove: 1, insert: [{ after: 16, length: 4, mark: "bold" }] });
});

Deno.test("list splice: it turns any list into any other", () => {
  const random = seededRandom(9);
  const list = () =>
    Array.from({ length: Math.floor(random() * 6) }, () => Math.floor(random() * 3));
  for (let round = 0; round < 500; round++) {
    const [before, after] = [list(), list()];
    const splice = listSplice(before, after, (one, other) => one === other);
    assertEquals(before.toSpliced(splice.at, splice.remove, ...splice.insert), after);
  }
});

Deno.test("replay formatting: blocks and text named like inherited properties are data", async () => {
  await expectPrototypeUntouched(() => {
    const board = Board.create();
    const words = PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]{1,64}$/.test(word));
    for (const word of words) {
      board.addBlock({ id: word, kind: "sticky", x: 0, y: 0, w: 200, h: 200, text: word });
      board.markText(word, 0, 1, "bold", true);
    }
    board.commit("words");
    const session = new ReplaySession(BOARD, indexOf(board));
    for (const word of words) {
      assertEquals(shown(session, 1, word), [[{ from: 0, to: 1, mark: "bold" }], undefined], word);
    }
    assertEquals(shown(session, 1, "hasOwnProperty-not-there"), null);
  });
});
