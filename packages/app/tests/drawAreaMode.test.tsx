/**
 * @module
 * What Draw an area draws (drawAreaMode.tsx, #1735, design specification 4.20.2 and 4.13): the board
 * dimmed outside the area, `selection` corner brackets, the handles the area's size shows, the size
 * in the pill, and the island at its bottom end; the hint while none is drawn. Every size is a kit
 * token so it holds on screen at every zoom, reduced motion keeps colors and drops growth, and an
 * area that is not one, or text shaped like markup, never reaches the markup. The Export dialog
 * keeps the button and its choices, and says the old words no more.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import type { Camera, Rect } from "@notorious/canvas";
import { motionPolicy, OPACITY } from "@notorious/ui/motion";
import { AREA_DIM_CLASS, areaDimCss } from "@notorious/ui";
import { areaOnScreen } from "../src/drawAreaGeometry.ts";
import { DrawAreaScene, type DrawAreaSceneProps } from "../src/drawAreaMode.tsx";
import { ExportDialog } from "../src/exportDialog.tsx";
import type { AreaRect } from "../src/exportOptions.ts";
import { SaveChooserContext } from "../src/folderField.tsx";
import { Dialog } from "../src/overlays.tsx";
import { WithMessages } from "../src/withMessages.tsx";

const VIEW = { w: 1200, h: 800 };
const AREA: AreaRect = { x: 100, y: 100, w: 1234, h: 567 };

/**
 * A value as it arrives from outside the page's types, carrying no claim about its shape.
 */
function outside(value: unknown) {
  return JSON.parse(JSON.stringify(value));
}

/**
 * The scene drawn for an area at a camera, over the common props.
 */
function scene(
  area: AreaRect | null,
  camera: Camera = { x: 0, y: 0, zoom: 1 },
  props: Partial<DrawAreaSceneProps> = {},
): string {
  const onScreen: Rect | null = area === null ? null : areaOnScreen(camera, area);
  return renderToStaticMarkup(
    <WithMessages slice="exportDialog">
      <DrawAreaScene
        area={area}
        onScreen={onScreen}
        view={VIEW}
        shown
        leaving={false}
        hover={null}
        pressed={null}
        onBack={() => {}}
        onExport={() => {}}
        {...props}
      />
    </WithMessages>,
  );
}

/**
 * How many times `part` appears in `markup`.
 */
function count(markup: string, part: string): number {
  return markup.split(part).length - 1;
}

Deno.test("an area draws the dim, four brackets, eight handles, the size and the island", () => {
  const markup = scene(AREA, { x: 0, y: 0, zoom: 0.5 });
  assertEquals(count(markup, "data-draw-bracket="), 4);
  assertEquals(count(markup, "data-draw-handle="), 8);
  assertStringIncludes(markup, "data-draw-scrim");
  assertStringIncludes(markup, "data-draw-rect");
  // The size is in board units, formatted, whatever the zoom: 1,234 by 567.
  assertStringIncludes(markup, "1,234 × 567");
  assertStringIncludes(markup, "data-draw-island");
  assertStringIncludes(markup, ">Back<");
  assertStringIncludes(markup, ">Export<");
  assertFalse(markup.includes("data-draw-hint"));
});

Deno.test("the board outside the area dims with the kit's area-dim class at full strength, and not before it is shown", () => {
  const shown = scene(AREA);
  // The class carries the tokens; the box fades with its opacity and multiplies no alpha.
  assertStringIncludes(shown, `class="${AREA_DIM_CLASS} `);
  assertFalse(shown.includes("var(--scrim)"));
  assertFalse(shown.includes("100vmax"));
  assertFalse(shown.includes(`opacity:${OPACITY["opacity-dimmed"]}`));
  assertStringIncludes(shown, "opacity:1");
  assertStringIncludes(shown, "duration-[var(--duration-base)]");
  const before = scene(AREA, undefined, { shown: false });
  assertStringIncludes(before, "opacity:0");
  // The parts fade over duration-swap, in on ease-standard and out on ease-exit.
  assertStringIncludes(shown, "duration-[var(--duration-swap)]");
  assertStringIncludes(shown, "ease-[var(--ease-standard)]");
  const leaving = scene(AREA, undefined, { shown: false, leaving: true });
  assertStringIncludes(leaving, "ease-[var(--ease-exit)]");
  // Both fades give way to reduced motion through the app's variant.
  assertStringIncludes(shown, "motion-reduce:transition-none");
});

