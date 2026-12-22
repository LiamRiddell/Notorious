/**
 * @module
 *
 * Tests of the `type-floor` style rule (#1189): chrome sets no text below the type ramp's 12 px
 * floor and never in Tailwind's `text-xs`. The classes under test are built from parts so this
 * file does not break the rule, or the Tailwind default scale check, itself.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { checkTypeFloor, TYPE_FLOOR_PIXELS, typeFloorIsChecked } from "../style/typeFloor.ts";
import { checkRepository, REPOSITORY_ROOT } from "../style/main.ts";
import { expectPrototypeUntouched } from "#test-kit";

/**
 * A Tailwind arbitrary font size of `length`, with the `length:` hint or without.
 */
function arbitrary(length: string, hint = false): string {
  return "text-[" + (hint ? "length:" : "") + length + "]";
}

/**
 * Tailwind's extra small text size class.
 */
const EXTRA_SMALL = "text-" + "xs";

/**
 * A chrome file the rule reads.
 */
const CHROME = "packages/app/src/layersPanel.tsx";

Deno.test("type floor: the kit's classes and sizes at or above 12 px pass", () => {
  const text = [
    `<span className="text-mono-small text-white">`,
    `<p className="text-caption text-muted-foreground">`,
    `<p className="${arbitrary("12px")} ${arbitrary("13px", true)}">`,
    `<p className="${arbitrary("0.75rem")} ${arbitrary("1rem")} ${arbitrary("120px")}">`,
    `<p className="${arbitrary("length:var(--text-mono-small-size)")}">`,
    `<p className="text-xs-wide my-text-xs ${EXTRA_SMALL}2">`,
  ].join("\n");
  assertEquals(checkTypeFloor(CHROME, text), []);
});

Deno.test("type floor: every size from 9 to 11 px is found, with its line and fix", () => {
  const sizes = ["9px", "10px", "11px", "11.5px", "0.6875rem", ".5rem", "0px"];
  const text = sizes.map((size) => `<span className="truncate ${arbitrary(size)}">`).join("\n");
  const found = checkTypeFloor(CHROME, text);
  assertEquals(found.map((violation) => violation.line), [1, 2, 3, 4, 5, 6, 7]);
  assert(found.every((violation) => violation.rule === "type-floor"));
  assertStringIncludes(found[1]?.message ?? "", `${TYPE_FLOOR_PIXELS} px floor`);
  assertStringIncludes(found[1]?.message ?? "", "text-mono-small");
  assertStringIncludes(found[1]?.message ?? "", "text-caption");
});

Deno.test("type floor: text-xs is found under a variant, important and a line height", () => {
  const text = [
    `<p className="${EXTRA_SMALL} text-destructive">`,
    `<p className="hover:${EXTRA_SMALL}">`,
    `<p className="!${EXTRA_SMALL} ${EXTRA_SMALL}/4">`,
    `<p className="md:${arbitrary("10px", true)}/4 ${arbitrary("10PX")} ${arbitrary("0.5REM")}">`,
  ].join("\n");
  const found = checkTypeFloor(CHROME, text);
  assertEquals(found.map((violation) => violation.line), [1, 2, 3, 3, 4, 4, 4]);
  assertStringIncludes(found[0]?.message ?? "", "12/16 sans");
  assertStringIncludes(found[0]?.message ?? "", "text-caption or text-small");
});

Deno.test("type floor: two on one line are two findings, and CRLF counts lines", () => {
  const text = `a\r\n${arbitrary("10px")} ${EXTRA_SMALL}\r\n`;
  assertEquals(checkTypeFloor(CHROME, text).map((violation) => violation.line), [2, 2]);
});

Deno.test("type floor: hostile text gives an honest answer, never a crash", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(checkTypeFloor(CHROME, arbitrary("__proto__px")), []);
    assertEquals(checkTypeFloor(CHROME, `text-[constructor] ${arbitrary("toString")}`), []);
  });
  // Look-alike letters and digits, script-shaped text and oversized numbers are not the pattern.
  assertEquals(checkTypeFloor(CHROME, "text-xѕ " + arbitrary("1٠px")), []);
  assertEquals(checkTypeFloor(CHROME, arbitrary("9".repeat(100_000) + "px")), []);
  assertEquals(checkTypeFloor(CHROME, `<script>${arbitrary("10px")}</script>`).length, 1);
  assertEquals(checkTypeFloor(CHROME, `${arbitrary("10px")} `.repeat(10_000)).length, 10_000);
  // The longest number the pattern reads is a size far above the floor, so it passes.
  assertEquals(checkTypeFloor(CHROME, arbitrary("99999999.99999999px")), []);
  assertEquals(checkTypeFloor(CHROME, ""), []);
});

Deno.test("type floor: only TypeScript in the app's and the UI package's sources is read", () => {
  assert(typeFloorIsChecked("packages/app/src/layersPanel.tsx"));
  assert(typeFloorIsChecked("packages/app/src/edgeChips.ts"));
  assert(typeFloorIsChecked("packages/ui/src/react/badge.tsx"));
  // A plugin package's code draws chrome over the board too (ADR-0364).
  assert(typeFloorIsChecked("packages/plugin-timers/src/boardTimerCard.tsx"));
  assert(!typeFloorIsChecked("packages/plugin-timers/tests/boardTimerCard.test.tsx"));
  assert(!typeFloorIsChecked("packages/plugins/src/pluginTable.ts"));
  assert(!typeFloorIsChecked("packages/plugin-/src/a.tsx"));
  assert(!typeFloorIsChecked("packages/app/stories/boardChrome.stories.tsx"));
  assert(!typeFloorIsChecked("packages/canvas/src/textLayer.ts"));
  assert(!typeFloorIsChecked("tools/style/typeFloor.ts"));
  assert(!typeFloorIsChecked("packages/app/src/styles.css"));
  assert(!typeFloorIsChecked("../packages/app/src/a.tsx"));
  assert(!typeFloorIsChecked(""));
});

Deno.test("type floor: the chrome sets no text below the floor", async () => {
  const found = (await checkRepository(REPOSITORY_ROOT)).filter((violation) =>
    violation.rule === "type-floor"
  );
  assertEquals(found, []);
});
