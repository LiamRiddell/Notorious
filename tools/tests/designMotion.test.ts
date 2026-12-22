/**
 * @module
 *
 * Tests of the motion rules of the design specification section 6.1 (issue 1746):
 * `token-durations`, `token-curves` and `motion-policy`, and the dated plan that makes the
 * findings of a rule that is not yet swept warnings until its error date (ADR-0506). Each rule is
 * given the forms it refuses and the token forms it accepts, the boundaries (`0`, 49 and 50 ms,
 * `1px`, `100%`), and hostile text: a comment, a URL, look-alike letters, prototype names and an
 * oversized line. The literals are built from parts so this file does not hold what it tests.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched } from "#test-kit";
import { checkDesignMotion, nearestDuration } from "../style/designMotion.ts";
import { DESIGN_RULE_ERROR_FROM, planned, todayIso } from "../style/designPlan.ts";
import { designCodeLines, designSourceIsChecked, foldLookAlikes } from "../style/designSource.ts";
import { checkRepository, REPOSITORY_ROOT } from "../style/main.ts";
import type { Violation } from "../style/rules.ts";

const APP = "packages/app/src/panel.tsx";
const PLAIN = "packages/app/src/panel.ts";

/**
 * A number with `unit`, built so no literal duration sits in this file.
 */
function timed(number: string, unit: string): string {
  return number + unit;
}

/**
 * The rules of the findings in `text`, in order.
 */
function rulesIn(path: string, text: string): string[] {
  return checkDesignMotion(path, text).map((violation) => violation.rule);
}

Deno.test("token-durations: a literal in a style string, Tailwind scale or option is refused", () => {
  const text = [
    `style={{ transition: "opacity ${timed("300", "ms")}" }}`,
    `const delay = "${timed("0.2", "s")}";`,
    `const half = "${timed(".5", "s")}";`,
    `<div className="${"duration"}-300 ${"delay"}-150">`,
  ].join("\n");
  const found = checkDesignMotion(APP, text);
  assertEquals(found.map((violation) => violation.line), [1, 2, 3, 4, 4]);
  assert(found.every((violation) => violation.rule === "token-durations"));
  assertStringIncludes(found[0]?.message ?? "", "duration-slow");
  assertStringIncludes(found[1]?.message ?? "", "duration-base");
});

Deno.test("token-durations: a numeric constant, option or timer is refused in motion code only", () => {
  const motion = [
    `const el = node.animate(frames, { duration: 250, easing: EASING["ease-exit"] });`,
    `export const FADE_DURATION_MS = 300;`,
    `export const SWEEP_DELAY_MS = 150;`,
    `setTimeout(done, 250);`,
    `}, 250);`,
  ].join("\n");
  assertEquals(rulesIn(PLAIN, motion), Array(5).fill("token-durations"));
  // The same lines in a file that does not animate are timeouts and waits, not design values.
  const waits = motion.replace(".animate(", ".measure(");
  assertEquals(rulesIn(PLAIN, waits), []);
});

Deno.test("token-durations: the token forms, zero and what is not a design value pass", () => {
  const text = [
    `const a = "var(--duration-base)";`,
    `const b = DURATION["duration-fast"];`,
    `const c = "opacity ${timed("0", "ms")} ${timed("0", "s")}";`,
    `<div className="duration-[var(--duration-base)] ${"duration"}-0">`,
    `node.animate(frames, { duration: DURATION["duration-slow"] });`,
    `export const QUIET_MS = 3000;`,
    `export const FRAME_SLICE_MS = 4;`,
    `setTimeout(tick, 16);`,
  ].join("\n");
  assertEquals(checkDesignMotion(APP, text), []);
});

Deno.test("token-durations: 49 ms is a tick and 50 ms is the shortest design value", () => {
  const code = (milliseconds: number) => `node.animate(frames, { duration: ${milliseconds} });`;
  assertEquals(rulesIn(PLAIN, code(49)), []);
  assertEquals(rulesIn(PLAIN, code(50)), ["token-durations"]);
  assertEquals(rulesIn(PLAIN, code(0)), []);
});

Deno.test("token-durations: the nearest token by the ladder's ranges", async () => {
  assertEquals(nearestDuration(100), "duration-fast");
  assertEquals(nearestDuration(140), "duration-fast");
  assertEquals(nearestDuration(150), "duration-swap");
  assertEquals(nearestDuration(180), "duration-swap");
  assertEquals(nearestDuration(240), "duration-base");
  assertEquals(nearestDuration(260), "duration-entrance");
  assertEquals(nearestDuration(340), "duration-slow");
  assertStringIncludes(nearestDuration(4000), "a new token in the kit");
  assertStringIncludes(nearestDuration(Number.NaN), "a new token in the kit");
  // The suggestions name tokens the kit has.
  const tokens = await Deno.readTextFile(
    new URL("../../packages/ui/src/motionTokens.ts", import.meta.url),
  );
  for (const name of ["fast", "swap", "base", "entrance", "slow"]) {
    assertStringIncludes(tokens, `"duration-${name}":`);
  }
});

