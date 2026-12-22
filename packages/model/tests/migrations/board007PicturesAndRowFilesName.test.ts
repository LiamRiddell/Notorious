/**
 * @module
 * Tests of board007PicturesAndRowFilesName: the contract every schema step keeps (a migrated board survives a save,
 * a second run writes nothing, two replicas converge, hostile input is migrated or refused, a
 * newer board is refused, a failing step leaves it alone), then what this step changes.
 */
import { assertEquals } from "@std/assert";
import step from "../../src/migrations/steps/board007PicturesAndRowFilesName.ts";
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
 * The board frozen at schema 6 (v006.json), the one this step starts from.
 */
const roots = (await fixtureAt(6)).roots;

Deno.test("board007PicturesAndRowFilesName: migrates a board and the result survives a save", () => {
  assertMigrates(step, roots);
});

Deno.test("board007PicturesAndRowFilesName: a second run writes nothing", () => {
  assertIdempotent(step, roots);
});

Deno.test("board007PicturesAndRowFilesName: two replicas migrating at once converge to one board", () => {
  assertConverges(step, roots);
});

Deno.test("board007PicturesAndRowFilesName: hostile input is migrated or refused, never a crash", () => {
  assertSurvivesHostile(step, roots);
});

Deno.test("board007PicturesAndRowFilesName: a board of the next schema is refused by name", () => {
  assertRefusesNewer(step, roots);
});

Deno.test("board007PicturesAndRowFilesName: a step that fails half way leaves the board as it was", () => {
  assertFailureLeavesBoard(roots, step.from);
});

Deno.test("board007PicturesAndRowFilesName: writes only the number, every block as it was", () => {
  const before = rootsOfDocument(boardOf(roots));
  const migrated = assertMigrates(step, roots);
  assertEquals(migrated["blocks"], before["blocks"]);
  assertEquals(migrated["connectors"], before["connectors"]);
  assertEquals(step.to, 7);
});
