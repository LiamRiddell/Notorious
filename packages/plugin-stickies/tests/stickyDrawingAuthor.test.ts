/**
 * @module
 * A sticky's author line on the canvas (#206, ADR-0185): while Show author is on the text is
 * fitted above a line of room at the foot and the title slot draws the label, bottom left in
 * 13 unit regular type in the ink muted toward the paper (solid, no opacity), cut with an ellipsis to the sticky's width; while off
 * nothing changes. Boundary: a sticky too small for any room, a name wider than the room, an
 * author-less sticky, a name of 100 characters. Hostile: markup, direction overrides, look-alikes,
 * prototype words and measures that answer nonsense.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import { colorToHex, contrastRatio, hexToColor, mutedInk } from "@notorious/common";
import { STICKY_PAPER } from "@notorious/ui";
import { FALLBACK_THEME, type SceneBlock } from "@notorious/canvas/plugin";
import {
  cutToWidth,
  STICKY_AUTHOR_ROOM,
  STICKY_AUTHOR_SIZE,
  STICKY_DRAWING,
  STICKY_INSET,
  stickyAuthorRoom,
  stickyFit,
  stickyShowsAuthor,
} from "../src/stickyDrawing.ts";
import { stickyAuthorLineStyle } from "../src/stickyFittedText.ts";

/**
 * A sticky with `fields` over its defaults.
 */
function sticky(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "s",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "Ship the rail pass",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A measure where every character is half the type size, bold or not.
 */
const HALF: (character: string, bold: boolean, size: number) => number = (_c, _b, size) => size / 2;

const ANA = { kind: "person", name: "Ana" } as const;

Deno.test("sticky author line: the room is a line and a gap while shown, none otherwise", () => {
  assertEquals(STICKY_AUTHOR_SIZE, 13);
  assertEquals(STICKY_AUTHOR_ROOM, Math.ceil(13 * 1.4) + 4);
  assertEquals(stickyShowsAuthor({ showAuthor: true }), true);
  assertEquals(stickyShowsAuthor({ showAuthor: false }), false);
  assertEquals(stickyShowsAuthor(NO_STYLE), false, "off by default");
  assertEquals(stickyAuthorRoom({ showAuthor: true }), STICKY_AUTHOR_ROOM);
  assertEquals(stickyAuthorRoom(NO_STYLE), 0);
});

Deno.test("sticky author line: the text is fitted in the room above it", () => {
  const text = "A sentence long enough that its size depends on the room it has to fill";
  const off = stickyFit(sticky({ text, style: {} }), FALLBACK_THEME);
  const on = stickyFit(sticky({ text, style: { showAuthor: true } }), FALLBACK_THEME);
  assert(on.fontSize <= off.fontSize, `${on.fontSize} <= ${off.fontSize}`);
  const room = 200 - STICKY_INSET * 2 - STICKY_AUTHOR_ROOM;
  assert(!on.fits || on.lines.length * on.lineHeight <= room + 0.01, "fits the shorter room");
  // A fixed size is kept, and the room above the line is what it is clipped to.
  const fixed = stickyFit(
    sticky({ text, style: { showAuthor: true, fontSize: 24 } }),
    FALLBACK_THEME,
  );
  assertEquals(fixed.fontSize, 24);
});

Deno.test("sticky author line: a sticky with it off draws exactly as before", () => {
  const plain = STICKY_DRAWING.textLook(sticky({ author: ANA }), FALLBACK_THEME);
  assertEquals(plain.title, null);
  assertEquals(plain.box, undefined);
  const explicit = STICKY_DRAWING.textLook(
    sticky({ author: ANA, style: { showAuthor: false } }),
    FALLBACK_THEME,
  );
  assertEquals(explicit.title, null);
});

Deno.test("sticky author line: shown, the title slot draws the label bottom left", () => {
  const look = STICKY_DRAWING.textLook(
    sticky({ author: ANA, style: { showAuthor: true } }),
    FALLBACK_THEME,
  );
  assert(look.title !== null);
  assertEquals(look.title.text, "Ana");
  assertEquals(look.title.x, STICKY_INSET);
  assertEquals(look.title.align, "left");
  assertEquals(look.title.fontSize, 13);
  assertEquals(look.title.fontWeight, "400");
  assertEquals(look.title.alpha, 1, "solid: muted by its color, never by opacity");
  assert(look.title.fill !== 0x1a1a1a, "muted toward the paper");
  assertEquals(look.title.y + Math.ceil(13 * 1.4) + STICKY_INSET, 200, "on the padding line");
  assertEquals(look.box, { x: 0, y: 0, w: 220, h: 200 - STICKY_AUTHOR_ROOM });
  // An agent, and a sticky with no author.
  const agent = STICKY_DRAWING.textLook(
    sticky({ author: { kind: "agent", name: "Scout" }, style: { showAuthor: true } }),
    FALLBACK_THEME,
  );
  assertEquals(agent.title?.text, "Agent: Scout");
  const none = STICKY_DRAWING.textLook(
    sticky({ style: { showAuthor: true } }),
    FALLBACK_THEME,
  );
  assertEquals(none.title?.text, "Unknown");
});

Deno.test("sticky author line: a name of 100 characters ends in an ellipsis inside the sticky", () => {
  const look = STICKY_DRAWING.textLook(
    sticky({
      author: { kind: "person", name: "W".repeat(100) },
      style: { showAuthor: true },
    }),
    FALLBACK_THEME,
  );
  const text = look.title?.text ?? "";
  assert(text.endsWith("…"), text);
  assert(text.length <= 60, `${text.length}`);
});

Deno.test("sticky author line: direction overrides and markup are drawn as the text they are", () => {
  const draw = (name: string) =>
    STICKY_DRAWING.textLook(
      sticky({ author: { kind: "person", name }, style: { showAuthor: true } }),
      FALLBACK_THEME,
    ).title?.text;
  assertEquals(draw("‮evil‬ Eve"), "evil Eve");
  assertEquals(draw("<img src=x onerror=alert(1)>"), "<img src=x onerror=alert(1)>");
  assertEquals(draw("​​"), "Unknown");
});

Deno.test("sticky author line: tiny and huge stickies and hostile text never throw", async () => {
  await expectPrototypeUntouched(() => {
    const sizes: (readonly [number, number])[] = [[1, 1], [20, 20], [220, STICKY_AUTHOR_ROOM], [
      100_000,
      100_000,
    ]];
    for (const [w, h] of sizes) {
      for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES.filter((edge) => edge.length < 81)]) {
        const look = STICKY_DRAWING.textLook(
          sticky({ w, h, author: { kind: "agent", name }, style: { showAuthor: true } }),
          FALLBACK_THEME,
        );
        assert(look.title !== null && look.body !== null);
        assert(look.title.text.length <= 60 + 7);
        assert(Number.isFinite(look.title.y));
      }
    }
  });
});

