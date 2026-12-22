/**
 * @module
 * Tests of tree004RemovedRecipes: the contract every schema step keeps (a migrated vault tree survives a save,
 * a second run writes nothing, two replicas converge, hostile input is migrated or refused, a
 * newer vault tree is refused, a failing step leaves it alone), then what this step changes.
 */
import { assertEquals } from "@std/assert";
import step from "../../src/migrations/steps/tree004RemovedRecipes.ts";
import {
  assertConverges,
  assertFailureLeavesBoard,
  assertIdempotent,
  assertMigrates,
  assertRefusesNewer,
  assertSurvivesHostile,
  fixtureAt,
} from "../migrationKit.ts";

/**
 * The vault tree frozen at schema 3 (v003.json), the one this step starts from.
 */
const roots = (await fixtureAt(3, "tree")).roots;

Deno.test("tree004RemovedRecipes: migrates a vault tree and the result survives a save", () => {
  assertMigrates(step, roots, "tree");
});

Deno.test("tree004RemovedRecipes: a second run writes nothing", () => {
  assertIdempotent(step, roots);
});

Deno.test("tree004RemovedRecipes: two replicas migrating at once converge to one vault tree", () => {
  assertConverges(step, roots, "tree");
});

Deno.test("tree004RemovedRecipes: hostile input is migrated or refused, never a crash", () => {
  assertSurvivesHostile(step, roots, "tree");
});

Deno.test("tree004RemovedRecipes: a vault tree of the next schema is refused by name", () => {
  assertRefusesNewer(step, roots, "tree");
});

Deno.test("tree004RemovedRecipes: a step that fails half way leaves the vault tree as it was", () => {
  assertFailureLeavesBoard(roots, step.from, "tree");
});

Deno.test("tree004RemovedRecipes: writes nothing, every root map as it was, and invents no removal", () => {
  const migrated = assertMigrates(step, roots, "tree");
  assertEquals(Object.keys(migrated["recipes"] ?? {}), Object.keys(roots["recipes"] ?? {}));
  assertEquals(migrated["removedRecipes"], undefined);
  assertEquals(step.to, 4);
});