Deno.test("token-curves: inline curves and Tailwind easing are refused, token forms pass", () => {
  const refused = [
    `style={{ transition: "opacity var(--duration-base) ${"cubic-bezier"}(0.2, 0, 0, 1)" }}`,
    `const frames = "${"steps"}(4)";`,
    `style={{ transition: "opacity var(--duration-base) ${"ease-out"}" }}`,
    `<div className="${"ease-in-out"} ${"ease"}-[cubic]">`,
  ].join("\n");
  const found = checkDesignMotion(APP, refused);
  assert(found.length >= 5);
  assert(found.every((violation) => violation.rule === "token-curves"));
  assertStringIncludes(found[0]?.message ?? "", "ease-out-strong");
  const accepted = [
    `const a = "opacity var(--duration-base) var(--ease-standard)";`,
    `<div className="ease-[var(--ease-out-strong)] ease-out-strong">`,
    `const b = EASING["ease-exit"];`,
    `const c = "linear-gradient(to right, transparent, red)";`,
    `const ease = 3; const linear = 2;`,
  ].join("\n");
  assertEquals(checkDesignMotion(APP, accepted), []);
});

Deno.test("motion-policy: the media query is refused anywhere, the policy passes", () => {
  const query = `matchMedia("(${"prefers"}-reduced-motion: reduce)")`;
  assertEquals(rulesIn(APP, `const q = ${query};`), ["motion-policy"]);
  assertEquals(rulesIn(APP, "if (motionPolicy.reduced()) return;"), []);
  assertEquals(rulesIn(APP, 'node.setAttribute("data-reduced-motion", "true");'), []);
});

Deno.test("design rules: comments, URLs and look-alike letters are read honestly", () => {
  // A comment is not code, in a .ts file and in a .tsx file.
  const comment = `// the card fades over ${timed("300", "ms")} on ${"cubic-bezier"}(0, 0, 1, 1)`;
  assertEquals(checkDesignMotion(PLAIN, comment), []);
  assertEquals(checkDesignMotion(APP, `/**\n * ${comment}\n */\nconst x = 1;`), []);
  assertEquals(checkDesignMotion(APP, `/* ${timed("300", "ms")} */ const x = 1;`), []);
  // A URL's double slash is not a comment, and a version is not a duration.
  assertEquals(checkDesignMotion(APP, `const u = "https://notorious.example/v1.2.3s";`), []);
  // Fullwidth and Cyrillic look-alikes are refused like the Latin spelling.
  const cyrillic = "сubic-bezier(0, 0, 1, 1)";
  assertEquals(rulesIn(APP, `const a = "transition ${cyrillic}";`), ["token-curves"]);
  const fullwidth = "ｃubic-bezier(0, 0, 1, 1)";
  assertEquals(rulesIn(APP, `const a = "${fullwidth}";`), ["token-curves"]);
  assertEquals(foldLookAlikes("се"), "ce");
});

Deno.test("design rules: hostile text gives an honest answer, never a crash", async () => {
  await expectPrototypeUntouched(() => {
    for (const name of ["__proto__", "constructor", "toString"]) {
      assertEquals(checkDesignMotion(APP, `const ${name} = "${name}";`), []);
    }
  });
  // An oversized line is read within the pattern limits.
  const long = "a".repeat(200_000);
  assertEquals(checkDesignMotion(APP, long), []);
  assertEquals(checkDesignMotion(APP, `${long} ${timed("300", "ms")}`).length, 1);
  assertEquals(checkDesignMotion(APP, "").length, 0);
  assertEquals(designCodeLines(APP, ""), [""]);
  assertEquals(checkDesignMotion(APP, `${timed("300", "ms")} `.repeat(5000)).length, 5000);
});

Deno.test("design rules: only shipped code of the app, a plugin or the canvas is read", () => {
  assert(designSourceIsChecked("packages/app/src/panel.tsx"));
  assert(designSourceIsChecked("packages/canvas/src/scene/boardScene.ts"));
  assert(designSourceIsChecked("packages/plugin-presence/src/viewFollower.ts"));
  assert(!designSourceIsChecked("packages/ui/src/motion.ts"));
  assert(!designSourceIsChecked("packages/app/tests/panel.test.ts"));
  assert(!designSourceIsChecked("packages/app/src/panel.test.tsx"));
  assert(!designSourceIsChecked("packages/app/stories/panel.stories.tsx"));
  assert(!designSourceIsChecked("packages/plugin-presence/src/stories/a.tsx"));
  assert(!designSourceIsChecked("packages/app/src/panel.css"));
  assert(!designSourceIsChecked("tools/style/main.ts"));
  assert(!designSourceIsChecked(""));
});

Deno.test("design plan: a finding is a warning before its error date and an error from it", () => {
  const found: Violation[] = [
    { path: "a.ts", line: 1, rule: "token-durations", message: "a" },
    { path: "a.ts", line: 2, rule: "motion-policy", message: "b" },
  ];
  const plan = { "token-durations": "2026-12-12" } as const;
  const severities = (today: string) =>
    planned(found, today, plan).map((violation) => violation.severity);
  assertEquals(severities("2026-12-11"), ["warning", undefined]);
  assertEquals(severities("2026-12-12"), [undefined, undefined]);
  assertEquals(severities("2027-01-01"), [undefined, undefined]);
  // The input is left as it was, and a rule with no plan is an error from the day it lands.
  assertEquals(found[0]?.severity, undefined);
  assertEquals(todayIso(new Date("2026-12-12T23:59:59Z")), "2026-12-12");
  for (const date of Object.values(DESIGN_RULE_ERROR_FROM)) {
    assert(/^\d{4}-\d{2}-\d{2}$/.test(date), date);
  }
});

Deno.test("design plan: the repository has no finding of the motion rules, warning or error", async () => {
  const found = (await checkRepository(REPOSITORY_ROOT)).filter((violation) =>
    violation.rule === "token-durations" || violation.rule === "token-curves" ||
    violation.rule === "motion-policy"
  );
  assertEquals(found, []);
});
