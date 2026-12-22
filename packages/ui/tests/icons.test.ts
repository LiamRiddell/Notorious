import {
  assert,
  assertEquals,
  assertNotEquals,
  assertStringIncludes,
  assertThrows,
} from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import {
  hasIcon,
  ICON_MAX_PX,
  ICON_MIN_PX,
  ICON_SOURCE,
  IconError,
  iconNames,
  iconNudge,
  iconPath,
  iconSet,
  iconSize,
  iconSvg,
  iconViewBox,
} from "../module.ts";
import { ICON_MAP, ICON_NUDGE, ICON_VIEW_BOX } from "../src/iconMap.ts";
import { ICON_PATHS } from "../src/iconPaths.ts";
import { readSpecification } from "#icon-specification";

const specification = readSpecification(
  JSON.parse(await Deno.readTextFile(new URL("../icons/phosphor.json", import.meta.url))),
);

Deno.test("icons: the generated table matches the map, name for name", () => {
  assertEquals(iconNames(), Object.keys(specification.map).sort());
  for (const [name, drawing] of Object.entries(specification.map)) {
    const weight = specification.weightFor[name];
    assertEquals(ICON_MAP[name], weight === undefined ? drawing : `${drawing}@${weight}`, name);
    assert(iconPath(name) !== null, `${name} has no drawing`);
  }
  assertEquals(ICON_SOURCE.set, "phosphor");
  assertEquals(ICON_SOURCE.version, specification.sources.drawings.version);
  assertEquals(ICON_SOURCE.rest, "regular");
  assertEquals(ICON_SOURCE.active, "fill");
});

Deno.test("icons: every path is compact path data the canvas painter reads, in the kit's box", () => {
  assertEquals(ICON_VIEW_BOX, "0 -960 960 960");
  for (const [key, d] of Object.entries(ICON_PATHS)) {
    // Moves, lines, cubic and quadratic curves and closes only: no arcs, no smooth curves.
    assert(
      /^M[0-9\s-]+[mlhvcqz0-9\s-]*$/.test(d),
      `${key} holds a command the painter cannot read`,
    );
    if (key.endsWith("-fill")) {
      const plain = key.slice(0, -5);
      assert(Object.hasOwn(ICON_PATHS, plain), `${key} has no plain form`);
      assertNotEquals(ICON_PATHS[plain], d, `${key} is stored though it equals the plain form`);
    }
  }
});

Deno.test("icons: names a glyph made of lines keep their regular drawing when active", () => {
  for (const name of specification.restOnly) {
    assertEquals(iconPath(name, true), iconPath(name), name);
  }
  // A glyph with an inside does fill when active.
  for (const name of ["sticky-note", "message-square", "star", "lock"]) {
    assertNotEquals(iconPath(name, true), iconPath(name), name);
  }
});

Deno.test("icons: every name the rail, the pen and the moved ms: symbols use is in the set (#1836)", () => {
  const names = [
    "rectangle",
    "highlighter",
    "eraser",
    "eraser-part",
    "lasso",
    "block-arrow",
    "line",
    "elbow-arrow",
    "eyedropper",
    "swap-horiz",
    "activity",
    "underline",
    "strikethrough",
    "list-ordered",
    "check-mark",
    "indeterminate-mark",
    "stop",
    "loader-circle",
    "assistant",
  ];
  for (const name of names) assert(hasIcon(name), name);
});

Deno.test("icons: draws a known icon in currentColor in the kit's box", () => {
  const svg = iconSvg({ name: "search" });
  assertStringIncludes(svg, `viewBox="0 -960 960 960"`);
  assertStringIncludes(svg, `fill="currentColor"`);
  assertStringIncludes(svg, `width="18" height="18"`);
  assertStringIncludes(svg, `data-icon="search"`);
  assertStringIncludes(svg, `aria-hidden="true"`);
  assertStringIncludes(svg, `d="${ICON_PATHS["magnifying-glass"]}"`);
  assert(!svg.includes("<title>"));
});

