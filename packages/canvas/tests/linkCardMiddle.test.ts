/**
 * @module
 * The link card's middle drawing starts where its close card does (link-card.md criterion 4, the
 * stories at 34% and 36%): the same inset for the text, the title under the same site row, so the
 * 35% swap moves nothing. The close card's own numbers are read from the app's card, which writes
 * them as kit expressions.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { LINK_CARD_SIZE, NO_STYLE } from "@notorious/model/blocks";
import { LINK_CARD_DRAWING } from "../src/blocks/linkCard.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { plainTextInset, siteRowHeight } from "../src/linkTokens.ts";
import { FALLBACK_LINK_TOKENS } from "../src/linkTokens.ts";

Deno.test("link card middle drawing: its title starts at the close card's text inset, under its site row", async () => {
  const card = await Deno.readTextFile(
    new URL("../../app/src/blocks/linkCard/card.tsx", import.meta.url),
  );
  // The close card: text padded by `space-unit` times 7, a `space-6` site row, a `space-2` gap.
  assertStringIncludes(card, 'padding: "calc(var(--space-unit) * 7)"');
  assertStringIncludes(card, 'width: "var(--space-6)"');
  assertStringIncludes(card, 'gap: "var(--space-2)"');
  const tokens = FALLBACK_LINK_TOKENS;
  const look = LINK_CARD_DRAWING.textLook(
    {
      id: "c",
      kind: "linkCard",
      x: 0,
      y: 0,
      ...LINK_CARD_SIZE,
      title: "Ferry times",
      text: "",
      parent: null,
      collapsed: false,
      z: "",
      locked: false,
      lockedBy: null,
      style: NO_STYLE,
      href: "https://example.com/plan",
    },
    FALLBACK_THEME,
  );
  assertEquals(look.title?.x, tokens.hairline + plainTextInset(tokens));
  assertEquals(
    look.title?.y,
    tokens.hairline + plainTextInset(tokens) + siteRowHeight(tokens) + tokens.spaceUnit * 2,
  );
});

Deno.test("link card middle drawing: its title is the close card's size and weight, and the card's edge is counted (#1838)", async () => {
  const card = await Deno.readTextFile(
    new URL("../../app/src/blocks/linkCard/card.tsx", import.meta.url),
  );
  // The close card's title: `space-unit` times 4.5, semibold; its text starts inside a hairline edge.
  const size = /const TITLE_TYPE[\s\S]*?fontSize: "calc\(var\(--space-unit\) \* ([\d.]+)\)"/.exec(
    card,
  )?.[1];
  const weight = /const TITLE_TYPE[\s\S]*?fontWeight: (\d+)/.exec(card)?.[1];
  assertEquals(size, "4.5");
  assertEquals(weight, "600");
  assertStringIncludes(card, 'border: "var(--stroke-hairline) solid var(--border)"');
  const tokens = FALLBACK_LINK_TOKENS;
  const look = LINK_CARD_DRAWING.textLook(
    {
      id: "c",
      kind: "linkCard",
      x: 0,
      y: 0,
      ...LINK_CARD_SIZE,
      title: "Ferry times",
      text: "",
      parent: null,
      collapsed: false,
      z: "",
      locked: false,
      lockedBy: null,
      style: NO_STYLE,
      href: "https://example.com/plan",
    },
    FALLBACK_THEME,
  );
  assertEquals(look.title?.fontSize, tokens.spaceUnit * 4.5);
  assertEquals(look.title?.fontWeight, weight);
});

/**
 * The middle drawing's title of a card with `title` and `href`, at the card's stored size or `width`.
 */
function middleTitle(title: string, href: string | undefined, width = LINK_CARD_SIZE.w) {
  const block = {
    id: "c",
    kind: "linkCard" as const,
    x: 0,
    y: 0,
    ...LINK_CARD_SIZE,
    w: width,
    title,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(href === undefined ? {} : { href }),
  };
  return LINK_CARD_DRAWING.textLook(block, FALLBACK_THEME).title;
}

Deno.test("link card middle drawing: a long title is cut inside the card's text box, not drawn past its edge (#1838)", () => {
  const title = middleTitle("word ".repeat(2_000), "https://example.com/plan");
  const edge = FALLBACK_LINK_TOKENS.hairline + plainTextInset(FALLBACK_LINK_TOKENS);
  assert(title !== null && title !== undefined);
  assert(title.text.endsWith("\u2026"), "a long title ends in an ellipsis");
  // Held at or above the typeface's width, so the cut line is inside the box's text width.
  const room = LINK_CARD_SIZE.w - edge * 2;
  assert(title.text.length * FALLBACK_LINK_TOKENS.titleSize * 0.32 <= room);
  assertEquals(title.x, edge);
  // A card narrower than its text inset leaves no room and draws no title at all.
  assertEquals(middleTitle("A title", "https://example.com", 40)?.text, "");
});

Deno.test("link card middle drawing: a right to left title starts at the right edge, as the close card's dir=auto does", () => {
  const title = middleTitle("\u05e9\u05dc\u05d5\u05dd \u05e2\u05d5\u05dc\u05dd", undefined);
  assertEquals(title?.align, "right");
  const edge = FALLBACK_LINK_TOKENS.hairline + plainTextInset(FALLBACK_LINK_TOKENS);
  assertEquals(title?.x, edge);
  assertEquals(middleTitle("Hello", undefined)?.align, "left");
  // The first letter decides, as `dir=auto` does: a Latin title with Hebrew after it stays left.
  assertEquals(middleTitle("Plan \u05e9\u05dc\u05d5\u05dd", undefined)?.align, "left");
});

Deno.test("link card middle drawing: emoji, empty and script shaped titles draw as plain text", () => {
  // An emoji is one character and is never split by the cut.
  const emoji = middleTitle("\u{1F600}".repeat(500), undefined);
  assert(emoji !== null && emoji !== undefined);
  assert(!emoji.text.includes("\ufffd"));
  assertEquals(
    [...emoji.text.replace("\u2026", "")].every((character) => character === "\u{1F600}"),
    true,
  );
  // An empty title shows the site, lighter, never an empty line.
  const empty = middleTitle("", "https://example.com/plan");
  assertEquals(empty?.text, "example.com");
  assert((empty?.alpha ?? 1) < 1);
  // Script shaped text is drawn as the letters it is, never run or read as markup.
  assertEquals(middleTitle("<b>x</b>", undefined)?.text, "<b>x</b>");
  const long = "<img src=x onerror=alert(1)>";
  const script = middleTitle(long, undefined)?.text ?? "";
  assert(long.startsWith(script.replace("…", "")), "a cut keeps the letters it draws");
});
