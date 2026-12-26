/**
 * What a failing window run leaves behind (#4159): the folder is always inside the evidence
 * folder, whatever a feature file names itself.
 */
import { assert, assertEquals } from "@std/assert";
import { join, relative } from "@std/path";
import type { ScenarioRun, Theme } from "../select.ts";
import { evidenceOf } from "../window.ts";

/**
 * A window run of a scenario called `name` in a feature called `feature`.
 */
function runOf(feature: string, name: string, theme: Theme = "light", line = 1): ScenarioRun {
  const scenario = {
    feature,
    rule: null,
    name,
    path: "f.feature",
    line,
    tags: ["@window"],
    steps: [],
  };
  return { scenario, name: `${feature}: ${name}`, kind: "window", theme, opensHeld: false };
}

Deno.test("window: evidence is kept by feature, scenario and theme", () => {
  const root = join("a", "repository");
  const kept = join(root, ".scenario-out", "a-sticky-takes-typing", "sam-types-1");
  assertEquals(evidenceOf(root, runOf("A sticky takes typing", "Sam types")), kept);
  assertEquals(
    evidenceOf(root, runOf("A sticky takes typing", "Sam types", "dark")),
    `${kept}-dark`,
  );
});

Deno.test("window: two rows of an Outline with one name keep their evidence apart", () => {
  const long = "n".repeat(300);
  for (const name of ["Each state is drawn", long]) {
    const [one, other] = [12, 13].map((line) =>
      evidenceOf("root", runOf("F", name, "light", line))
    );
    assert(one !== other, one);
  }
});

Deno.test("window: no name in a feature file leads out of the evidence folder", () => {
  const root = join("a", "repository");
  for (const name of ["..", "../../etc", "C:\\x", "/", "", "\0", "日本", "n".repeat(300)]) {
    const parts = relative(join(root, ".scenario-out"), evidenceOf(root, runOf(name, name)))
      .split(/[\\/]/);
    assertEquals(parts.length, 2, name);
    assert(parts.every((part) => /^[a-z0-9-]{1,90}$/.test(part)), name);
  }
});
