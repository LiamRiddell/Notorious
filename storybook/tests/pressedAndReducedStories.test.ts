/**
 * @module
 * Tests of the Pressed and Reduced motion story check (design specification 6.3, issue 1749): a
 * kit part with a pressed state has a `Pressed` story, a part a press scales has a reduced motion
 * story too, and each motion kind has a reduced motion story or is on the dated plan of ADR-0506.
 * Each check is tried on a fixture that must fail, with hostile text (prototype names, look-alike
 * letters, oversized input), and then on the repository.
 */
import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { fromFileUrl } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ValidationError } from "@notorious/validation";
import { FormatError } from "@notorious/validation/errors";
import {
  type MotionCoverage,
  motionCoverageFromJson,
  motionCoverageProblems,
  motionKindsIn,
  partStoryGaps,
  statePartsIn,
  storyNamesIn,
} from "../scripts/pressedAndReducedStories.ts";

const ROOT = fromFileUrl(new URL("../../", import.meta.url));

/**
 * A table of two parts: a button a press fills and scales, and a field a press does nothing to.
 */
const PARTS_SOURCE = `export const STATE_PARTS = {
  GhostButton: {
    draw: button("ghost"),
    control: ".nui-button",
    pressed: "accent-pressed",
    scales: true,
  },
  Input: { draw: field(), control: "input" },
};`;

/**
 * Today as the check reads it, ISO `YYYY-MM-DD`.
 */
function today(): string {
  return new Date().toISOString().slice(0, 10);
}

Deno.test("pressed stories: a part that scales needs a Pressed and a reduced motion story", () => {
  const parts = statePartsIn(PARTS_SOURCE);
  assertEquals(parts.map((part) => [part.name, part.pressed, part.scales]), [
    ["GhostButton", true, true],
    ["Input", false, false],
  ]);
  const both = new Set([
    "GhostButtonPressed",
    "GhostButtonPressedReducedMotion",
  ]);
  assertEquals(partStoryGaps(parts, both), []);
  assertEquals(partStoryGaps(parts, new Set(["GhostButtonPressed"])), [
    "GhostButton has no GhostButtonPressedReducedMotion story",
  ]);
  assertEquals(partStoryGaps(parts, new Set()).length, 2);
  // A field with no pressed state needs neither.
  assertEquals(partStoryGaps(parts.slice(1), new Set()), []);
});

Deno.test("pressed stories: story names are the exported capitalized constants", () => {
  const source = [
    `export const GhostButtonPressed = pressed("GhostButton");`,
    `export const lower = 1;`,
    `const Hidden = 2;`,
    `export const Input: Story = {};`,
  ].join("\n");
  assertEquals([...storyNamesIn(source)].sort(), [
    "GhostButtonPressed",
    "Input",
  ]);
  assertEquals(storyNamesIn("").size, 0);
  assertEquals(statePartsIn("").length, 0);
});

Deno.test("pressed stories: the kit's parts have the stories their states need", async () => {
  const parts = statePartsIn(
    await Deno.readTextFile(`${ROOT}packages/ui/stories/kitStateParts.tsx`),
  );
  assert(parts.length >= 15, `only ${parts.length} parts read`);
  const stories = storyNamesIn(
    await Deno.readTextFile(`${ROOT}packages/ui/stories/kitStates.stories.tsx`),
  );
  assertEquals(partStoryGaps(parts, stories), []);
});

