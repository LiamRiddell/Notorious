/**
 * @module
 * A link card shown as an embed on the canvas (#182, ADR-0270): its play glyph is a disc at the
 * card's middle whose target is at least 48 board units and at most the disc, taken only inside
 * the card; the card resizes with its proportions held; it is drawn as a dark 16:9 still with a
 * disc and a triangle at every level of detail, its name at its foot in white, as plain text; and
 * its original size is 16:9. A card that is not an embed is drawn as before. Hostile: sizes that
 * are not sizes, points that are not points, a stored embed on a page.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { LINK_CARD_DRAWING, plainTitleTop } from "../src/blocks/linkCard.ts";
import { HEADER_GRIP, type PenPaint, type ShapePen } from "../src/blocks/drawing.ts";
import { HANDLES_FOR, keepingRatio, rulesOf } from "../src/blocks/rules.ts";
import {
  PLAY_GLYPH_SIZE,
  PLAY_TARGET_MIN,
  playGlyphDiameter,
  playGlyphRect,
  pressesPlayGlyph,
} from "../src/playGlyph.ts";
import { joinOverlayGlyphs } from "../src/overlayGlyphs.ts";
import { FALLBACK_THEME } from "../src/sceneThemeFallback.ts";
import { LINK_CARD } from "@notorious/model/blocks";

const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

/**
 * A link card at `href`, shown as an embed when `embed`, `fields` over it.
 */
function card(embed: boolean, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "c1",
    kind: "linkCard",
    x: 100,
    y: 200,
    w: 320,
    h: 180,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: embed ? { linkView: "embed" } : NO_STYLE,
    locked: false,
    lockedBy: null,
    href: VIDEO,
    ...fields,
  };
}

Deno.test("play glyph: a disc at the middle, at most 64 across and half the card's shorter side", () => {
  assertEquals(PLAY_GLYPH_SIZE, 64);
  assertEquals(playGlyphDiameter(320, 180), 64);
  assertEquals(playGlyphDiameter(160, 90), 45);
  assertEquals(playGlyphDiameter(1000, 562.5), 64);
  for (const bad of NUMERIC_EDGES) {
    assert(Number.isFinite(playGlyphDiameter(bad, 180)), `width ${bad}`);
    assert(Number.isFinite(playGlyphDiameter(320, bad)), `height ${bad}`);
  }
  assertEquals(playGlyphDiameter(0, 180), 0);
  assertEquals(playGlyphDiameter(320, -1), 0);
  assertEquals(playGlyphDiameter(NaN, 180), 0);
});

Deno.test("play glyph: the target is the disc grown to 48, centered, and inside the card", () => {
  assertEquals(PLAY_TARGET_MIN, 48);
  assertEquals(playGlyphRect({ x: 100, y: 200, w: 320, h: 180 }), {
    x: 228,
    y: 258,
    w: 64,
    h: 64,
  });
  // The smallest embed, 160 by 90: a 45 disc, a 48 target.
  assertEquals(playGlyphRect({ x: 0, y: 0, w: 160, h: 90 }), { x: 56, y: 21, w: 48, h: 48 });
  // A card too small to hold the target has none, and neither has a card that is no size.
  assertEquals(playGlyphRect({ x: 0, y: 0, w: 40, h: 22 }), null);
  assertEquals(playGlyphRect({ x: 0, y: 0, w: 100, h: 40 }), null);
  for (const bad of [NaN, Infinity, -Infinity, 0, -50]) {
    assertEquals(playGlyphRect({ x: 0, y: 0, w: bad, h: 90 }), null, `w ${bad}`);
    assertEquals(playGlyphRect({ x: 0, y: 0, w: 160, h: bad }), null, `h ${bad}`);
    if (Number.isNaN(bad) || !Number.isFinite(bad)) {
      assertEquals(playGlyphRect({ x: bad, y: 0, w: 160, h: 90 }), null, `x ${bad}`);
    }
  }
});

Deno.test("play glyph: a press on the target, its edges included, and nowhere else", () => {
  const rect = { x: 100, y: 200, w: 320, h: 180 };
  for (const point of [{ x: 260, y: 290 }, { x: 228, y: 258 }, { x: 292, y: 322 }]) {
    assert(pressesPlayGlyph(rect, point), JSON.stringify(point));
  }
  for (
    const point of [
      { x: 227.9, y: 290 },
      { x: 292.1, y: 290 },
      { x: 260, y: 257 },
      { x: 260, y: 323 },
      { x: 110, y: 210 },
      { x: 410, y: 370 },
    ]
  ) {
    assertEquals(pressesPlayGlyph(rect, point), false, JSON.stringify(point));
  }
  for (const bad of [NaN, Infinity, -Infinity]) {
    assertEquals(pressesPlayGlyph(rect, { x: bad, y: 290 }), false);
    assertEquals(pressesPlayGlyph(rect, { x: 260, y: bad }), false);
  }
  assertEquals(pressesPlayGlyph({ x: 0, y: 0, w: NaN, h: 90 }, { x: 5, y: 5 }), false);
});

