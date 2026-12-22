/**
 * @module
 * The stamp's view (#1310, ADR-0330): its add tool is the rail's Stamp slot (K) after Comment, whose
 * flyout lists every stamp as a tile in three groups and whose choice is the style a click places;
 * its toolbar's Stamp menu makes every selected stamp one stamp in one change, the numbers in a
 * submenu, and names the stamp the selection is or Mixed; its card is a disc with its mark, named
 * for a screen reader with who placed it, in both themes; Select similar's row names the stamp.
 * Hostile: a remembered choice no build knows, a script-shaped placer name, prototype words.
 */
import "#plugin-words";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE, type Stamp, STAMPS } from "@notorious/model/blocks";
import { STAMP_FACES } from "../model.ts";
import type { SelectionView } from "@notorious/app/plugin";
import { StampCard } from "../src/stampCard.tsx";
import { registerStampIcons, STAMP_LOOKS, stampIcon } from "../src/stampLooks.ts";
import { stampSimilarWords } from "../src/stampSimilar.ts";
import { STAMP_MENU_CHOICES, STAMP_SECTION, stampState } from "../src/stampToolbar.ts";
import { chosenStamp, STAMP_CHOICES, stampStyleFor } from "../src/stampToolChoices.ts";
import { STAMP_RAIL_PLACE, STAMP_VIEW } from "../src/stampView.ts";

/**
 * A stamp of `stamp`, with `fields` over it.
 */
function stamp(name: Stamp | undefined, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "s1",
    kind: "stamp",
    x: 0,
    y: 0,
    w: 48,
    h: 48,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: name === undefined ? NO_STYLE : { stamp: name },
    ...fields,
  };
}

/**
 * A selection of `blocks`, as the toolbar reads it.
 */
function selectionOf(blocks: readonly SceneBlock[]): SelectionView {
  return { blocks };
}

Deno.test("stamp view: the Stamp slot after the core tools, K, whose choice is what a click places", () => {
  assertEquals(STAMP_VIEW.kind, "stamp");
  assertEquals(STAMP_VIEW.editing, null);
  assertEquals(STAMP_VIEW.opens, null);
  const tool = STAMP_VIEW.tool;
  assert(tool !== null);
  assertEquals([tool.key, tool.railPlace, tool.icon, tool.label], ["K", 10, "sticker", "Stamp"]);
  assertEquals(STAMP_RAIL_PLACE, 10);
  assert(
    tool.railPlace > 8,
    "after the reference whiteboard's core tools and the note (fiveStars 02)",
  );
  assertEquals(tool.addStyle?.("heart"), { stamp: "heart" });
  assertEquals(stampStyleFor(undefined), { stamp: "thumbs_up" });
});

Deno.test("stamp view: the flyout lists every stamp as a tile, in its group", () => {
  assertEquals(STAMP_CHOICES.map((choice) => choice.id), [...STAMPS]);
  assert(STAMP_CHOICES.every((choice) => choice.tile === true));
  assertEquals(
    [...new Set(STAMP_CHOICES.map((choice) => choice.section))],
    ["Votes", "Marks", "Numbers"],
  );
  assertEquals(STAMP_CHOICES[0]?.label, "Thumbs up");
  assertEquals(STAMP_CHOICES.find((choice) => choice.id === "number_7")?.label, "Number 7");
  assertEquals(
    STAMP_CHOICES.find((choice) => choice.id === "plus_one")?.icon,
    "ms:exposure_plus_1",
  );
  // Every glyph is a drawing the app's map holds, registered with the kit.
  assert(registerStampIcons() >= 0);
  for (const name of STAMPS) assert(stampIcon(name).startsWith("ms:"), name);
});

