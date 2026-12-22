/**
 * @module
 * The words the presence plugin says (ADR-0309): the bring banner and notices, who is not
 * following, the summons and the emoji names. They read from the app's catalog when asked, keep
 * the sentences they always had in English, and a hostile name is only ever text, a name shaped
 * like message syntax inserted as it is.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { bringingText, notFollowingText, noticeText, releasedText } from "../src/bringing.ts";
import { emojiName } from "../src/floatingEmojiLayer.tsx";
import { summonedText } from "../src/summonWatcher.ts";

Deno.test("presence words: English keeps the sentences the helpers always said", () => {
  assertEquals(
    bringingText({ everyone: true, sessions: [] }, []),
    "Bringing everyone to your view",
  );
  assertEquals(noticeText("Ana", 3), "Ana wants you to follow them, in 3");
  assertEquals(notFollowingText(["Ana"]), "Ana is not following");
  assertEquals(notFollowingText(["Ana", "Bo"]), "Ana and 1 more is not following");
  assertEquals(notFollowingText(["Ana", "Bo", "Cy"]), "Ana and 2 more are not following");
  assertEquals(emojiName("fire"), "Fire");
});

Deno.test("presence words: a hostile name is only ever text", () => {
  for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "{n, plural, other {x}}", "{name}", "#"]) {
    const brought = noticeText(name, 2);
    assert(brought.includes("wants you to follow them, in 2"));
    assertEquals(typeof releasedText(name), "string");
    assertEquals(typeof summonedText(name), "string");
  }
  // A name that looks like message syntax is inserted as it is, not read.
  assertEquals(
    releasedText("{n, plural, other {x}}"),
    "{n, plural, other {x}} stopped bringing you to their view",
  );
});
