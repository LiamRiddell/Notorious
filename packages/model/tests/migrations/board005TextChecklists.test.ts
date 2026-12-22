/**
 * @module
 * Tests of board005TextChecklists: the contract every schema step keeps (a migrated board survives a save,
 * a second run writes nothing, two replicas converge, hostile input is migrated or refused, a
 * newer board is refused, a failing step leaves it alone), then what this step changes.
 */
import { assertEquals } from "@std/assert";
import step from "../../src/migrations/steps/board005TextChecklists.ts";
import {
  assertConverges,
  assertFailureLeavesBoard,
  assertIdempotent,
  assertMigrates,
  assertRefusesNewer,
  assertSurvivesHostile,
  boardOf,
  fixtureAt,
} from "../migrationKit.ts";
import { rootsOfDocument } from "../../src/migrations/goldenDocument.ts";

/**
 * The board frozen at schema 4 (v004.json), the one this step starts from.
 */
const roots = (await fixtureAt(4)).roots;

Deno.test("board005TextChecklists: migrates a board and the result survives a save", () => {
  assertMigrates(step, roots);
});

Deno.test("board005TextChecklists: a second run writes nothing", () => {
  assertIdempotent(step, roots);
});

Deno.test("board005TextChecklists: two replicas migrating at once converge to one board", () => {
  assertConverges(step, roots);
});

Deno.test("board005TextChecklists: hostile input is migrated or refused, never a crash", () => {
  assertSurvivesHostile(step, roots);
});

Deno.test("board005TextChecklists: a board of the next schema is refused by name", () => {
  assertRefusesNewer(step, roots);
});

Deno.test("board005TextChecklists: a step that fails half way leaves the board as it was", () => {
  assertFailureLeavesBoard(roots, step.from);
});

Deno.test("board005TextChecklists: writes only the number, every block as it was", () => {
  const before = rootsOfDocument(boardOf(roots));
  const migrated = assertMigrates(step, roots);
  assertEquals(migrated["blocks"], before["blocks"]);
  assertEquals(migrated["connectors"], before["connectors"]);
  assertEquals(step.to, 5);
});
