import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { join, toFileUrl } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, removeWithRetry, TEXT_EDGES } from "#test-kit";
import { ownField } from "@notorious/validation";
import {
  isPlainCss,
  readTokens,
  renderModules,
  resolveColor,
  type ThemedToken,
  TOKEN_MODULES,
} from "../tokens.ts";

const root = new URL("../../packages/ui/", import.meta.url);
const realText = await Deno.readTextFile(new URL("tokens/tokens.json", root));
const real = (): unknown => JSON.parse(realText);

/**
 * A small valid set to break one part at a time.
 */
const base = () => ({
  name: "Test",
  version: 1,
  color: {
    themes: [{ id: "light" }, { id: "dark" }],
    tokens: [
      { name: "ink", value: { light: "#000000", dark: "#ffffff" }, usage: "Text." },
      { name: "ink-alias", value: "{ink}", usage: "Text again." },
    ],
  },
  type: {
    families: { sans: "system-ui, sans-serif" },
    groups: [{
      family: "sans",
      styles: [{
        name: "text-body",
        fontSize: "15px",
        lineHeight: "24px",
        fontWeight: 400,
        letterSpacing: null,
        usage: "Body.",
      }],
    }],
  },
  shadow: { tokens: [{ name: "shadow-a", value: { light: "none", dark: "none" }, usage: "A." }] },
  spacing: { tokens: [{ name: "space-1", value: "4px", usage: "Four." }] },
  radius: { tokens: [{ name: "radius-a", value: "4px", usage: "Four." }] },
  size: { tokens: [{ name: "control", value: "36px", usage: "Controls." }] },
  stroke: { tokens: [{ name: "ring", value: "2px", usage: "Rings." }] },
  blur: { tokens: [{ name: "blur-a", value: "6px", usage: "Glass." }] },
  opacity: { tokens: [{ name: "opacity-a", value: "0.45", usage: "Disabled." }] },
  scale: { tokens: [{ name: "scale-a", value: "0.97", usage: "Pressed." }] },
  line: { tokens: [{ name: "flow-a", value: "5", usage: "A gap." }] },
  duration: { tokens: [{ name: "fast", value: "120ms", usage: "Hover." }] },
  easing: { tokens: [{ name: "ease", value: "cubic-bezier(0.2, 0, 0, 1)", usage: "All." }] },
  z: { tokens: [{ name: "z-top", value: "60", usage: "Toasts." }] },
});

/**
 * A copy of the small valid set with the value at `path` replaced, to break one part at a time.
 * The copy is plain JSON, so any value can go anywhere, which is what a broken file holds.
 */
function withValue(path: readonly (string | number)[], value: unknown): unknown {
  const copy: unknown = JSON.parse(JSON.stringify(base()));
  let parent: unknown = copy;
  for (const key of path.slice(0, -1)) parent = ownField(parent, String(key));
  const last = path.at(-1);
  if (typeof parent !== "object" || parent === null || last === undefined) {
    throw new Error(`the test set has no ${path.join(".")}`);
  }
  Reflect.set(parent, String(last), value);
  return copy;
}

async function formatted(text: string): Promise<string> {
  const child = new Deno.Command(Deno.execPath(), {
    args: ["fmt", "--ext=ts", "-"],
    stdin: "piped",
    stdout: "piped",
  }).spawn();
  const writer = child.stdin.getWriter();
  await writer.write(new TextEncoder().encode(text));
  await writer.close();
  const out = await child.output();
  assert(out.success, "deno fmt failed");
  return new TextDecoder().decode(out.stdout);
}

Deno.test("tokens tool: reads the real tokens.json", () => {
  const specification = readTokens(real());
  assertEquals(specification.name, "Notorious UI");
  assertEquals(specification.colors.length, 165);
  // The kit's 15 type styles and the website's text-hero, text-section and text-card-title.
  assertEquals(specification.type.length, 18);
  assert(specification.colors.some((token) => token.name === "secondary-hover"));
  assert(
    specification.colors.some((token) => token.name === "result-soft"),
    "kit 27 adds result-soft",
  );
  assert(
    [...specification.colors, ...specification.size].every((token) => token.usage.length > 0),
    "a usage line each",
  );
});