Deno.test("the dim has no hole while no area is drawn, and a hint says how to draw one", () => {
  const markup = scene(null);
  assertStringIncludes(markup, "data-draw-scrim");
  assertStringIncludes(markup, "data-draw-hint");
  assertStringIncludes(markup, "Drag on the board to draw the area to export.");
  assertEquals(count(markup, "data-draw-handle="), 0);
  assertEquals(count(markup, "data-draw-bracket="), 0);
  assertFalse(markup.includes("data-draw-size"));
  // Back is there for a pointer; Export is not, with nothing to export.
  assertStringIncludes(markup, ">Back<");
  assertFalse(markup.includes(">Export<"));
});

Deno.test("every size is a token, so the handles, brackets, pill and island hold their size at every zoom", () => {
  const sizes = (zoom: number): string[] => {
    const markup = scene(AREA, { x: 0, y: 0, zoom });
    return [
      ...markup.matchAll(/width:(var\(--[a-z-]+\))/g),
      ...markup.matchAll(/height:(var\(--[a-z-]+\))/g),
    ].map((found) => found[1] ?? "");
  };
  const wide = sizes(0.25);
  assert(wide.length >= 8, "the handles and the pill carry token sizes");
  assertEquals(sizes(0.25), sizes(8));
  assertEquals(sizes(1), sizes(64));
  assert(new Set(wide).has("var(--handle-size)"));
  assert(new Set(wide).has("var(--chip-sm)"));
  // The brackets' arms are the hit target, never the area's size scaled by the zoom.
  assertStringIncludes(scene(AREA, { x: 0, y: 0, zoom: 8 }), "min(var(--hit-target-min)");
});

Deno.test("the handles an area shows follow its size on screen: eight, corners, one, none", () => {
  const handles = (screenWidth: number) =>
    count(scene({ x: 0, y: 0, w: screenWidth, h: screenWidth }), "data-draw-handle=");
  assertEquals(handles(400), 8);
  // The side handles come from 40 pixels on a side, corners alone below, one under 24, none under 16.
  assertEquals(handles(30), 4);
  assertEquals(handles(20), 1);
  assertEquals(handles(10), 0);
  // An area of one unit seen at the least zoom still has its brackets and no crash.
  const tiny = scene({ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, zoom: 0.02 });
  assertStringIncludes(tiny, "1 × 1");
  assertEquals(count(tiny, "data-draw-bracket="), 4);
});

Deno.test("the area is one Tab stop named with its size, the handles are pointer only, and Back and Export follow", () => {
  const markup = scene(AREA);
  // One stop on the rectangle, a group named "Area, 1,234 by 567" and described by the keys.
  assertEquals(count(markup, "data-draw-stop"), 1);
  assertStringIncludes(markup, 'aria-label="Area, 1,234 by 567"');
  assertStringIncludes(markup, 'role="group"');
  assertStringIncludes(markup, 'tabindex="0"');
  // The eight handles are hidden from a screen reader and are no button, no stop.
  assertEquals(count(markup, '<span aria-hidden="true" data-draw-handle'), 8);
  assertEquals(count(markup, '<button type="button" data-draw-handle'), 0);
  assertEquals(count(markup, "<button"), 2);
  // The stop comes before the island, so Tab visits the area first and Export last.
  assert(markup.indexOf("data-draw-stop") < markup.indexOf("data-draw-island"));
  assert(markup.indexOf(">Back<") < markup.indexOf(">Export<"));
  // Back says it keeps the area.
  assertStringIncludes(markup, 'title="Goes back and keeps your area. Escape does the same."');
  // The visual pill is hidden from a screen reader; one live region tells the settled size.
  assertStringIncludes(markup, 'data-draw-size=""');
  assertEquals(count(markup, 'role="status"'), 1);
  assertFalse(/<div[^>]*role="status"[^>]*data-draw-size/.test(markup));
  assertStringIncludes(
    scene(AREA, undefined, { announcement: "1,234 × 567" }),
    "1,234 × 567</div>",
  );
});