Deno.test("resize: an embed keeps its proportions with corner handles only, once, for a kind's rules", () => {
  const rules = rulesOf(LINK_CARD, LINK_CARD_DRAWING);
  assertEquals(rules.resize, "free");
  const kept = keepingRatio(rules);
  assertEquals(kept.resize, "keep-ratio");
  assertEquals([...HANDLES_FOR[kept.resize]].sort(), ["ne", "nw", "se", "sw"]);
  // Everything else about the kind is as it was, and asking again allocates nothing.
  assertEquals({ ...kept, resize: "free" }, { ...rules });
  assertStrictEquals(keepingRatio(rules), kept);
  assert(Object.isFrozen(kept));
  assertEquals(rules.resize, "free", "the kind's own rules are not changed");
});

/**
 * What a drawing painted: one entry per call.
 */
function recordingPen(): { readonly pen: ShapePen; readonly calls: string[] } {
  const calls: string[] = [];
  const pen: ShapePen = {
    rect: (...args) => (calls.push(`rect ${args.join(" ")}`), pen),
    roundRect: (...args) => (calls.push(`roundRect ${args.join(" ")}`), pen),
    circle: (...args) => (calls.push(`circle ${args.join(" ")}`), pen),
    ellipse: (...args) => (calls.push(`ellipse ${args.join(" ")}`), pen),
    poly: (points) => (calls.push(`poly ${points.length / 2}`), pen),
    moveTo: (...args) => (calls.push(`moveTo ${args.join(" ")}`), pen),
    lineTo: (...args) => (calls.push(`lineTo ${args.join(" ")}`), pen),
    fill: (style: PenPaint) => (calls.push(`fill ${style.color}`), pen),
    stroke: () => (calls.push("stroke"), pen),
  };
  return { pen, calls };
}

Deno.test("embed drawing: a dark still with a disc and a triangle, a plain tile when far", () => {
  // Before the app hands the icon table in, the disc draws alone: no hand-made triangle (#2343).
  const bare = recordingPen();
  LINK_CARD_DRAWING.drawShape(bare.pen, card(true), 180, FALLBACK_THEME, false);
  assertEquals(bare.calls.slice(-2), ["circle 160 90 32", `fill ${0xffffff}`]);
  // The triangle is the table's `play`, one polygon per part, in the still's color.
  joinOverlayGlyphs((name, filled) =>
    name === "play" && filled === true ? "M200-100L200-860L860-480Z" : null
  );
  const near = recordingPen();
  LINK_CARD_DRAWING.drawShape(near.pen, card(true), 180, FALLBACK_THEME, false);
  assertEquals(near.calls, [
    "roundRect 0 0 320 180 14",
    `fill ${0x1b1b1f}`,
    "circle 160 90 32",
    `fill ${0xffffff}`,
    "poly 3",
    `fill ${0x1b1b1f}`,
  ]);
  const far = recordingPen();
  LINK_CARD_DRAWING.drawShape(far.pen, card(true), 180, FALLBACK_THEME, true);
  assertEquals(far.calls, ["rect 0 0 320 180", `fill ${0x1b1b1f}`]);
  // A card that is not an embed, and a stored embed on a page, are drawn as before: no disc.
  for (const plain of [card(false), card(true, { href: "https://example.com/plan" })]) {
    const drawn = recordingPen();
    LINK_CARD_DRAWING.drawShape(drawn.pen, plain, 80, FALLBACK_THEME, false);
    assert(!drawn.calls.some((call) => call.startsWith("circle")), drawn.calls.join(", "));
    assert(!drawn.calls.some((call) => call.startsWith("poly")), drawn.calls.join(", "));
  }
});

Deno.test("embed drawing: the smallest embed keeps a smaller disc", () => {
  const small = recordingPen();
  LINK_CARD_DRAWING.drawShape(small.pen, card(true, { w: 160, h: 90 }), 90, FALLBACK_THEME, false);
  assert(small.calls.includes("circle 80 45 22.5"), small.calls.join(", "));
});