Deno.test("tokens tool: the checked-in modules are exactly what tokens.json generates", async () => {
  const modules = renderModules(readTokens(real()));
  for (const file of TOKEN_MODULES) {
    const want = await formatted(modules[file]);
    const have = await Deno.readTextFile(new URL(`src/${file}`, root));
    assertEquals(have, want, `run \`deno task tokens:sync\` (${file})`);
  }
});

Deno.test("tokens tool: every token's usage line rides along as its doc comment", () => {
  const text = Object.values(renderModules(readTokens(real()))).join("\n");
  assertStringIncludes(text, " * Hover fill for the secondary button");
  assertStringIncludes(
    text,
    `"secondary-hover": /* @__PURE__ */ Object.freeze({ light: "#e6e4e0", dark: "#2a2a2f" })`,
  );
  // Every table is marked pure, so a table the page never reads is left out of its bundle.
  assertEquals(text.match(/(?<!\/\* @__PURE__ \*\/ )Object\.freeze\(/g), null);
});

Deno.test("tokens tool: references resolve per theme, through chains", () => {
  const specification = readTokens(base());
  const map = new Map(specification.colors.map((token) => [token.name, token]));
  assertEquals(resolveColor(map, "ink-alias", "light"), "#000000");
  assertEquals(resolveColor(map, "ink-alias", "dark"), "#ffffff");
});

Deno.test("tokens tool: refuses a reference loop or a reference to nothing", () => {
  const loop = withValue(["color", "tokens"], [
    { name: "a", value: "{b}", usage: "A." },
    { name: "b", value: { light: "{a}", dark: "#000000" }, usage: "B." },
  ]);
  assertThrows(() => readTokens(loop), Error, "refers to itself");
  const missing = withValue(["color", "tokens", 1, "value"], "{nowhere}");
  assertThrows(() => readTokens(missing), Error, `"nowhere", which is not a color`);
  assertThrows(
    () => resolveColor(new Map<string, ThemedToken>(), "x", "light"),
    Error,
    "not a color",
  );
});

Deno.test("tokens tool: refuses each malformed part by name", () => {
  // Each case breaks one part of a good file and names the words its error must contain.
  const style = ["type", "groups", 0, "styles", 0];
  const cases: [string, (string | number)[], unknown][] = [
    ["light then dark", ["color", "themes"], [{ id: "dark" }, { id: "light" }]],
    ['value: missing field "dark"', ["color", "tokens", 0, "value"], { light: "#000" }],
    ["no usage line", ["size", "tokens", 0, "usage"], "  "],
    ["named twice", ["radius", "tokens", 0, "name"], "space-1"],
    ["wrong form", ["size", "tokens", 0, "value"], "36"],
    ["wrong form", ["size", "tokens", 0, "value"], "1.5rem"],
    ["wrong form", ["duration", "tokens", 0, "value"], "0.2s"],
    ["wrong form", ["z", "tokens", 0, "value"], "top"],
    ["100 to 900", [...style, "fontWeight"], 450],
    ["letterSpacing: must be in em", [...style, "letterSpacing"], "1px"],
    ["family that is not listed", ["type", "groups", 0, "family"], "serif"],
    ["light and a dark shadow", ["shadow", "tokens", 0, "value"], "none"],
    ['blur: missing field "tokens"', ["blur"], {}],
    ["version: must be a whole number", ["version"], 1.5],
  ];
  for (const [message, path, value] of cases) {
    assertThrows(() => readTokens(withValue(path, value)), Error, message);
  }
  assertThrows(() => readTokens(null), Error, "tokens.json: must be an object");
  assertThrows(() => readTokens([]), Error, "tokens.json: must be a plain object");
});

Deno.test("tokens tool: hostile: CSS that would escape its declaration is refused", () => {
  for (
    const value of [
      "red; } body { display: none",
      "red</style><script>alert(1)</script>",
      "url(x) \\",
      "red\n--x: 1",
      "",
      "a".repeat(401),
      "{ink",
      "{INK}",
      "red\u0000",
    ]
  ) {
    const tokens = withValue(["color", "tokens", 0, "value"], { light: value, dark: "#000000" });
    assertThrows(() => readTokens(tokens), Error, "not a plain CSS value", value);
    const easing = withValue(["easing", "tokens", 0, "value"], value);
    assertThrows(() => readTokens(easing), Error, undefined, value);
  }
});

Deno.test("tokens tool: hostile: names that are not plain words, or that every object has", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "Ink", "ink_1", "-ink", "a".repeat(65)]
    ) {
      const tokens = withValue(["color", "tokens", 0, "name"], name);
      assertThrows(() => readTokens(tokens), Error, undefined, name);
      const size = withValue(["size", "tokens", 0, "name"], name);
      assertThrows(() => readTokens(size), Error, undefined, name);
    }
    const proto = JSON.parse(`{"__proto__": {"polluted": true}}`);
    assertThrows(() => readTokens({ ...base(), color: proto }), Error);
  });
});