Deno.test("hostile: a remembered choice no build knows places a thumbs up", () => {
  for (
    const name of [
      undefined,
      "",
      "unicorn",
      "HEART",
      String.fromCodePoint(0x2764),
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(chosenStamp(name), "thumbs_up", String(name));
  }
  assertEquals(chosenStamp("number_3"), "number_3");
});

Deno.test("stamp view: the Stamp menu sets every selected stamp in one change", () => {
  assertEquals(STAMP_MENU_CHOICES.map((choice) => choice.id), [...STAMPS]);
  const numbers = STAMP_MENU_CHOICES.filter((choice) => choice.submenu !== undefined);
  assertEquals(numbers.length, 9);
  assertEquals(numbers[0]?.submenu?.label, "Numbers");
  const star = STAMP_MENU_CHOICES.find((choice) => choice.id === "star");
  assert(star !== undefined);
  const two = selectionOf([stamp("heart"), stamp(undefined, { id: "s2" })]);
  assertEquals(star.command, "board.block.style");
  assertEquals(star.inputs(two), [{ ids: ["s1", "s2"], patch: { stamp: "star" } }]);
  assertEquals(star.inputs(selectionOf([])), []);
  assertEquals(stampState(two), "mixed");
  assertEquals(stampState(selectionOf([stamp(undefined), stamp("thumbs_up")])), "thumbs_up");
  assertEquals(stampState(selectionOf([])), undefined);
  assertEquals(STAMP_SECTION.controls[0]?.label, "Stamp");
  assertEquals(STAMP_VIEW.toolbar[0], STAMP_SECTION);
});

Deno.test("stamp view: the card is a disc with its mark, named for a screen reader", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <StampCard
          block={stamp("heart", { created: { kind: "agent", name: "Scout", at: 1 } })}
          results={[]}
        />
      </div>,
    );
    assertStringIncludes(html, 'data-stamp-card="heart"');
    assertStringIncludes(html, 'aria-label="Heart stamp, placed by Agent: Scout"');
    assertStringIncludes(html, STAMP_FACES.heart.emoji);
    assertStringIncludes(html, STAMP_FACES.heart.tone);
    assertStringIncludes(html, "pointer-events:none");
  }
  const number = renderToStaticMarkup(<StampCard block={stamp("number_2")} results={[]} />);
  assertStringIncludes(number, 'aria-label="Number 2 stamp, placed by Unknown"');
  assertStringIncludes(number, ">2</div>");
});

Deno.test("hostile: a script-shaped placer is plain text, and odd sizes draw no NaN", () => {
  const html = renderToStaticMarkup(
    <StampCard
      block={stamp("star", { created: { kind: "person", name: "<img src=x onerror=1>", at: 1 } })}
      results={[]}
    />,
  );
  assert(!html.includes("<img"), html);
  for (const side of [Number.NaN, -4, Number.POSITIVE_INFINITY]) {
    const odd = renderToStaticMarkup(
      <StampCard block={stamp("star", { w: side, h: side })} results={[]} />,
    );
    assert(!odd.includes("NaN") && !odd.includes("Infinity"), String(side));
  }
  // A stored name no build knows draws the thumbs up.
  const unknown = stamp(undefined, { style: JSON.parse('{"stamp":"unicorn"}') });
  assertStringIncludes(
    renderToStaticMarkup(<StampCard block={unknown} results={[]} />),
    "thumbs_up",
  );
});

Deno.test("stamp view: Select similar's row names the stamp, or says there are several", () => {
  assert(STAMP_VIEW.similarWords === stampSimilarWords, "the view hands the menu its words");
  assertEquals(
    stampSimilarWords([stamp("heart"), stamp("heart", { id: "s2" })]),
    "All heart stamps",
  );
  assertEquals(
    stampSimilarWords([stamp("heart"), stamp("star", { id: "s2" })]),
    "All stamps like these",
  );
  assertEquals(stampSimilarWords([stamp("number_4")]), "All number 4 stamps");
  // A stamp with no stamp stored, or one no build knows, is a thumbs up.
  const unknown = stamp(undefined, { style: JSON.parse('{"stamp":"__proto__"}') });
  assertEquals(stampSimilarWords([stamp(undefined), unknown]), "All thumbs up stamps");
  assertEquals(stampSimilarWords([]), "All stamps like these");
  assertEquals(STAMP_LOOKS.heart.group, "marks");
});
