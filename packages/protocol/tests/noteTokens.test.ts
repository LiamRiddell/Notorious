/**
 * @module
 * The colors of a note's lines as they travel (ADR-0162, `noteTokens.ts`): what the page asks
 * and what it is answered. Boundary: no lines, the most lines, the longest line, the most parts
 * and the longest category. Hostile: prototype words, inherited fields, a category that is not
 * plain small letters, places past the longest line.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  MAX_LINE_TOKENS,
  MAX_SUGGEST_LINE,
  MAX_TOKEN_CATEGORY,
  MAX_TOKEN_LINES,
  NO_TOKENS,
  NOTE_TOKENS,
  TOKENS_REQUEST,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000BEN";

/**
 * Whether `value` reads as an answer.
 */
function answers(value: unknown): boolean {
  return check(NOTE_TOKENS, value).ok;
}

/**
 * An answer of one line holding `tokens`.
 */
function oneLine(...tokens: unknown[]): unknown {
  return { lines: [{ line: 0, tokens }] };
}

Deno.test("note tokens: a question names the board, the note and the lines on screen", () => {
  const asked = { board: BOARD, note: "n1", lines: [{ line: 3, text: "3 km to miles" }] };
  assertEquals(check(TOKENS_REQUEST, asked).ok, true);
  // Boundary: no lines, the most lines, the longest line.
  assertEquals(check(TOKENS_REQUEST, { ...asked, lines: [] }).ok, true);
  const most = Array.from({ length: MAX_TOKEN_LINES }, (_, line) => ({ line, text: "" }));
  assertEquals(check(TOKENS_REQUEST, { ...asked, lines: most }).ok, true);
  const longest = [{ line: 0, text: "x".repeat(MAX_SUGGEST_LINE) }];
  assertEquals(check(TOKENS_REQUEST, { ...asked, lines: longest }).ok, true);
  for (
    const wrong of [
      { ...asked, lines: [...most, { line: 0, text: "" }] },
      { ...asked, lines: [{ line: 0, text: "x".repeat(MAX_SUGGEST_LINE + 1) }] },
      { ...asked, lines: [{ line: -1, text: "" }] },
      { ...asked, lines: [{ line: 0.5, text: "" }] },
      { ...asked, lines: [{ line: 0 }] },
      { ...asked, note: "" },
      { ...asked, note: "../n1" },
      { ...asked, extra: 1 },
    ]
  ) assertEquals(check(TOKENS_REQUEST, wrong).ok, false, JSON.stringify(wrong).slice(0, 80));
});

Deno.test("note tokens: an answer is each line's parts, with plain categories", () => {
  assert(answers(oneLine({ from: 0, to: 1, category: "number" })));
  assert(answers(oneLine({ from: 2, to: 4, category: "data-rate" })));
  assert(answers(NO_TOKENS));
  assert(answers({ lines: [{ line: 100_000, tokens: [] }] }));
  // Boundary: the most parts, the longest category, a part at the end of the longest line.
  const part = { from: 0, to: 1, category: "unit" };
  assert(answers(oneLine(...Array.from({ length: MAX_LINE_TOKENS }, () => part))));
  assert(!answers(oneLine(...Array.from({ length: MAX_LINE_TOKENS + 1 }, () => part))));
  assert(answers(oneLine({ ...part, category: "a".repeat(MAX_TOKEN_CATEGORY) })));
  assert(!answers(oneLine({ ...part, category: "a".repeat(MAX_TOKEN_CATEGORY + 1) })));
  assert(answers(oneLine({ from: MAX_SUGGEST_LINE - 1, to: MAX_SUGGEST_LINE, category: "unit" })));
  assert(!answers(oneLine({ ...part, to: MAX_SUGGEST_LINE + 1 })));
  assert(
    !answers({
      lines: Array.from({ length: MAX_TOKEN_LINES + 1 }, () => ({ line: 0, tokens: [] })),
    }),
  );
});

Deno.test("note tokens: hostile: a category that is not plain small letters is refused", () => {
  const part = { from: 0, to: 1 };
  for (
    const category of ["", "Unit", "unit ", "-unit", "unit_2", 'nui-hl-x"><b>', "ünit", "u​nit"]
  ) assert(!answers(oneLine({ ...part, category })), JSON.stringify(category));
  assert(!answers(oneLine({ ...part, category: "unit", html: "<b>" })));
  assert(!answers(oneLine({ from: -1, to: 1, category: "unit" })));
});

Deno.test("note tokens: hostile: prototype words are read as words, and inherited fields are not read", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const asked = { board: BOARD, note: "n1", lines: [{ line: 0, text: word }] };
      assertEquals(check(TOKENS_REQUEST, asked).ok, true, word);
      assertEquals(check(TOKENS_REQUEST, { ...asked, [word]: 1 }).ok, false, word);
    }
    assert(!answers(Object.create({ lines: [] })));
    assert(!answers(JSON.parse('{"lines":[{"line":0,"tokens":[],"__proto__":{"x":1}}]}')));
  });
});
