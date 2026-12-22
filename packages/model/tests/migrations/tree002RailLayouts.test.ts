/**
 * @module
 * Tests of tree002RailLayouts: the contract every schema step keeps (a migrated vault tree survives a save,
 * a second run writes nothing, two replicas converge, hostile input is migrated or refused, a
 * newer vault tree is refused, a failing step leaves it alone), then what this step changes.
 */
import { assertEquals } from "@std/assert";
import step from "../../src/migrations/steps/tree002RailLayouts.ts";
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
 * The vault tree frozen at schema 1 (v001.json), the one this step starts from.
 */
const roots = (await fixtureAt(1, "tree")).roots;

Deno.test("tree002RailLayouts: migrates a vault tree and the result survives a save", () => {
  assertMigrates(step, roots, "tree");
});

Deno.test("tree002RailLayouts: a second run writes nothing", () => {
  assertIdempotent(step, roots);
});

Deno.test("tree002RailLayouts: two replicas migrating at once converge to one vault tree", () => {
  assertConverges(step, roots, "tree");
});

Deno.test("tree002RailLayouts: hostile input is migrated or refused, never a crash", () => {
  assertSurvivesHostile(step, roots, "tree");
});

Deno.test("tree002RailLayouts: a vault tree of the next schema is refused by name", () => {
  assertRefusesNewer(step, roots, "tree");
});

Deno.test("tree002RailLayouts: a step that fails half way leaves the vault tree as it was", () => {
  assertFailureLeavesBoard(roots, step.from, "tree");
});

Deno.test("tree002RailLayouts: writes nothing, every root map as it was", () => {
  const migrated = assertMigrates(step, roots, "tree");
  assertEquals(migrated["settings"], roots["settings"]);
  assertEquals(migrated["brandColors"], roots["brandColors"]);
  assertEquals(migrated["railLayouts"], undefined);
  assertEquals(step.to, 2);
});