Deno.test("icons: size names follow the icon tokens; numbers are drawn at whole pixels", () => {
  assertEquals(iconSize("xs"), 14);
  assertEquals(iconSize("sm"), 16);
  assertEquals(iconSize(undefined), 18);
  assertEquals(iconSize("lg"), 20);
  assertEquals(iconSize("xl"), 24);
  assertEquals(iconSize(ICON_MIN_PX), 8);
  assertEquals(iconSize(ICON_MAX_PX), 512);
  // Boundary: a fractional size is drawn at the nearest whole pixel, so its box sits on pixels.
  assertEquals(iconSize(16.004), 16);
  assertEquals(iconSize(17.5), 18);
  assertEquals(iconSize(13.49), 13);
  assertStringIncludes(iconSvg({ name: "plus", size: "xl" }), `width="24"`);
  assertStringIncludes(iconSvg({ name: "plus", size: 23.6 }), `width="24" height="24"`);
});

Deno.test("icons: a nudge moves the glyph by whole pixels at the size it is drawn", () => {
  // chevron-down is nudged up a 24th: 1 px at 24, 1 px at 16 (0.67 rounds), 1 px at 14.
  assertEquals(ICON_NUDGE["chevron-down"], [0, -1]);
  assertEquals(iconNudge("chevron-down", 24), [0, -1]);
  assertEquals(iconNudge("chevron-down", 16), [0, -1]);
  assertEquals(iconNudge("chevron-down", 48), [0, -2]);
  assertEquals(iconNudge("chevron-down", 8), [0, 0]);
  // Moving the ink up 1 px at 24 moves the box's origin down 40 units.
  assertEquals(iconViewBox("chevron-down", 24), "0 -920 960 960");
  assertEquals(iconViewBox("chevron-right", 24), "40 -960 960 960");
  assertEquals(iconViewBox("chevron-right", 16), "60 -960 960 960");
  assertStringIncludes(iconSvg({ name: "chevron-down", size: "xl" }), `viewBox="0 -920 960 960"`);
  // A name with no nudge keeps the box.
  assertEquals(iconViewBox("search", 24), ICON_VIEW_BOX);
  assertEquals(iconNudge("search", 24), [0, 0]);
});

Deno.test("icons: every nudge is at most 3 24ths and names an icon in the set", () => {
  for (const [name, [x, y]] of Object.entries(ICON_NUDGE)) {
    assert(hasIcon(name), name);
    assert(
      Number.isInteger(x) && Number.isInteger(y) && Math.abs(x) <= 3 && Math.abs(y) <= 3,
      name,
    );
    assert(x !== 0 || y !== 0, `${name} is listed with no nudge`);
  }
});

Deno.test("icons: the set handed to the kit is the table, frozen", () => {
  const set = iconSet();
  assert(Object.isFrozen(set));
  assertEquals(set.viewBox, ICON_VIEW_BOX);
  assertEquals(set.map, ICON_MAP);
  assertEquals(set.paths, ICON_PATHS);
  assertEquals(set.nudge, ICON_NUDGE);
  assertEquals([...set.alwaysFilled], ["dot", "stop"]);
});

Deno.test("icons: filled uses the fill drawing where it differs, and falls back where not", () => {
  const plain = iconSvg({ name: "board" });
  const filled = iconSvg({ name: "board", filled: true });
  assertNotEquals(plain, filled);
  assertStringIncludes(filled, `data-filled="true"`);
  assertStringIncludes(filled, `d="${ICON_PATHS["squares-four-fill"]}"`);
  // A glyph made only of lines has one drawing: filled draws the same path.
  assertEquals(iconPath("x", true), iconPath("x"));
});

Deno.test("icons: dot and stop are always filled", () => {
  for (const name of specification.alwaysFilled) {
    const key = ICON_MAP[name];
    assertEquals(iconPath(name), ICON_PATHS[`${key}-fill`] ?? ICON_PATHS[key ?? ""], name);
  }
});

