/**
 * @module
 * A shape's outline cross fade and its translated name (#1895): only an outline that changes
 * fades, never a new fill or a move, and never under reduced motion; the fade's two halves are the
 * kit's `outline.exit` and `outline.enter`, over `duration-swap` on `ease-standard`, gone at once
 * when motion is reduced; and the card's screen reader name and the mirror's summary say the
 * outline's catalog name ("Shape, Rhombus"), in the language shown, never its id.
 */
import "#plugin-words";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { DURATION, EASING, motion } from "@notorious/ui/motion";
import { accent, inLanguage } from "#plugin-words";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { outlineCrossFades } from "../src/shapeOutlineSwap.ts";
import { ShapeCard } from "../src/shapeCard.tsx";
import { SHAPE_VIEW, shapeAccessibleName } from "../src/shapeView.ts";

/**
 * A shape with its defaults filled in.
 */
function shape(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "s1",
    kind: "shape",
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text: "Did it work?",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("outline swap: only a new outline cross fades, and never under reduced motion", () => {
  const rectangle = shape();
  const rhombus = shape({ style: { shape: "rhombus" } });
  assert(outlineCrossFades(rectangle, rhombus, false));
  assert(!outlineCrossFades(rectangle, rhombus, true), "reduced motion swaps at once");
  // A card drawn for the first time, a new fill, a move or a resize draws at once.
  assert(!outlineCrossFades(undefined, rhombus, false));
  assert(!outlineCrossFades(rhombus, shape({ style: { shape: "rhombus", fill: "red" } }), false));
  assert(!outlineCrossFades(rhombus, shape({ x: 400, w: 50, style: { shape: "rhombus" } }), false));
  // No outline named and a rectangle named draw the same, so nothing fades between them.
  assert(!outlineCrossFades(rectangle, shape({ style: { shape: "rectangle" } }), false));
});

Deno.test("outline swap: the fade is duration-swap on ease-standard, at once when reduced", () => {
  for (const [kind, from, to] of [["outline.enter", 0, 1], ["outline.exit", 1, 0]] as const) {
    const specification = motion(kind);
    assertEquals(specification.duration, DURATION["duration-swap"], kind);
    assertEquals(specification.easing, EASING["ease-standard"], kind);
    assertEquals(specification.keyframes, [{ opacity: from }, { opacity: to }], kind);
    assertEquals(specification.reduced.duration, 0, `${kind} at once when reduced`);
    assertEquals(specification.reduced.keyframes, [], kind);
  }
});

Deno.test("outline swap: hostile: an outline this build does not know swaps like a rectangle", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "<script>alert(1)</script>", ""]) {
      const style = JSON.parse(JSON.stringify({ shape: word }));
      assert(!outlineCrossFades(shape(), shape({ style }), false), word);
      assert(outlineCrossFades(shape({ style }), shape({ style: { shape: "star" } }), false), word);
    }
  });
});

Deno.test("shape name: the card and the mirror say the outline's catalog name, not its id", async () => {
  const timer = shape({ style: { shape: "bpmn_start_event_timer" } });
  const html = renderToStaticMarkup(<ShapeCard block={timer} results={[]} />);
  assertStringIncludes(html, 'aria-label="Shape, Timer start event"');
  assert(!html.includes("Bpmn start event timer"), "no de-snaked id");
  assertStringIncludes(html, 'data-outline="shown"');
  assert(!html.includes('data-outline="leaving"'), "a first draw fades nothing");
  const rhombus = shape({ style: { shape: "rhombus" } });
  assertEquals(shapeAccessibleName(rhombus), "Rhombus, Did it work?");
  const lines = "\n  Yes\nno";
  assertEquals(
    shapeAccessibleName(shape({ text: lines, style: { shape: "circle" } })),
    "Oval, Yes",
  );
  assertEquals(SHAPE_VIEW.accessibleName?.(rhombus), "Rhombus, Did it work?");
  assertEquals(SHAPE_VIEW.accessibleSummary, undefined, "the text is in the name, not a count");
  // In another language, the name is that language's.
  assertEquals(
    await inLanguage("en-XA", () => shapeAccessibleName(rhombus)),
    `${accent("Rhombus")}, Did it work?`,
  );
  const accented = await inLanguage(
    "en-XA",
    () => renderToStaticMarkup(<ShapeCard block={rhombus} results={[]} />),
  );
  assert(!accented.includes('aria-label="Shape, Rhombus"'), "not English in en-XA");
  assertStringIncludes(accented, accent("Rhombus"));
});
