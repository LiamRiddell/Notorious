/**
 * @module
 * Tests for the tone stickies are drawn in (../src/stickyTone.ts): the kit's five tones,
 * amber by default, the card drawn in the tone it is given, and names from outside that are no
 * tone falling back to amber. A sticky is drawn on its color's paper, with its paper's ink, on the
 * card and in the editor alike (ADR-0442).
 */
import "#plugin-words";
import { NO_STYLE, STICKY_COLORS } from "@notorious/model/blocks";
import { assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { StickyCard } from "../src/stickyCard.tsx";
import {
  DEFAULT_STICKY_TONE,
  STICKY_TONES,
  stickyPaperStyle,
  stickyPaperVariable,
  stickyTone,
  StickyToneContext,
} from "../src/stickyTone.ts";

/**
 * A sticky with some text.
 */
const STICKY: SceneBlock = {
  id: "s1",
  kind: "sticky",
  x: 0,
  y: 0,
  w: 220,
  h: 200,
  title: "",
  text: "Pack",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: NO_STYLE,
};

Deno.test("sticky tone: the kit Sticky's five tones, amber by default", () => {
  assertEquals([...STICKY_TONES], ["amber", "pink", "green", "blue", "violet"]);
  assertEquals(DEFAULT_STICKY_TONE, "amber");
  for (const tone of STICKY_TONES) assertEquals(stickyTone(tone), tone);
});

Deno.test("sticky tone: the card is drawn in the tone it is given, amber with none", () => {
  assertStringIncludes(renderToStaticMarkup(<StickyCard block={STICKY} results={[]} />), "amber");
  for (const tone of STICKY_TONES) {
    const markup = renderToStaticMarkup(
      <StickyToneContext.Provider value={tone}>
        <StickyCard block={STICKY} results={[]} />
      </StickyToneContext.Provider>,
    );
    assertStringIncludes(markup, `data-tone="${tone}"`);
  }
});

Deno.test("sticky tone: anything that is no tone of the kit's is amber", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of [...VALUE_EDGES, ...TEXT_EDGES, ...PROTOTYPE_WORDS, "Pink", "pіnk"]) {
      assertEquals(stickyTone(value), "amber");
    }
  });
});

Deno.test("sticky paper: a colored sticky's card is drawn on its color's paper with its ink (ADR-0442)", () => {
  const pink = renderToStaticMarkup(
    <StickyCard block={{ ...STICKY, style: { fill: "pink" } }} results={[]} />,
  );
  assertStringIncludes(pink, "background-color:var(--board-sticky-pink)");
  assertStringIncludes(pink, "color:var(--board-sticky-pink-ink)");
  assertEquals(pink.includes("--board-color-pink"), false, "never the palette's pink");
  for (const color of STICKY_COLORS) {
    const css = stickyPaperStyle({}, { fill: color });
    assertEquals(css.backgroundColor, `var(${stickyPaperVariable(color)})`, color);
    assertEquals(css.color, `var(${stickyPaperVariable(color)}-ink)`, color);
    assertEquals(css["--foreground"], css.color, color);
  }
  // With no color stored the sticky is on light yellow paper, the default.
  assertEquals(stickyPaperStyle({}, NO_STYLE).backgroundColor, "var(--board-sticky-light-yellow)");
  // The card's shorthand fill never reaches the page, so the kit's wash stays.
  const moved = stickyPaperStyle({ background: "var(--board-color-pink)" }, { fill: "pink" });
  assertEquals("background" in moved, false);
});

Deno.test("sticky paper: a text color, which a sticky does not take, never replaces the paper's ink (ADR-0442)", () => {
  const css = stickyPaperStyle({ color: "var(--board-color-red)" }, {
    fill: "pink",
    textColor: "red",
  });
  assertEquals(css.color, "var(--board-sticky-pink-ink)");
  assertEquals(css.backgroundColor, "var(--board-sticky-pink)");
});

Deno.test("sticky paper: a hostile style never reaches the page as a paper (ADR-0442)", async () => {
  await expectPrototypeUntouched(() => {
    const values: unknown[] = [
      ...VALUE_EDGES,
      ...TEXT_EDGES,
      ...PROTOTYPE_WORDS,
      ...PROTOTYPE_WORDS.map((word) => ({ fill: word })),
      { fill: "Pink" },
      { fill: "pіnk" },
      { fill: "white" },
      { fill: "pink); background: url(x)" },
      { fill: "pink".repeat(10_000) },
      JSON.parse('{"__proto__": {"fill": "pink"}}'),
    ];
    values.forEach((style, index) => {
      assertEquals(
        stickyPaperStyle({}, style).backgroundColor,
        "var(--board-sticky-light-yellow)",
        `value ${index}`,
      );
    });
  });
});

Deno.test("sticky paper: a custom color is drawn as stored, moved to its background color (#1800)", () => {
  for (const fill of ["#f7a8cb", "#000000", "#ABCDEF"]) {
    const css = stickyPaperStyle({ background: fill, color: "#000000" }, { fill });
    assertEquals(css.backgroundColor, fill, fill);
    assertEquals(css.color, "#000000", fill);
    assertEquals("background" in css, false, fill);
  }
});