Deno.test("icons: a label names the icon for assistive technology", () => {
  const svg = iconSvg({ name: "settings", label: "Settings" });
  assertStringIncludes(svg, `role="img" aria-label="Settings"`);
  assertStringIncludes(svg, `<title>Settings</title>`);
  assert(!svg.includes("aria-hidden"));
});

Deno.test("icons: an unknown name draws the quiet dashed square, never an error", () => {
  for (const name of ["", "serach", "Search", "search ", "chevron_down", "magnifying-glass"]) {
    const svg = iconSvg({ name });
    assertStringIncludes(svg, `data-icon="unknown"`, JSON.stringify(name));
    assertStringIncludes(svg, `stroke-dasharray="2 3"`);
  }
  assertEquals(iconPath("serach"), null);
});

Deno.test("icons: hostile: inherited names find nothing and the prototype is untouched", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assert(!hasIcon(word), word);
      assertEquals(iconPath(word), null, word);
      assertEquals(iconPath(word, true), null, word);
      assertEquals(iconNudge(word, 24), [0, 0], word);
      assertEquals(iconViewBox(word, 24), ICON_VIEW_BOX, word);
      assertStringIncludes(iconSvg({ name: word }), `data-icon="unknown"`, word);
    }
  });
});

Deno.test("icons: hostile: names and labels shaped like markup stay text", () => {
  for (const text of TEXT_EDGES) {
    const svg = iconSvg({ name: text, label: text });
    assertEquals(svg.match(/<svg/g)?.length, 1, JSON.stringify(text.slice(0, 20)));
    assert(!svg.includes("<script") && !svg.includes("<img"), "markup escaped the attribute");
    assertStringIncludes(svg, `data-icon="unknown"`);
  }
  const quoted = iconSvg({ name: "search", label: `"><script>alert(1)</script>` });
  assertStringIncludes(quoted, `aria-label="&quot;&gt;&lt;script&gt;`);
});

Deno.test("icons: hostile: values of every type as a name draw the placeholder", () => {
  for (const value of VALUE_EDGES) {
    assert(!hasIcon(value));
    assertEquals(iconPath(value), null);
    assertEquals(iconNudge(value, 24), [0, 0]);
    const svg: string = Reflect.apply(iconSvg, undefined, [{ name: value }]);
    assertStringIncludes(svg, `data-icon="unknown"`);
  }
});

Deno.test("icons: refuses sizes it does not draw, by name", () => {
  for (const size of NUMERIC_EDGES) {
    if (size >= ICON_MIN_PX && size <= ICON_MAX_PX) continue;
    assertThrows(() => iconSvg({ name: "plus", size }), IconError);
  }
  for (const size of ["md ", "XL", "constructor", "__proto__", "toString", "", "16px"]) {
    assertThrows(
      () => Reflect.apply(iconSvg, undefined, [{ name: "plus", size }]),
      IconError,
      "is not an icon size",
    );
  }
  for (const size of [null, true, [], {}, 10n]) {
    assertThrows(() => Reflect.apply(iconSize, undefined, [size]), IconError);
  }
  assertThrows(() => iconSvg({ name: "plus", size: 7.99 }), IconError);
  assertThrows(() => iconSvg({ name: "plus", size: 512.01 }), IconError);
});

Deno.test("icons: refuses a label that is not text", () => {
  for (const label of [1, {}, [], Symbol("s"), null]) {
    assertThrows(
      () => Reflect.apply(iconSvg, undefined, [{ name: "plus", label }]),
      IconError,
      "label must be text",
    );
  }
});

Deno.test("icons: drawing every icon in every form is quick and agrees with itself", () => {
  const start = performance.now();
  for (const name of iconNames()) {
    for (const filled of [false, true]) {
      const svg = iconSvg({ name, filled, size: "xl" });
      assertEquals(svg, iconSvg({ name, filled, size: 24 }));
    }
  }
  assertFasterThan(
    performance.now() - start,
    500,
    "drawing every icon twice took over half a second",
  );
});