Deno.test("a hovered handle grows to the hover size and a pressed one fills selection-soft; reduced motion keeps color, drops growth", () => {
  const hovered = scene(AREA, undefined, { hover: "se" });
  assertStringIncludes(hovered, "var(--handle-size-hover)");
  assertStringIncludes(hovered, "var(--selection)");
  const pressed = scene(AREA, undefined, { pressed: "nw" });
  assertStringIncludes(pressed, "var(--selection-soft)");
  assertStringIncludes(pressed, "var(--handle-size-hover)");
  // Inside the area or none is a handle's state no more.
  assertFalse(scene(AREA, undefined, { hover: "move" }).includes("var(--handle-size-hover)"));
  assertFalse(scene(AREA, undefined, { pressed: "new" }).includes("var(--handle-size-hover)"));
  motionPolicy.choose("on");
  try {
    const reduced = scene(AREA, undefined, { hover: "se", pressed: "nw" });
    assertFalse(reduced.includes("var(--handle-size-hover)"));
    assertStringIncludes(reduced, "var(--selection-soft)");
  } finally {
    motionPolicy.choose("system");
  }
});

Deno.test("an area that is not one draws the hint, never its numbers, whatever it holds", () => {
  // Numbers that are no area, as the page types them; then shapes that are not an area at all.
  const numbers: AreaRect[] = [
    { x: Number.NaN, y: 0, w: 10, h: 10 },
    { x: 0, y: 0, w: Infinity, h: 10 },
    { x: 0, y: 0, w: -5, h: 10 },
    { x: 0, y: 0, w: 0, h: 0 },
    { x: 0, y: 0, w: 2e6, h: 10 },
  ];
  const shapes: unknown[] = [
    { x: "<script>alert(1)</script>", y: 0, w: 10, h: 10 },
    { x: 0, y: 0, w: "<img src=x onerror=alert(1)>", h: 10 },
    ...PROTOTYPE_WORDS.map((word) => ({ x: word, y: word, w: word, h: word })),
    ...TEXT_EDGES.map((text) => ({ x: 0, y: 0, w: text, h: text })),
    {},
  ];
  const areas = [...numbers, ...shapes.map((shape) => outside(shape))];
  for (const area of areas) {
    const markup = scene(area, undefined, { onScreen: { x: 10, y: 10, w: 50, h: 50 } });
    assertStringIncludes(markup, "data-draw-hint");
    assertFalse(markup.includes("data-draw-size"), JSON.stringify(area));
    assertFalse(markup.includes("<script"), JSON.stringify(area));
    assertFalse(markup.includes("onerror"), JSON.stringify(area));
    assertEquals(count(markup, "data-draw-handle="), 0);
  }
});

Deno.test("an area off the screen or at a camera that cannot be read draws the hint, not a crash", () => {
  const farOff = scene({ x: 9e8, y: -9e8, w: 100, h: 100 });
  assertStringIncludes(farOff, "data-draw-bracket");
  for (const camera of [{ x: 0, y: 0, zoom: 0 }, { x: Number.NaN, y: 0, zoom: 1 }]) {
    const markup = scene(AREA, camera);
    assertStringIncludes(markup, "data-draw-hint");
    assertFalse(markup.includes("NaN"));
  }
});