Deno.test("tokens tool: hostile: a usage line cannot end its comment early", () => {
  const tokens = withValue(["size", "tokens", 0, "usage"], "Ends here */ export const x = 1; /*");
  const text = renderModules(readTokens(tokens))["sizeTokens.ts"];
  assertStringIncludes(text, " * Ends here *\\/ export const x = 1; /*\n");
  assert(!text.includes("*/ export const x"));
  const long = withValue(["size", "tokens", 0, "usage"], "x".repeat(2001));
  assertThrows(() => readTokens(long), Error, "usage: must be at most 2000 characters");
});

Deno.test("tokens tool: a generated module is valid TypeScript with the values in it", async () => {
  const modules = renderModules(readTokens(base()));
  // A folder and a file named with a #, a space, a % and a letter with an accent: the module is
  // imported by a file URL built from the path, so any of them in the path must still read (#1372).
  const folder = await Deno.makeTempDir({ prefix: "tokens #1 100% é " });
  const file = join(folder, "generated #1.ts");
  const colors = join(folder, "generated #1 colors.ts");
  const sizes = join(folder, "generated #1 sizes.ts");
  const motion = join(folder, "generated #1 motion.ts");
  try {
    await Deno.writeTextFile(file, modules["tokens.ts"]);
    await Deno.writeTextFile(colors, modules["colorTokens.ts"]);
    await Deno.writeTextFile(sizes, modules["sizeTokens.ts"]);
    await Deno.writeTextFile(motion, modules["motionTokens.ts"]);
    const generated = await import(toFileUrl(file).href);
    assertEquals(generated.Z_TOKENS, { "z-top": 60 });
    assertEquals(generated.UNITLESS_BLURS, []);
    const generatedSizes = await import(toFileUrl(sizes).href);
    assertEquals(generatedSizes.SIZE_TOKENS, { control: 36 });
    const generatedMotion = await import(toFileUrl(motion).href);
    assertEquals(generatedMotion.DURATION_TOKENS, { fast: 120 });
    assertEquals(generatedMotion.OPACITY, { "opacity-a": 0.45 });
    assertEquals(generatedMotion.SCALE, { "scale-a": 0.97 });
    assertEquals(generatedMotion.LINE_TOKENS, { "flow-a": 5 });
    assertEquals(generatedMotion.DURATION, generatedMotion.DURATION_TOKENS);
    assertEquals(generatedMotion.EASING, { ease: "cubic-bezier(0.2, 0, 0, 1)" });
    const generatedColors = await import(toFileUrl(colors).href);
    assertEquals(generatedColors.COLOR_TOKENS["ink-alias"], "{ink}");
    assert(Object.isFrozen(generatedColors.COLOR_TOKENS.ink));
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("tokens tool: a measure derived from the base step keeps its expression for the CSS", () => {
  const step = { name: "space-1", value: "4px", usage: "Four." };
  const derived = { ...step, expression: "calc(var(--space-unit) * 1)" };
  const specification = readTokens({ ...base(), spacing: { tokens: [derived] } });
  assertEquals(specification.spacing[0]?.expression, "calc(var(--space-unit) * 1)");
  assertStringIncludes(renderModules(specification)["tokens.ts"], "TOKEN_EXPRESSIONS");
  // The real set writes its scale and control sizes from the step.
  const real = readTokens(JSON.parse(realText));
  assertEquals(
    real.size.find((token) => token.name === "control-md")?.expression,
    "calc(var(--space-unit) * 9)",
  );
});

Deno.test("tokens tool: hostile: an expression in any other form is refused", () => {
  for (
    const expression of [
      "calc(var(--space-unit) * 1); } body { display: none",
      "calc(var(--other) * 2)",
      "calc(var(--space-unit) * 1e9)",
      "expression(alert(1))",
      "",
      7,
      null,
    ]
  ) {
    const step = { name: "space-1", value: "4px", usage: "Four.", expression };
    const tokens = { ...base(), spacing: { tokens: [step] } };
    assertThrows(() => readTokens(tokens), Error, "expression", String(expression));
  }
});

Deno.test("tokens tool: isPlainCss accepts CSS values and refuses what could escape them", () => {
  for (
    const value of ["#ff5a36", "rgba(0, 0, 0, 0.5)", "system-ui, sans-serif", "x", "a".repeat(400)]
  ) {
    assert(isPlainCss(value), value);
  }
  for (
    const value of [
      "",
      "a".repeat(401),
      "a;b",
      "a{",
      "a}",
      "<",
      ">",
      "a\\b",
      "a\tb",
      "a\u007fb",
      "a\u0000",
    ]
  ) {
    assert(!isPlainCss(value), JSON.stringify(value));
  }
  // Characters that only look like a closer are not closers.
  assert(isPlainCss("a\uff1bb"));
});

/**
 * The small valid set with one section's tokens replaced.
 */
function withTokens(section: "spacing" | "size" | "z", tokens: unknown[]): Record<string, unknown> {
  return { ...base(), [section]: { tokens } };
}

/**
 * A spacing token of `value`.
 */
const space = (value: string, name = "space-1") => ({ name, value, usage: "Four." });

Deno.test("tokens tool: a style without tracking stores null, and notes are left unread", () => {
  const style = {
    name: "text-body",
    fontSize: "15px",
    lineHeight: "24px",
    fontWeight: 400,
    usage: "Body.",
    sample: "Aa",
  };
  const file = {
    ...base(),
    type: { families: { sans: "serif" }, groups: [{ family: "sans", note: "n", styles: [style] }] },
    spacing: { note: "Grid.", tokens: [space("4px")] },
  };
  assertEquals(readTokens(file).type[0]?.letterSpacing, null);
});

Deno.test("tokens tool: a family shares the one set of names, with its font prefix", () => {
  const clash = withTokens("size", [{ name: "font-sans", value: "36px", usage: "Controls." }]);
  assertThrows(() => readTokens(clash), Error, `"font-sans" is named twice`);
  for (const family of ["Sans", "sans_serif", "a".repeat(60)]) {
    const tokens = { ...base(), type: { families: { [family]: "serif" }, groups: [] } };
    assertThrows(() => readTokens(tokens), Error, undefined, family);
    const grouped = {
      ...base(),
      type: { ...base().type, families: { [family]: "serif" }, groups: [{ family, styles: [] }] },
    };
    assertThrows(() => readTokens(grouped), Error, "is not lower-case words", family);
  }
});

Deno.test("tokens tool: edge: lists, versions and measures at their limits", () => {
  const many = Array.from({ length: 1001 }, (_, index) => space("4px", `space-${index}`));
  assertThrows(
    () => readTokens(withTokens("spacing", many)),
    Error,
    "spacing.tokens: must hold at most 1000 items",
  );
  assertThrows(
    () => readTokens(withTokens("z", [])),
    Error,
    "z.tokens: must hold at least 1 item",
  );
  assertThrows(() => readTokens({ ...base(), version: 0 }), Error, "version: must be from 1");
  // Digits from other scripts and a zero-width space are not px.
  for (const value of ["٤px", "4\u200bpx", "04px", "100000px", "-4px"]) {
    assertThrows(
      () => readTokens(withTokens("spacing", [space(value)])),
      Error,
      "wrong form",
      value,
    );
  }
  assertEquals(readTokens(withTokens("spacing", [space("99999px")])).spacing[0]?.value, "99999px");
});

Deno.test("tokens tool: hostile: a family named after an inherited field is refused", async () => {
  await expectPrototypeUntouched(() => {
    for (const family of ["__proto__", "constructor", "prototype"]) {
      const families = JSON.parse(`{"${family}": "serif"}`);
      const tokens = { ...base(), type: { ...base().type, families } };
      assertThrows(() => readTokens(tokens), Error, "families", family);
    }
  });
});

Deno.test("tokens tool: a layer runs up to the highest a browser stacks, and no further", () => {
  const layer = (value: string) => ({ name: "z-top", value, usage: "The top." });
  for (const value of ["0", "60", "-1", "2147483647", "-2147483647"]) {
    assertEquals(readTokens(withTokens("z", [layer(value)])).z[0]?.value, value);
  }
  // Past the 32-bit whole number CSS reads z-index as, in digits or in length, it is refused.
  for (const value of ["2147483648", "-2147483648", "9999999999", "10000000000"]) {
    assertThrows(() => readTokens(withTokens("z", [layer(value)])), Error, "z.tokens", value);
  }
  // Only plain whole numbers: no leading zero, no fraction, no unit, no other script's digits.
  for (const value of ["007", "1.5", "10px", "١٠", "1e9", "+5", " 5", "", "auto"]) {
    assertThrows(() => readTokens(withTokens("z", [layer(value)])), Error, "z.tokens", value);
  }
  // The real set's window edges sit at the top.
  const real = readTokens(JSON.parse(realText));
  assertEquals(real.z.find((token) => token.name === "z-window-edge")?.value, "2147483647");
});

/**
 * The small valid set with one token of `section` given `value`.
 */
function withOne(
  section: "opacity" | "scale" | "line" | "blur" | "duration",
  value: unknown,
): unknown {
  return withValue([section, "tokens", 0, "value"], value);
}

Deno.test("tokens tool: opacities are unitless numbers from 0 to 1", () => {
  for (const value of ["0.45", "0", "1", "0.0001", "1.0"]) {
    assertEquals(readTokens(withOne("opacity", value)).opacity[0]?.value, value);
  }
  // Out of range, signed, in another unit, in an exponent, not a number, or escaping its line.
  for (
    const value of ["-1", "1.5", "1.0001", "NaN", "Infinity", "1e9", ".5", "045", "45%", "0.45;"]
  ) {
    assertThrows(() => readTokens(withOne("opacity", value)), Error, "opacity.tokens", value);
  }
  // A number written as JSON rather than CSS text is refused too.
  assertThrows(() => readTokens(withOne("opacity", 0.45)), Error, "opacity.tokens");
  assertThrows(() => readTokens(withOne("opacity", "0.12345")), Error, "opacity.tokens");
});

Deno.test("tokens tool: a line's measures are unitless numbers from 0 to 16", () => {
  for (const value of ["0", "0.55", "5", "16"]) {
    assertEquals(readTokens(withOne("line", value)).line[0]?.value, value);
  }
  for (const value of ["16.01", "1e9", "-2", "5px", "NaN", "Infinity", "", " 1"]) {
    assertThrows(() => readTokens(withOne("line", value)), Error, "line.tokens", value);
  }
  // Its names share one set with every other section's.
  const clash = withValue(["line", "tokens", 0, "name"], "scale-a");
  assertThrows(() => readTokens(clash), Error, "scale-a");
});

Deno.test("tokens tool: scales are unitless numbers from 0 to 2", () => {
  for (const value of ["0.97", "0", "2", "1.06"]) {
    assertEquals(readTokens(withOne("scale", value)).scale[0]?.value, value);
  }
  for (const value of ["1e9", "1000000000", "2.0001", "-0.97", "0.97px", "scale(2)", "", " 1"]) {
    assertThrows(() => readTokens(withOne("scale", value)), Error, "scale.tokens", value);
  }
});

Deno.test("tokens tool: a blur is whole px or a filter multiple from 0 to 10", () => {
  for (const value of ["8px", "0px", "4", "10", "1.4"]) {
    assertEquals(readTokens(withOne("blur", value)).blur[0]?.value, value);
  }
  for (const value of ["11", "4em", "NaN", "-4", "1e1", "8px; color: red", "8.5px"]) {
    assertThrows(() => readTokens(withOne("blur", value)), Error, "blur.tokens", value);
  }
  // The CSS writes a filter multiple as a bare number, so the module lists it.
  const modules = renderModules(readTokens(withOne("blur", "4")));
  assertStringIncludes(
    modules["tokens.ts"],
    `UNITLESS_BLURS: readonly string[] = /* @__PURE__ */ Object.freeze(["blur-a"])`,
  );
});

Deno.test("tokens tool: durations run past 1000 ms for holds and refuse what is not ms", () => {
  for (const value of ["1300ms", "7000ms", "99999ms", "0ms"]) {
    assertEquals(readTokens(withOne("duration", value)).duration[0]?.value, value);
  }
  for (
    const value of ["NaN", "NaNms", "100000ms", "-1ms", "1e3ms", "1.5ms", "1300", "1.3s", "∞ms"]
  ) {
    assertThrows(() => readTokens(withOne("duration", value)), Error, "duration.tokens", value);
  }
});

Deno.test("tokens tool: a shadow may be a composite that starts with inset, and nothing else", () => {
  const ring = "inset 0 0 0 1px rgba(255, 255, 255, 0.9), 0 0 0 1px rgba(10, 10, 10, 0.06)";
  const read = readTokens(withValue(["shadow", "tokens", 0, "value"], { light: ring, dark: ring }));
  assertEquals(read.shadows[0]?.value, { light: ring, dark: ring });
  for (
    const value of [
      `${ring}; color: red`,
      "inset 0 0 0 1px red</style><script>alert(1)</script>",
      "{ink}",
      "",
      `inset ${"0 ".repeat(200)}`,
    ]
  ) {
    const broken = withValue(["shadow", "tokens", 0, "value"], { light: ring, dark: value });
    assertThrows(() => readTokens(broken), Error, "shadow.tokens", value);
  }
});

Deno.test("tokens tool: the new families share the one set of names", async () => {
  const clash = withValue(["scale", "tokens", 0, "name"], "opacity-a");
  assertThrows(() => readTokens(clash), Error, `"opacity-a" is named twice`);
  await expectPrototypeUntouched(() => {
    for (const name of PROTOTYPE_WORDS) {
      assertThrows(() => readTokens(withValue(["opacity", "tokens", 0, "name"], name)), Error);
    }
  });
  assertThrows(() => readTokens({ ...base(), scale: {} }), Error, 'scale: missing field "tokens"');
});

/**
 * The steps More contrast takes in place of the quiet pair, in both themes (#2964, ADR-0522).
 */
const MORE_CONTRAST_TOKENS = [
  "muted-foreground-more",
  "border-more",
  "border-strong-more",
  "ring-more",
];

/**
 * A flowing line's period, a selected line's middle marks and its label's widest (#1831).
 */
const LINE_MARK_TOKENS = [
  "duration-flow",
  "connector-stretch-size",
  "connector-segment-length",
  "connector-label-width",
];

Deno.test("tokens tool: the real set carries the overhaul's tokens (design specification 2.1)", () => {
  const read = readTokens(real());
  const value = (list: readonly { name: string; value: unknown }[], name: string) =>
    list.find((token) => token.name === name)?.value;
  assertEquals(value(read.duration, "duration-slow"), "300ms");
  assertEquals(value(read.duration, "duration-base"), "200ms");
  // The working mark keeps its 1300 ms breath now that duration-slow is 300.
  assertEquals(value(read.duration, "duration-breath"), "1300ms");
  assertEquals(value(read.opacity, "opacity-disabled"), "0.45");
  assertEquals(value(read.scale, "scale-pressed"), "0.97");
  assertEquals(value(read.blur, "material-float-saturate"), "4");
  assertEquals(value(read.radius, "radius-island"), "16px");
  // Tokens later pull requests added on top of the specification's: the selection and highlight
  // family (#1809, #1913), the loading parts (ADR-0434), the comment pin and the block chip.
  const later = new Set([
    "text-selection",
    "selection-offset-inset",
    "selection-offset-outset",
    "rotate-handle-size",
    "rotate-handle-offset",
    "find-ring-width",
    "find-ring-width-current",
    "find-ring-gap",
    "peer-ring-gap",
    "skeleton-bar",
    "skeleton-line",
    "skeleton-gap",
    "block-chip-height",
    "comment-pin-size",
    "flyout-width",
    "tile-compact-width",
    "tile-compact-height",
    "flyout-tiles-width",
    "opacity-secondary",
    "highlighter-opacity",
    "dim-unmatched",
    // The sticky's paper (ADR-0442).
    "sticky-wash",
    "radius-sticky",
    "shadow-sticky",
    "sticky-padding",
    // A board card's padding, which the canvas's middle drawing shares (#1838).
    "card-padding-board",
    // The video link card and the middle drawing of link cards (0.31.0 S1).
    "embed-ground",
    "embed-play",
    "embed-foreground",
    "embed-scrim",
    "card-radius-board",
    "stroke-hairline",
    "link-title-size",
    "link-name-size",
    "link-label-size",
    // The reference whiteboard's dialog (parity/dialogs.md, #1713).
    "scrim-dialog",
    "shadow-dialog",
    "radius-dialog",
    "dialog-padding",
    "dialog-padding-top",
    "dialog-close-inset",
    "dialog-width-lg",
    "scale-dialog",
    "duration-dialog",
    "ease-dialog",
    // The docked navigation panel's measures (ADR-0462, #2302).
    "navigation-panel-width",
    "dock-min-window",
    // The icon rule's one line weight (ADR-0473).
    "scale-icon-line",
    // A sticky held by a drag rises and its shadow falls farther (#1820).
    "scale-pickup",
    "scale-pickup-shadow",
    // The ambient motions that had no token (open question 26, #1746).
    "duration-sweep",
    ...LINE_MARK_TOKENS,
    "duration-float",
    "duration-roll",
    "ease-constant",
    // The inks and grounds that were literal colors (open question 27, #1747).
    "embed-curtain",
    "foreground-on-color",
    // Close held a step deeper than its hover (#1720, ADR-0516).
    "caption-close-pressed",
    ...MORE_CONTRAST_TOKENS,
    // The room the agent chat gives its title row (#3156).
    "chat-header-height",
  ]);
  const before = (tokens: readonly { name: string }[]) =>
    tokens.filter((token) => !later.has(token.name)).length;
  const counts = [
    before(read.colors) - 137,
    // Less the menu geometry's 2 radii (ADR-0429).
    before(read.radius) - 7 - 2,
    before(read.shadows) - 7,
    read.blur.length - 2,
    // Less the chrome geometry's 2 spacings and 4 sizes, which the reference whiteboard parity pass
    // added after, and the menu geometry's spacing and size (ADR-0429).
    before(read.spacing) - 23 - 2 - 1,
    // And the navigation panel's width, the dock's window and the zoom card's width (ADR-0462).
    // And the chat panel's width and tallest height and the menu rows' travel (ADR-0525, ADR-0529).
    // And the screen's least width, and the media panel's side (the website's pictures).
    before(read.size) - 69 - 4 - 1 - 3 - 3 - 1 - 1,
    // And the chat's streaming caret rests at 0.35 of its breath (agent chat step 9).
    before(read.opacity) - 1,
    before(read.scale),
    before(read.duration) - 5 - 2, // And the website's duration-loop and duration-drift.
    before(read.easing) - 2,
    // Less the ones the later passes added, with `z-local-raise` (open question 28, #1748).
    read.z.length - 9,
  ];
  // 14 colors, 5 radii (the specification's three and those added since, ADR-0429 and ADR-0485),
  // 1 shadow, 3 blurs, 2 spacings, 13 sizes, 2 opacities, 4 scales, 12 durations, 5 curves and
  // 2 layers: the specification's 61 and the radii added since.
  assertEquals(counts, [14, 5, 1, 3, 2, 13, 2, 4, 12, 5, 2]);
  assertEquals(counts.reduce((sum, count) => sum + count, 0), 63);
});

Deno.test("tokens tool: every generated module stays under the 1,000 lines a source file may hold", async () => {
  for (const file of TOKEN_MODULES) {
    const lines = (await Deno.readTextFile(new URL(`src/${file}`, root))).split("\n").length - 1;
    assert(lines <= 1000, `${file} holds ${lines} lines; split its group into a module of its own`);
  }
  // Each table is written once, in the module of its group.
  const modules = renderModules(readTokens(real()));
  for (const name of ["SIZE_TOKENS", "DURATION_TOKENS", "Z_TOKENS", "COLOR_TOKENS"]) {
    const holders = TOKEN_MODULES.filter((file) => modules[file].includes(`export const ${name} `));
    assertEquals(holders.length, 1, name);
  }
});

Deno.test("tokens tool: the comment pin and the block chip have role sizes", () => {
  const sizes = readTokens(real()).size;
  assertEquals(sizes.find((token) => token.name === "comment-pin-size")?.value, "28px");
  assertEquals(sizes.find((token) => token.name === "block-chip-height")?.value, "20px");
});
