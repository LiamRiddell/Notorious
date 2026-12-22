/**
 * @module
 * What the follow frame and pill say (#153, ADR-0151); their color is the board's
 * (`sessionColor`, tested in the app). Ordinary: a name. Boundary: an empty name, a name at the
 * length the pill shows. Hostile: names shaped like markup, look-alike and joined characters. The
 * way back (#1254) names the leader the same way.
 */
import "#plugin-words";
import { assertEquals } from "@std/assert";
import { TEXT_EDGES } from "#test-kit";
import { awayText, FOLLOWED_NAME_MAX, followingText } from "../src/followFrame.tsx";

Deno.test("follow frame: the way back names who the person left, cut and plain (#1254)", () => {
  assertEquals(awayText("Ayo"), "You left Ayo's view");
  assertEquals(awayText("  "), "You left someone's view");
  assertEquals(awayText("<b>Ayo</b>"), "You left <b>Ayo</b>'s view");
  const cut = awayText("a".repeat(FOLLOWED_NAME_MAX + 1));
  assertEquals(cut, `You left ${"a".repeat(FOLLOWED_NAME_MAX - 1)}…'s view`);
  const faces = awayText("\u{1F600}".repeat(FOLLOWED_NAME_MAX + 5));
  assertEquals(faces.isWellFormed(), true, "a cut never splits a character");
  for (const name of TEXT_EDGES) {
    assertEquals(awayText(name).startsWith("You left "), true, JSON.stringify(name));
  }
});

Deno.test("follow frame: the pill names who is followed", () => {
  assertEquals(followingText("Ayo"), "Following Ayo");
  assertEquals(followingText("  Research agent  "), "Following Research agent");
});

Deno.test("follow frame: boundary: an empty name and the longest name shown", () => {
  assertEquals(followingText(""), "Following someone");
  assertEquals(followingText("   "), "Following someone");
  const longest = "a".repeat(FOLLOWED_NAME_MAX);
  assertEquals(followingText(longest), `Following ${longest}`);
  assertEquals(
    followingText("a".repeat(FOLLOWED_NAME_MAX + 1)),
    `Following ${"a".repeat(FOLLOWED_NAME_MAX - 1)}…`,
  );
});

Deno.test("follow frame: hostile: markup stays text, and a cut never splits a character", () => {
  assertEquals(followingText("<b>Ayo</b>"), "Following <b>Ayo</b>");
  // A face outside the basic plane is two UTF-16 units: a cut by units would split one.
  const faces = "\u{1F600}".repeat(FOLLOWED_NAME_MAX + 5);
  const said = followingText(faces);
  assertEquals([...said.slice("Following ".length)].length, FOLLOWED_NAME_MAX);
  assertEquals(said.isWellFormed(), true);
  for (const name of TEXT_EDGES) {
    const text = followingText(name);
    assertEquals(text.startsWith("Following "), true, JSON.stringify(name));
    assertEquals([...text].length <= "Following ".length + FOLLOWED_NAME_MAX, true);
  }
});