Deno.test("embed drawing: the name is white at the foot, plain text, lighter without a title", () => {
  const titled = LINK_CARD_DRAWING.textLook(card(true, { title: "A talk" }), FALLBACK_THEME).title;
  assertEquals(titled?.text, "A talk");
  assertEquals([titled?.fill, titled?.alpha], [0xffffff, 1]);
  assert((titled?.y ?? 0) > 100, "at the foot of a 180 tall card");
  const untitled = LINK_CARD_DRAWING.textLook(card(true), FALLBACK_THEME).title;
  assertEquals(untitled?.text, "www.youtube.com");
  assert((untitled?.alpha ?? 1) < 1, "a site is lighter than a title");
  for (const title of ["<img src=x onerror=alert(1)>", "a\nb", "x".repeat(10_000)]) {
    const text = LINK_CARD_DRAWING.textLook(card(true, { title }), FALLBACK_THEME).title?.text;
    assert(!(text ?? "").includes("\n"), "one line");
  }
  // A short card keeps its name inside its padding.
  const short = LINK_CARD_DRAWING.textLook(card(true, { h: 20 }), FALLBACK_THEME).title;
  assert((short?.y ?? 0) >= 14);
  assertEquals(LINK_CARD_DRAWING.textLook(card(true), FALLBACK_THEME).body, null);
});

Deno.test("embed drawing: its original size is 16:9 at the card's width, a card's the plain size", () => {
  assertEquals(LINK_CARD_DRAWING.originalSize(card(true, { w: 900, h: 400 })), {
    w: 322,
    h: 181.13,
  });
  assertEquals(LINK_CARD_DRAWING.originalSize(card(false, { w: 900, h: 400 })), {
    w: 322,
    h: 258,
  });
  assertEquals(
    LINK_CARD_DRAWING.originalSize(card(true, { href: "https://example.com/" })),
    { w: 322, h: 258 },
    "a stored embed on a page is a card",
  );
});

Deno.test("link card box: the drawn card is the stored box at every size, its title inside it (#1880)", () => {
  // The close card is drawn at the stored size (#1947), so the scene's selection, handles, dots and
  // hits, which read the stored box, sit on the card; the middle drawing's title stays inside it.
  assertEquals(LINK_CARD.minimumSize, { w: 160, h: 64 });
  for (const h of [64, 80, 120, 258, 484, 2_000]) {
    const block = card(false, { w: 322, h, title: "t".repeat(10_000) });
    const look = LINK_CARD_DRAWING.textLook(block, FALLBACK_THEME);
    const title = look.title;
    assert(title !== null);
    assert(title.y >= 0 && title.y + title.fontSize <= h, `${h}: title at ${title.y}`);
  }
  assertEquals(plainTitleTop(Number.NaN), plainTitleTop(484));
  assertEquals(plainTitleTop(-5), 0);
  assertEquals(plainTitleTop(Number.POSITIVE_INFINITY), plainTitleTop(484));
});

Deno.test("link card header: on the shared header, its site's mark and its buttons as commands", () => {
  const label = LINK_CARD_DRAWING.nameLabel;
  assert(label !== null);
  assertEquals(LINK_CARD_DRAWING.grip, HEADER_GRIP);
  assertEquals(LINK_CARD.interaction.header, { icon: "link" });
  const page = card(false, { id: "p", href: "https://www.example.com/plan", title: "" });
  assertEquals(label.text(page), { text: "www.example.com", placeholder: false });
  assertEquals(label.mark?.(page), "www.example.com");
  assertEquals(label.buttons?.(page).map((button) => [button.id, button.command, button.input]), [
    ["open", "app.link.follow", { block: "p" }],
    ["focus", "app.view.fit_selection", {}],
  ]);
  // A video's card adds View as, its next view the other one; More is the header's own.
  const video = card(false, { id: "v", href: "https://youtu.be/dQw4w9WgXcQ" });
  assertEquals(label.buttons?.(video)[0], {
    id: "view",
    icon: "layout-dashboard",
    label: "View as",
    command: "board.link.convert",
    input: { ids: ["v"], view: "embed" },
  });
  assert(!(label.buttons?.(video) ?? []).some((button) => button.id === "more"));
  // A card with no web address marks nothing, so the header draws its icon; hostile text is text.
  assertEquals(label.mark?.(card(false, { href: "mailto:a@example.com" })), "");
  const { href: _href, ...unaddressed } = card(false);
  assertEquals(label.mark?.(unaddressed), "");
  assertEquals(label.text(card(false, { title: "<script>x</script>" })).text, "<script>x</script>");
});
