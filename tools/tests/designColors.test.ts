/**
 * @module
 *
 * Tests of the color rules of the design specification section 6.1 (issue 1747): `token-colors`
 * refuses a hex color, a color function over literal channels, `color-mix()` over a literal,
 * Tailwind palette classes with and without an alpha suffix, and in the canvas a six-digit `0x`
 * literal given to a color; `token-opacity` refuses a literal opacity and a canvas alpha other
 * than 0 and 1. Each is given the token forms it accepts, the boundaries (`0`, `1`, `100`), and
 * hostile text: a hex in a comment, a URL fragment, an issue number, a bit mask, a private member
 * named like a hex, look-alike letters and an oversized line. The literals are built from parts
 * so this file does not hold what it tests.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched } from "#test-kit";
import { checkDesignColors } from "../style/designColors.ts";
import { checkRepository, REPOSITORY_ROOT } from "../style/main.ts";

const APP = "packages/app/src/panel.tsx";
const CANVAS = "packages/canvas/src/sprite.ts";

/**
 * A hex color, built so no literal color sits in this file.
 */
function hex(digits: string): string {
  return "#" + digits;
}

/**
 * The rules of the findings in `text`, in order.
 */
function rulesIn(path: string, text: string): string[] {
  return checkDesignColors(path, text).map((violation) => violation.rule);
}

Deno.test("token-colors: hex colors of three to eight digits are refused", () => {
  for (const digits of ["fff", "ffff", "1b1b18", "1b1b18cc", "0c8ce9"]) {
    assertEquals(rulesIn(APP, `const a = "${hex(digits)}";`), ["token-colors"], digits);
  }
  assertEquals(rulesIn(APP, `style={{ color: ${"`"}${hex("abc")}${"`"} }}`), ["token-colors"]);
  assertEquals(rulesIn(APP, `const a = "1px solid ${hex("00f")}";`), ["token-colors"]);
  // Two to five digits that are not a color length, and nine, are not colors.
  assertEquals(rulesIn(APP, `const a = "${hex("ff")} ${hex("fffff")} ${hex("fffffffff")}";`), []);
});

Deno.test("token-colors: functions with literal channels and color-mix over a literal are refused", () => {
  const refused = [
    `const a = "${"rgb"}(10, 20, 30)";`,
    `const a = "${"rgba"}(0 0 0 / .5)";`,
    `const a = "${"hsl"}(210 50% 50%)";`,
    `const a = "${"oklch"}(0.7 0.1 200)";`,
    `const a = "color-mix(in srgb, ${"black"} 20%, transparent)";`,
    `const a = "color-mix(in oklab, var(--card), ${"white"})";`,
  ];
  for (const text of refused) assertEquals(rulesIn(APP, text), ["token-colors"], text);
  const accepted = [
    `const a = "rgb(var(--brand-rgb))";`,
    `const a = "color-mix(in srgb, var(--card) 80%, var(--background))";`,
    `const a = "var(--card)";`,
    `const a = "transparent currentColor";`,
    `const a = color("brand", theme);`,
  ];
  for (const text of accepted) assertEquals(rulesIn(APP, text), [], text);
});

Deno.test("token-colors: Tailwind palette classes and alpha suffixes are refused", () => {
  const refused = ["bg-black", "text-white", "bg-red-500", "border-gray-200", "bg-black/30"];
  for (const name of refused) {
    assertEquals(rulesIn(APP, `<div className="flex ${name}">`), ["token-colors"], name);
  }
  assertEquals(rulesIn(APP, `<div className="hover:bg-black dark:text-white">`).length, 2);
  const accepted = [
    "bg-card",
    "text-foreground",
    "bg-[var(--card)]",
    "bg-transparent",
    "text-white-space",
    "border-black-and-white",
    "bg-blackout",
  ];
  for (const name of accepted) assertEquals(rulesIn(APP, `<div className="${name}">`), [], name);
});

Deno.test("token-colors: a six-digit 0x literal is a color in the canvas where a call takes a color", () => {
  assertEquals(rulesIn(CANVAS, "graphics.fill({ color: 0xffffff });"), ["token-colors"]);
  assertEquals(rulesIn(CANVAS, "sprite.tint = 0x0b84dd;"), ["token-colors"]);
  assertEquals(rulesIn(CANVAS, "graphics.stroke({ width: 1, color: 0x000000 });"), [
    "token-colors",
  ]);
  // A bit mask is not a color, and the app has no draw calls.
  assertEquals(rulesIn(CANVAS, "const mask = flags & 0xffffff;"), []);
  assertEquals(rulesIn(APP, "graphics.fill({ color: 0xffffff });"), []);
  assertEquals(rulesIn(CANVAS, "const id = hash & 0xfffffff;"), []);
  // A fallback in front of the literal is still the color; a mask, a clamp and a mix are not.
  assertEquals(rulesIn(CANVAS, "graphics.fill({ color: look.board ?? 0xffffff, alpha });"), [
    "token-colors",
  ]);
  assertEquals(rulesIn(CANVAS, "const value = Math.min(0xffffff, Math.round(color));"), []);
  assertEquals(rulesIn(CANVAS, "return (color & 0xffffff).toString(16);"), []);
});