Deno.test("sticky author line: cutToWidth keeps whole characters and ends in an ellipsis", () => {
  // Every character is 5 wide at size 10.
  assertEquals(cutToWidth("Ana", 100, 10, HALF), "Ana", "fits whole");
  assertEquals(cutToWidth("Ana", 15, 10, HALF), "Ana", "exactly the room");
  assertEquals(cutToWidth("Anna", 15, 10, HALF), "An…", "one over: an ellipsis takes a place");
  assertEquals(cutToWidth("Ana", 0, 10, HALF), "…", "no room");
  assertEquals(cutToWidth("", 0, 10, HALF), "", "nothing to cut");
  assertEquals(cutToWidth("\u{1F600}\u{1F600}\u{1F600}", 10, 10, HALF), "\u{1F600}…");
  // A measure answering nonsense gives something finite and short, never a throw.
  for (const bad of [() => Number.NaN, () => -5, () => Number.POSITIVE_INFINITY]) {
    const cut = cutToWidth("Anna", 30, 10, bad);
    assert(typeof cut === "string" && cut.length <= 5, cut);
  }
});

Deno.test("sticky author line: its muted ink reads at 4.5 to 1 on every paper in both themes", () => {
  for (const theme of ["light", "dark"] as const) {
    for (const [name, paper] of Object.entries(STICKY_PAPER[theme])) {
      const muted = colorToHex(mutedInk(hexToColor(paper.ink), hexToColor(paper.fill)));
      const ratio = contrastRatio(muted, paper.fill);
      assert(ratio >= 4.5, `${theme} ${name}: ${muted} on ${paper.fill} is ${ratio.toFixed(2)}`);
    }
  }
});

Deno.test("sticky author line: the page draws the same muted ink, a mix toward the paper, solid", () => {
  const css = stickyAuthorLineStyle({ w: 220, style: { fill: "pink" } });
  assertEquals(css.opacity, undefined, "no opacity");
  assertEquals(css.fontSize, "13px");
  assertEquals(css.color, "color-mix(in srgb, currentColor 84%, var(--board-sticky-pink))");
  // A custom color is mixed toward the color as stored; a name a sticky does not take, toward light yellow.
  assertEquals(
    stickyAuthorLineStyle({ w: 220, style: { fill: "#336699" } }).color,
    "color-mix(in srgb, currentColor 84%, #336699)",
  );
  assertEquals(
    stickyAuthorLineStyle({ w: 220, style: { fill: "__proto__" } }).color,
    "color-mix(in srgb, currentColor 84%, var(--board-sticky-light-yellow))",
  );
});
