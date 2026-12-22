/**
 * @module
 * The address of a comment thread on a board (#1834, ADR-0508): written and read back exactly, and
 * anything else refused: a block link, a list of threads, dot segments, extra parts, queries, a
 * fragment, look-alike characters, another scheme, oversized text and prototype words. A block may
 * link to a thread (`readHref`) and a link to one is still no block link.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { readBlockLink, readHref } from "../module.ts";
import { COMMENT_LINK_MAX_LENGTH, formatCommentLink, readCommentLink } from "../src/commentLink.ts";

/**
 * A board id.
 */
const BOARD = "01JABCDEFGHJKMNPQRSTVWXYZ0";

Deno.test("comment link: written and read back, surrounding space allowed", () => {
  const link = formatCommentLink(BOARD, "t_1-a");
  assertEquals(link, `notorious://boards/${BOARD}/comments/t_1-a`);
  assertEquals(readCommentLink(link), { board: BOARD, thread: "t_1-a" });
  assertEquals(readCommentLink(` ${link}\n`), { board: BOARD, thread: "t_1-a" });
  // The longest thread id still makes a link of the largest size and reads back.
  const longest = formatCommentLink(BOARD, "x".repeat(64)) ?? "";
  assertEquals(longest.length, COMMENT_LINK_MAX_LENGTH);
  assertEquals(readCommentLink(longest)?.thread.length, 64);
});

Deno.test("comment link: a link to a thread is no block link, and a block may link to it", () => {
  const link = formatCommentLink(BOARD, "t1") ?? "";
  assertEquals(readBlockLink(link), undefined);
  assertEquals(readHref(link), link);
  assertEquals(readCommentLink(`notorious://boards/${BOARD}/blocks/t1`), undefined);
});

Deno.test("comment link: fault: anything but the exact form is no link", () => {
  // Each text below is one way a link goes wrong, and none reads as a thread.
  const good = `notorious://boards/${BOARD}/comments/t1`;
  const refused = [
    `${good}/more`,
    `${good}?x=1`,
    `${good}#frag`,
    `${good},t2`,
    `notorious://boards/${BOARD}/comments/`,
    `notorious://boards/${BOARD}/comments/..`,
    `notorious://boards/${BOARD}/comments/%2e%2e`,
    `notorious://boards/${BOARD}/comments/tа`,
    `notorious://boards/${BOARD}x/comments/t1`,
    `notorious://boards/${BOARD.toLowerCase()}/comments/t1`,
    `https://boards/${BOARD}/comments/t1`,
    `notorious://boards/${BOARD}/comments/${"x".repeat(65)}`,
    `${good}${" ".repeat(200)}x`,
    "",
    "notorious://",
  ];
  for (const text of refused) assertEquals(readCommentLink(text), undefined, text);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(readCommentLink(`notorious://boards/${BOARD}/comments/${word}`)?.thread, word);
    assertEquals(readCommentLink(word), undefined, word);
  }
  for (const value of [undefined, null, 5, {}, [], Symbol.iterator]) {
    assertEquals(readCommentLink(value), undefined);
  }
});

Deno.test("comment link: fault: a board or thread that is no id is not written", () => {
  assertEquals(formatCommentLink("board", "t1"), undefined);
  assertEquals(formatCommentLink(BOARD, ""), undefined);
  assertEquals(formatCommentLink(BOARD, "t 1"), undefined);
  assertEquals(formatCommentLink(BOARD, "t/1"), undefined);
  assertEquals(formatCommentLink(BOARD, "x".repeat(65)), undefined);
  assertEquals(formatCommentLink(BOARD, "tа"), undefined);
});