Deno.test("the pill and the island stay on the view for an area at its edges", () => {
  // An area that fills the view leaves no room under or over: the pill and island are at its foot.
  const full = scene({ x: 0, y: 0, w: 1200, h: 800 });
  assertStringIncludes(full, "data-draw-size");
  assertFalse(/top:-\d/.test(full), "nothing is placed above the view");
  // An area past the view's end anchors the island at the view's end.
  const past = scene({ x: 1000, y: 100, w: 5000, h: 200 });
  assertStringIncludes(past, "left:1200px");
});

Deno.test("the dialog keeps the Draw an area button, and tells no more that drawing is to come", () => {
  const markup = renderToStaticMarkup(
    <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
      <ExportDialog
        name="Trip budget"
        folder="D:\\Exports"
        oneFile
        picture={{ selected: 0, draw: () => Promise.resolve(null) }}
        initialFormat="png"
        onExport={() => Promise.resolve({ folder: "D:\\Exports", written: [] })}
        onDone={() => {}}
        onClose={() => {}}
      />
    </SaveChooserContext.Provider>,
  );
  assertStringIncludes(markup, ">Draw an area<");
  assertFalse(/to come|coming soon|next change/i.test(markup));
  // The dialog is drawn (not stepped aside) before a draw starts, with its destination field.
  assertStringIncludes(markup, 'role="dialog"');
  assertStringIncludes(markup, "Trip budget.png");
});

Deno.test("a dialog stepped aside is not drawn, and is drawn again with its words when it returns", () => {
  const dialog = (open: boolean | undefined) =>
    renderToStaticMarkup(
      <Dialog
        {...(open === undefined ? {} : { open })}
        title="Export Trip budget"
        submit="Export"
        onClose={() => {}}
        onSubmit={() => {}}
      >
        <p>kept field</p>
      </Dialog>,
    );
  assertEquals(dialog(false), "");
  for (const shown of [true, undefined]) {
    const markup = dialog(shown);
    assertStringIncludes(markup, 'role="dialog"');
    assertStringIncludes(markup, "kept field");
  }
});

Deno.test("Enter with no area drawn asks for one in sight and aloud, and says nothing when asked for none", () => {
  const asked = scene(null, undefined, {
    needed: true,
    announcement: "Draw an area first, then press Enter.",
  });
  assertStringIncludes(asked, "data-draw-needed");
  assertStringIncludes(asked, "Draw an area first, then press Enter.</p>");
  assertStringIncludes(asked, "var(--selection)");
  assertStringIncludes(asked, "Draw an area first, then press Enter.</div>");
  const quiet = scene(null);
  assertFalse(quiet.includes("data-draw-needed"));
  assertStringIncludes(quiet, "Drag on the board to draw the area to export.");
});

Deno.test("the dim's tokens: a faint lift and a strong shade in dark, a warm shade in light, forced colors keep an outline", () => {
  const dark = areaDimCss();
  const parts = dark.split('[data-theme="dark"]');
  assertEquals(parts.length, 2);
  assertStringIncludes(parts[1] ?? "", "--area-dim: rgba(0, 0, 0, 0.7)");
  assertStringIncludes(parts[1] ?? "", "--area-lift: rgba(255, 255, 255, 0.06)");
  assertStringIncludes(parts[0] ?? "", "--area-dim: rgba(20, 19, 17, 0.32)");
  assertStringIncludes(dark, "--area-dim-spread: 100vmax");
  assertStringIncludes(dark, "box-shadow: 0 0 0 var(--area-dim-spread) var(--area-dim)");
  assertStringIncludes(dark, "@media (forced-colors: active)");
  assertStringIncludes(dark, "outline: var(--stroke-emphasis) solid CanvasText");
  // The pill and the island's buttons keep readable words in system colors.
  assertStringIncludes(dark, "[data-draw-size] { background: Highlight; color: HighlightText; }");
  assertStringIncludes(dark, "[data-draw-island] .nui-button { background: ButtonFace;");
  // Under a dark system with no theme chosen the dark values apply too.
  assertStringIncludes(areaDimCss({ followSystem: true }), "prefers-color-scheme: dark");
});