Deno.test("token-opacity: a literal opacity is refused, 0, 1 and the tokens pass", () => {
  assertEquals(rulesIn(APP, `style={{ opacity: 0.5 }}`), ["token-opacity"]);
  assertEquals(rulesIn(APP, `style={{ opacity: ".4" }}`), ["token-opacity"]);
  assertEquals(rulesIn(APP, `<div className="opacity-50 hover:opacity-75">`).length, 2);
  const accepted = [
    `style={{ opacity: 0 }}`,
    `style={{ opacity: 1 }}`,
    `<div className="opacity-0 opacity-100">`,
    `<div className="opacity-[var(--opacity-disabled)]">`,
    `style={{ opacity: "var(--opacity-dimmed)" }}`,
    `style={{ opacity: OPACITY["opacity-disabled"] }}`,
  ];
  for (const text of accepted) assertEquals(rulesIn(APP, text), [], text);
  const found = checkDesignColors(APP, `<div className="opacity-50">`);
  assertStringIncludes(found[0]?.message ?? "", "opacity-disabled");
});

Deno.test("token-opacity: a canvas alpha other than 0 and 1 is refused, in the canvas only", () => {
  assertEquals(rulesIn(CANVAS, "graphics.fill({ color, alpha: 0.4 });"), ["token-opacity"]);
  assertEquals(rulesIn(CANVAS, "sprite.alpha = .25;"), ["token-opacity"]);
  assertEquals(rulesIn(CANVAS, "sprite.alpha = 0; sprite.alpha = 1;"), []);
  assertEquals(rulesIn(CANVAS, "sprite.alpha = OPACITY.dimmed;"), []);
  assertEquals(rulesIn(APP, "const alpha = 0.4;"), []);
});

Deno.test("design colors: comments, URLs, issue numbers, private names and look-alikes", async () => {
  // A color in a comment is not code, in .ts and in .tsx.
  const comment = `// the fill is ${hex("1b1b18")} and ${"rgba"}(0, 0, 0, .5)`;
  assertEquals(checkDesignColors(CANVAS, comment), []);
  assertEquals(checkDesignColors(APP, `/**\n * ${comment}\n */\nconst x = 1;`), []);
  // A URL fragment, an issue or pull request number in a message and a private member are not colors.
  assertEquals(
    checkDesignColors(APP, `const u = "https://notorious.example/page${hex("add")}";`),
    [],
  );
  assertEquals(checkDesignColors(APP, `const m = "Fixes the glide (${hex("1010")})";`), []);
  assertEquals(checkDesignColors(APP, `const m = "See ${hex("123")} for the reason";`), []);
  assertEquals(
    checkDesignColors(CANVAS, `class A {\n  ${hex("add")}(label: Label): void {}\n}`),
    [],
  );
  assertEquals(checkDesignColors(CANVAS, `this.${hex("add")}(label);`), []);
  // A color alone in its string is a color even with digits only.
  assertEquals(rulesIn(APP, `const c = "${hex("123")}";`), ["token-colors"]);
  // Fullwidth and Cyrillic look-alikes of the function name are refused like the Latin spelling.
  assertEquals(rulesIn(APP, `const a = "ｒｇｂ(1, 2, 3)";`), ["token-colors"]);
  await expectPrototypeUntouched(() => {
    for (const name of ["__proto__", "constructor", "toString"]) {
      assertEquals(checkDesignColors(APP, `const ${name} = "${name}";`), []);
    }
  });
  const long = "a".repeat(200_000);
  assertEquals(checkDesignColors(APP, long), []);
  assertEquals(checkDesignColors(APP, `${long} "${hex("fff")}"`).length, 1);
  assertEquals(checkDesignColors(APP, `"${hex("fff")}" `.repeat(5000)).length, 5000);
  assertEquals(checkDesignColors(APP, "").length, 0);
});

Deno.test("design colors: the repository has no finding of the color rules past the declared literals", async () => {
  const found = (await checkRepository(REPOSITORY_ROOT)).filter((violation) =>
    violation.rule === "token-colors" || violation.rule === "token-opacity"
  );
  assertEquals(found, []);
});
