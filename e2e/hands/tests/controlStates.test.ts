/**
 * @module
 * Holds each scenario about control states to what proves it outside the scenario runner (#4181,
 * ADR-0692): a check of `deno task board:check`, a story, or a test. The board checks run in no
 * workflow, so a scenario that lost its check would go quiet without this.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { CHECK_NAMES } from "../../../tools/boardChecks/options.ts";

/**
 * The repository's root.
 */
const ROOT = new URL("../../../", import.meta.url);

/**
 * What proves each scenario: the file whose words carry the scenario's name, and the board check
 * that runs it when there is one.
 */
const HOLDERS: Readonly<Record<string, { readonly file: string; readonly check?: string }>> = {
  "Every control answers hover and press": {
    file: "tools/boardChecks/checks.ts",
    check: "control-states",
  },
  "Every control shows the one focus ring": { file: "packages/ui/stories/kitStates.stories.tsx" },
  "A dialog footer is set in one style": {
    file: "tools/boardChecks/checks.ts",
    check: "dialog-footer",
  },
  "A new part without a pressed rule": { file: "tools/tests/controlStates.test.ts" },
};

/**
 * The names of the scenarios in the two feature files.
 */
async function scenarioNames(): Promise<string[]> {
  const names: string[] = [];
  for (const file of ["control-states.feature", "control-states-check.feature"]) {
    const text = await Deno.readTextFile(new URL(`e2e/scenarios/ui-framework/${file}`, ROOT));
    names.push(
      ...[...text.matchAll(/^\s*Scenario(?: Outline)?: (.+)$/gm)].map(([, name]) => `${name}`),
    );
  }
  return names;
}

Deno.test("the control state scenarios are the ones promised, each with a holder", async () => {
  assertEquals((await scenarioNames()).sort(), Object.keys(HOLDERS).sort());
});

Deno.test("each holder is still there and carries its scenario's name", async () => {
  const checks: readonly string[] = CHECK_NAMES;
  for (const [scenario, { file, check }] of Object.entries(HOLDERS)) {
    assertStringIncludes(await Deno.readTextFile(new URL(file, ROOT)), scenario);
    if (check !== undefined) assertEquals(checks.includes(check), true, `${check} is gone`);
  }
});
