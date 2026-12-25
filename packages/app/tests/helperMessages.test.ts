/**
 * @module
 * The words and numbers the board's helpers say (ADR-0309, #1057): the activity view, selection
 * announcements, paste, lock and removal messages and the card texts (the timer's words are the
 * timers plugin's, the bring, summon and emoji words the presence plugin's, the comments' ages and
 * places the comments plugin's, and the History panel's the history plugin's, each tested there).
 * Each reads from the catalog when it is asked and follows the language shown: in English it keeps
 * the sentences it always had, in the accented pseudo-language every one of them changes, and a
 * hostile name or count is only ever text.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { blocksPhrase, changeText, decisionRefusal, emptyActivity } from "../src/activityView.ts";
import { peerWords, selectionWords, zoomWords } from "../src/boardMirror.ts";
import { blocksLine } from "../src/templateList.ts";
import { lockedHint, lockedSkipped } from "../src/lockSelection.ts";
import { pasteTooLong } from "../src/editing/pasteEditing.ts";
import { removalMessage } from "../src/editing/removalMessage.ts";
import { appTranslator, formatsFor, showLanguage } from "../src/language.ts";
import { changedBlocks } from "./changedBlocks.ts";

const PAGE = { documentElement: { lang: "en", dir: "ltr" } };

/**
 * Runs `run` with the page in `code`, and puts English back afterwards.
 */
async function inLanguage<Result>(code: string, run: () => Result): Promise<Result> {
  await showLanguage(code, appTranslator, PAGE);
  try {
    return run();
  } finally {
    await showLanguage("en", appTranslator, PAGE);
  }
}

/**
 * Every helper sentence this test reads, for a fixed set of values.
 */
function sentences(): string[] {
  // One call of each helper, from the activity log to the card texts.
  return [
    blocksPhrase(1),
    blocksPhrase(12_000),
    changeText({ note: "", counts: changedBlocks(2) }),
    emptyActivity(),
    decisionRefusal(undefined, "accept"),
    zoomWords(1.25) ?? "",
    peerWords([], [{ session: "s", name: "Ana" }]).join(),
    selectionWords([], 0, 2) ?? "",
    blocksLine(3),
    lockedHint("windows"),
    lockedSkipped(),
    pasteTooLong(2_000),
    removalMessage("sticky", { block: "a", name: "Ana", yours: false }),
  ];
}

Deno.test("helper messages: English keeps the sentences the helpers always said", () => {
  // Plurals and grouping.
  assertEquals(blocksPhrase(1), "1 block");
  assertEquals(blocksPhrase(12_000), "12,000 blocks");
  assertEquals(changeText({ note: "", counts: changedBlocks(2) }), "changed 2 blocks");
  assertEquals(blocksLine(1), "1 block");
  assertEquals(blocksLine(12_000), "12,000 blocks");
  assertEquals(lockedHint("macos"), "Locked. Press Cmd+Shift+L to unlock");
  assertEquals(lockedHint("windows"), "Locked. Press Ctrl+Shift+L to unlock");
  assertEquals(
    removalMessage("sticky", { block: "a", name: null, yours: false }),
    "Someone removed this sticky",
  );
  assertEquals(
    removalMessage("sticky", { block: "a", name: "Ana", yours: true }),
    "You removed this sticky",
  );
  assertEquals(zoomWords(1.25), "Zoom 125%");
  assertEquals(selectionWords([], 0, 2), "Selection cleared");
});

Deno.test("helper messages: the accented pseudo-language changes every sentence, and English returns", async () => {
  const english = sentences();
  const accented = await inLanguage("en-XA", sentences);
  assertEquals(accented.length, english.length);
  accented.forEach((text, index) => {
    assertNotEquals(text, english[index], `sentence ${index} did not follow the language`);
  });
  assertEquals(sentences(), english);
});

Deno.test("helper messages: the values the helpers format follow the language shown", async () => {
  assertEquals(formatsFor().language, "en");
  const mirrored = await inLanguage("ar-XB", () => formatsFor().language);
  assertEquals(mirrored, "ar-XB");
  assertEquals(formatsFor().language, "en");
  // One object is kept for a language and zone, and a zone is a different object.
  assert(formatsFor("UTC") === formatsFor("UTC"));
  assert(formatsFor("UTC") !== formatsFor());
});

Deno.test("helper messages: a hostile name is only ever text", () => {
  for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "{n, plural, other {x}}", "{name}", "#"]) {
    assertEquals(typeof removalMessage("sticky", { block: "a", name, yours: false }), "string");
  }
});

Deno.test("helper messages: counts at the edges are written, never NaN or a throw", () => {
  for (const count of [0, -1, 1, 2, 1e9, Number.NaN, Infinity, -Infinity, 0.5]) {
    const text = blocksLine(count);
    assertEquals(typeof text, "string");
    assert(!text.includes("undefined"));
  }
  assertEquals(blocksLine(0), "0 blocks");
  assertEquals(
    pasteTooLong(2_000_000),
    "That paste is too long for one item (limit 2,000,000 characters)",
  );
});

Deno.test("helper messages: a refusal with a reason shows the reason, cleaned, in any language", async () => {
  const shown = await inLanguage("en-XA", () => decisionRefusal(new Error("gone‮ now"), "discard"));
  assertEquals(shown, "gone now");
  assertNotEquals(
    await inLanguage("en-XA", () => decisionRefusal(undefined, "discard")),
    decisionRefusal(undefined, "discard"),
  );
});
