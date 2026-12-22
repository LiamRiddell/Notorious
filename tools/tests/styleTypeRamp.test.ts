/**
 * @module
 *
 * Tests of the `type-ramp` style rule: a Tailwind arbitrary font size may only read a type
 * style's `-size` token, because the bare token is a `font` shorthand and is invalid as a size.
 * The classes under test are built from parts so this file does not break the rule itself.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { checkTypeRamp, typeRampIsChecked } from "../style/typeRamp.ts";
import { checkRepository, REPOSITORY_ROOT } from "../style/main.ts";
import { expectPrototypeUntouched } from "#test-kit";

/**
 * A Tailwind arbitrary size over the type token `name`, with the `length:` hint or without.
 */
function arbitrary(name: string, hint = true): string {
  return "text-[" + (hint ? "length:" : "") + "var(--text-" + name + ")]";
}

Deno.test("type ramp: the kit's classes and the -size tokens pass", () => {
  const text = [
    `<span className="text-caption text-[var(--muted-foreground)]">`,
    `<h5 className="text-group-label">`,
    `<p className="${arbitrary("caption-size")} leading-5">`,
    `<p className="${arbitrary("body-medium-size", false)}">`,
    `const font = "var(--text-caption)";`,
  ].join("\n");
  assertEquals(checkTypeRamp("packages/app/src/navigationPanel.tsx", text), []);
});

Deno.test("type ramp: every shorthand token as a size is found, with its line and fix", () => {
  const names = ["caption", "body", "body-medium", "label", "small", "group-label"];
  const text = names.map((name) => `<span className="truncate ${arbitrary(name)}">`).join("\n");
  const found = checkTypeRamp("packages/app/src/shortcutsSheet.tsx", text);
  assertEquals(found.map((violation) => violation.line), [1, 2, 3, 4, 5, 6]);
  assert(found.every((violation) => violation.rule === "type-ramp"));
  assertStringIncludes(found[2]?.message ?? "", "text-body-medium");
  assertStringIncludes(found[2]?.message ?? "", "--text-body-medium-size");
});

Deno.test("type ramp: line, weight and tracking tokens are not sizes either", () => {
  const text = ["body-line", "label-weight", "title-tracking"].map((name) => arbitrary(name))
    .join(" ");
  const found = checkTypeRamp("packages/app/src/findBar.tsx", text);
  assertEquals(found.length, 3);
  assertStringIncludes(found[0]?.message ?? "", "class text-body ");
  assertStringIncludes(found[1]?.message ?? "", "--text-label-size");
});

Deno.test("type ramp: two on one line are two findings, and CRLF counts lines", () => {
  const text = `a\r\n${arbitrary("caption")} ${arbitrary("small", false)}\r\n`;
  const found = checkTypeRamp("packages/plugin-comments/src/commentLayer.tsx", text);
  assertEquals(found.map((violation) => violation.line), [2, 2]);
});

Deno.test("type ramp: hostile text gives an honest answer, never a crash", async () => {
  await expectPrototypeUntouched(() => {
    // Not token names the kit spells: no finding, so no message built from them.
    assertEquals(checkTypeRamp("a.tsx", arbitrary("__proto__")), []);
    assertEquals(checkTypeRamp("a.tsx", arbitrary("toString")), []);
    // Spelled like a token, it is a finding like any other, read as plain text.
    const [found] = checkTypeRamp("a.tsx", arbitrary("constructor"));
    assertEquals(found?.message.startsWith("--text-constructor is not a font size"), true);
  });
  // Look-alike letters, script-shaped text and an oversized token name are not the pattern.
  assertEquals(checkTypeRamp("a.tsx", arbitrary("cаption")), []);
  assertEquals(checkTypeRamp("a.tsx", `<script>${arbitrary("CAPTION")}</script>`), []);
  assertEquals(checkTypeRamp("a.tsx", arbitrary("a".repeat(100_000))), []);
  assertEquals(checkTypeRamp("a.tsx", arbitrary("caption").repeat(10_000)).length, 10_000);
  assertEquals(checkTypeRamp("a.tsx", ""), []);
});

Deno.test("type ramp: only TypeScript files are read", () => {
  assert(typeRampIsChecked("packages/app/src/navigationPanel.tsx"));
  assert(typeRampIsChecked("tools/style/main.ts"));
  assert(!typeRampIsChecked("docs/style-guide.md"));
  assert(!typeRampIsChecked("packages/ui/src/kit/bundle.css"));
  assert(!typeRampIsChecked(""));
});

Deno.test("type ramp: the repository has no shorthand token used as a size", async () => {
  const found = (await checkRepository(REPOSITORY_ROOT)).filter((violation) =>
    violation.rule === "type-ramp"
  );
  assertEquals(found, []);
});

Deno.test("type ramp: a font shorthand with no family is found, one with a family passes", () => {
  const bare = "font: " + '"var(--text-caption)"';
  const text = [
    `style={{ ${bare}, color: "x" }}`,
    "font" + ": var(--text-body);",
    "font" + ":var(--text-label)",
    'font: "var(--text-body) var(--font-sans)",',
    "font: var(--text-caption) var(--font-mono);",
    "font-size: var(--text-caption-size);",
    'font: "var(--text-caption-size)",',
  ].join("\n");
  const found = checkTypeRamp("packages/app/src/altTextField.tsx", text);
  assertEquals(found.map((violation) => violation.line), [1, 2, 3]);
  assertStringIncludes(found[0]?.message ?? "", "var(--font-sans)");
});
