/**
 * @module
 * How a collaborator's cursor is labeled (#147, ADR-0144): a name past MAX_PEER_NAME characters
 * ends in an ellipsis, never cut through a character made of two; control characters, marks of no
 * width and direction overrides are taken out; markup stays text; an empty name shows
 * the word for someone. The pill's text is dark on a light color and white on a dark one.
 */
import { assert, assertEquals } from "@std/assert";
import { TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  MAX_PEER_CHAT,
  MAX_PEER_NAME,
  peerChat,
  peerLabel,
  peerTextColor,
} from "../src/peerLabels.ts";
import { canvasWords } from "../src/canvasWords.ts";

/**
 * What a cursor shows for a name with nothing visible in it: the English word, as no catalog is set.
 */
const UNNAMED_PEER = canvasWords().someone();

Deno.test("peer labels: a name is shown as it is, and a long one ends in an ellipsis", () => {
  assertEquals(peerLabel("Ayo"), "Ayo");
  assertEquals(peerLabel("  Mira   Okafor "), "Mira Okafor");
  const exact = "x".repeat(MAX_PEER_NAME);
  assertEquals(peerLabel(exact), exact, "exactly the most characters fits");
  assertEquals(peerLabel("Research agent for the quarterly plan"), "Research agent for the…");
  assertEquals(peerLabel("y".repeat(MAX_PEER_NAME + 1)), `${"y".repeat(MAX_PEER_NAME - 1)}…`);
  // A space before the cut is not kept before the ellipsis.
  assertEquals(peerLabel(`${"a".repeat(22)} bcd`), `${"a".repeat(22)}…`);
});

Deno.test("peer labels: characters made of two are counted and kept whole", () => {
  const emoji = "\u{1F600}".repeat(30);
  const label = peerLabel(emoji);
  assertEquals([...label].length, MAX_PEER_NAME);
  assertEquals(label.slice(0, -1), "\u{1F600}".repeat(MAX_PEER_NAME - 1));
});

/**
 * Whether a character shows: not a control character, a mark of no width or a direction mark.
 */
function visible(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return code >= 0x20 && !(code >= 0x200b && code <= 0x200f) &&
    !(code >= 0x202a && code <= 0x202e) && !(code >= 0x2066 && code <= 0x2069);
}

Deno.test("peer labels: hostile: overrides, marks of no width and markup", () => {
  assertEquals(peerLabel("\u202Eevil.txt"), "evil.txt");
  assertEquals(peerLabel("a\u200Bb"), "a b");
  assertEquals(peerLabel("\uFEFFbom"), "bom");
  assertEquals(peerLabel("\u2066Isolated\u2069"), "Isolated");
  assertEquals(
    peerLabel("<script>alert(1)</script>"),
    "<script>alert(1)</script>".slice(0, 23) + "…",
  );
  assertEquals(peerLabel("аdmin"), "аdmin", "a look-alike letter stays as drawn text");
  for (const text of TEXT_EDGES) {
    const label = peerLabel(text);
    assert([...label].length <= MAX_PEER_NAME, `${JSON.stringify(text.slice(0, 20))} too long`);
    assert([...label].every(visible), `${JSON.stringify(label)} keeps a hidden character`);
    assert(label.length > 0);
  }
  for (const value of VALUE_EDGES) {
    if (typeof value !== "string") assertEquals(peerLabel(value), UNNAMED_PEER);
  }
  assertEquals(peerLabel(""), UNNAMED_PEER);
  assertEquals(peerLabel("\u200B\u202E "), UNNAMED_PEER);
  assertEquals(peerLabel("\uD800"), UNNAMED_PEER, "a lone half of a character is no name");
});

Deno.test("peer labels: the pill's text reads on its color", () => {
  assertEquals(peerTextColor(0xffffff), 0x111827);
  assertEquals(peerTextColor(0x000000), 0xffffff);
  // The light theme's peer colors: blue, pink, purple and red take white; green and amber dark.
  for (const color of [0x2563eb, 0xdb2777, 0x7c3aed, 0xdc2626]) {
    assertEquals(peerTextColor(color), 0xffffff, color.toString(16));
  }
  assertEquals(peerTextColor(0x16a34a), 0x111827);
  assertEquals(peerTextColor(0xd97706), 0x111827);
  assertEquals(peerTextColor(0xfde047), 0x111827, "yellow");
});

Deno.test("peer chat: a message is shown as typed, tidied, and cut at MAX_PEER_CHAT (#985)", () => {
  assertEquals(peerChat("On my way"), "On my way");
  assertEquals(peerChat("  two   spaces "), "two spaces");
  assertEquals(peerChat("x".repeat(MAX_PEER_CHAT)), "x".repeat(MAX_PEER_CHAT));
  assertEquals(peerChat("y".repeat(MAX_PEER_CHAT + 20)), "y".repeat(MAX_PEER_CHAT));
  // A character made of two is never cut through.
  assertEquals([...(peerChat("\u{1F600}".repeat(200)) ?? "")].length, MAX_PEER_CHAT);
});

Deno.test("peer chat: hostile: hidden characters go, markup stays text, nothing shows as nothing", () => {
  assertEquals(peerChat("a\u200Bb\u202Ec\u0000d"), "abcd");
  assertEquals(peerChat("<img src=x onerror=alert(1)>"), "<img src=x onerror=alert(1)>");
  for (const value of [...VALUE_EDGES, ...TEXT_EDGES]) {
    const shown = peerChat(value);
    assert(shown === undefined || (shown.length > 0 && [...shown].every(visible)));
  }
  assertEquals(peerChat(""), undefined);
  assertEquals(peerChat(" \u200B "), undefined);
  assertEquals(peerChat(undefined), undefined);
  assertEquals(peerChat(7), undefined);
});