Deno.test("motion coverage: a kind neither covered nor pending, twice listed or unknown fails", () => {
  // A good list passes, and each copy broken one way names that way.
  const kinds = ["menu.enter", "menu.exit", "toast.enter"];
  const stories = new Map([[
    "a.stories.tsx",
    new Set(["MenuEnterReducedMotion", "MenuEnter"]),
  ]]);
  const coverage = (fields: Partial<MotionCoverage>): MotionCoverage => ({
    errorFrom: "2099-01-01",
    covered: [{
      kind: "menu.enter",
      story: "a.stories.tsx#MenuEnterReducedMotion",
    }],
    pending: ["menu.exit", "toast.enter"],
    ...fields,
  });
  const problems = (fields: Partial<MotionCoverage>) =>
    motionCoverageProblems(kinds, coverage(fields), stories, "2026-11-28");
  assertEquals(problems({}), []);
  assertEquals(problems({ pending: ["menu.exit"] }), [
    "toast.enter is neither covered nor pending",
  ]);
  assertStringIncludes(
    problems({ pending: ["menu.exit", "menu.exit", "toast.enter"] }).join(),
    "menu.exit is listed twice",
  );
  assertStringIncludes(
    problems({ pending: ["menu.exit", "toast.enter", "dialog.enter"] }).join(),
    "dialog.enter is not a motion kind",
  );
  const wrong = {
    covered: [{ kind: "menu.enter", story: "a.stories.tsx#MenuEnter" }],
  };
  assertStringIncludes(problems(wrong).join(), "not a reduced motion story");
  const nowhere = {
    covered: [{
      kind: "menu.enter",
      story: "b.stories.tsx#MenuEnterReducedMotion",
    }],
  };
  assertStringIncludes(problems(nowhere).join(), "is not a story");
});

Deno.test("motion coverage: a pending kind passes before its date and fails from it", () => {
  const kinds = ["menu.exit"];
  const coverage: MotionCoverage = {
    errorFrom: "2026-12-19",
    covered: [],
    pending: ["menu.exit"],
  };
  assertEquals(
    motionCoverageProblems(kinds, coverage, new Map(), "2026-12-18"),
    [],
  );
  assertEquals(
    motionCoverageProblems(kinds, coverage, new Map(), "2026-12-19").length,
    1,
  );
  assertEquals(
    motionCoverageProblems(kinds, coverage, new Map(), "2027-01-01").length,
    1,
  );
});

Deno.test("motion coverage: hostile text is refused or read as text, never trusted", () => {
  assertThrows(() => motionCoverageFromJson("not json"), FormatError);
  assertThrows(() => motionCoverageFromJson("[]"), ValidationError);
  assertThrows(
    () => motionCoverageFromJson(`{"errorFrom": 5, "covered": [], "pending": []}`),
    ValidationError,
  );
  for (const word of PROTOTYPE_WORDS) {
    const coverage: MotionCoverage = {
      errorFrom: "2099-01-01",
      covered: [],
      pending: [word],
    };
    const found = motionCoverageProblems(
      ["menu.enter"],
      coverage,
      new Map(),
      "2026-11-28",
    );
    assertStringIncludes(found.join(), "is not a motion kind");
  }
  // A look-alike kind is not the kind: it is unknown, and the real kind is left uncovered.
  const lookAlike: MotionCoverage = {
    errorFrom: "2099-01-01",
    covered: [],
    pending: ["mеnu.enter"],
  };
  assertEquals(
    motionCoverageProblems(["menu.enter"], lookAlike, new Map(), "2026-11-28")
      .length,
    2,
  );
  // Oversized input is read within its limits.
  const many = `MOTION_KINDS = Object.freeze([${`"a.b",`.repeat(10_000)}] as const`;
  assertEquals(motionKindsIn(many).length, 10_000);
  assertEquals(motionKindsIn(""), []);
});

Deno.test("motion coverage: every motion kind of the kit is covered or on the plan", async () => {
  const kinds = motionKindsIn(
    await Deno.readTextFile(`${ROOT}packages/ui/src/motionKinds.ts`),
  );
  assert(kinds.length >= 20, `only ${kinds.length} kinds read`);
  const coverage = motionCoverageFromJson(
    await Deno.readTextFile(`${ROOT}storybook/motionCoverage.json`),
  );
  const stories = new Map<string, Set<string>>();
  for (const entry of coverage.covered) {
    const file = entry.story.split("#")[0] ?? "";
    if (!stories.has(file)) {
      stories.set(
        file,
        storyNamesIn(await Deno.readTextFile(`${ROOT}${file}`)),
      );
    }
  }
  assertEquals(motionCoverageProblems(kinds, coverage, stories, today()), []);
});
