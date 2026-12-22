/**
 * @module
 * Test support for schema steps (#1149, ADR-0303). The test `deno task migration:new` writes for a
 * step is a handful of calls to these checks, so every step is held to the same contract: it
 * migrates a board of its schema and the result survives a save and a load; a second run writes
 * nothing; two replicas that migrate at once converge; hostile input is migrated or refused, never
 * a crash; a board of a newer schema is refused by name; and a step that throws leaves the board
 * exactly as it was.
 *
 * This file is not a test; the suites import it.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { PROTOTYPE_WORDS } from "#test-kit";
import { CrdtDocument, loroOf } from "../src/crdt.ts";
import { type FamilyEntry, familyEntry } from "../src/migrations/families.ts";
import type { FamilyName } from "../src/migrations/family.ts";
import { type GoldenFixture, readGoldenFixture } from "../src/migrations/golden.ts";
import {
  documentFromRoots,
  type GoldenRoots,
  rootsOfDocument,
} from "../src/migrations/goldenDocument.ts";
import type { Migration } from "../src/migrations/step.ts";

/**
 * Where the frozen documents live, one folder per family.
 */
const FIXTURES = new URL("./fixtures/", import.meta.url);

/**
 * The root maps a hostile file could fill with items, by family.
 */
const HOSTILE_ROOTS: Readonly<Record<FamilyName, readonly string[]>> = {
  board: ["blocks", "connectors"],
  tree: ["brandColors", "templates", "stylePresets"],
  threadIndex: ["threads"],
  threadMessages: ["messages"],
};

/**
 * Migrates `document` with `steps` as its family does, answering the schemas it went through.
 */
function run(
  family: FamilyEntry,
  document: CrdtDocument,
  steps: readonly Migration[],
  current: number,
): unknown {
  return family.golden.migrate(document, steps, current);
}

/**
 * The problem a family's refusal carries (`newer_schema`, `migration_failed`), or null for an
 * error that is not one of the family's.
 */
function problemOf(error: unknown): string | null {
  const problem: unknown = error instanceof Error ? Reflect.get(error, "problem") : undefined;
  return typeof problem === "string" ? problem : null;
}

/**
 * The name of the fixture frozen at `schema`: `v040.json`.
 */
export function fixtureName(schema: number): string {
  return `v${String(schema).padStart(3, "0")}.json`;
}

/**
 * Reads the board frozen at `schema`.
 */
export async function fixtureAt(
  schema: number,
  family: FamilyName = "board",
): Promise<GoldenFixture> {
  const folder = new URL(`${familyEntry(family).fixtures}/`, FIXTURES);
  return readGoldenFixture(await Deno.readTextFile(new URL(fixtureName(schema), folder)));
}

/**
 * `value` as a record of unknowns, failing the test when it is not a plain object.
 */
export function recordOf(value: unknown): Record<string, unknown> {
  assert(typeof value === "object" && value !== null && !Array.isArray(value), "not an object");
  return Object.fromEntries(Object.entries(value));
}

/**
 * Builds a document from `roots`, which must hold the schema the step starts from.
 */
export function boardOf(roots: GoldenRoots): CrdtDocument {
  return documentFromRoots(roots);
}

/**
 * A copy of `document` that has its own writer, as a second replica opening the same board has.
 */
export function replicaOf(document: CrdtDocument): CrdtDocument {
  const copy = CrdtDocument.create();
  copy.import(document.exportSnapshot());
  return copy;
}

/**
 * Migrates `roots` with `step` alone, as the runner does, and answers the document's roots after.
 */
export function migrateWith(
  step: Migration,
  roots: GoldenRoots,
  family: FamilyName = "board",
): GoldenRoots {
  const document = boardOf(roots);
  run(familyEntry(family), document, [step], step.from + 1);
  return rootsOfDocument(document);
}

/**
 * The step migrates `roots`, the schema number moves on by one, and the result is the same after
 * a save and a load.
 */
export function assertMigrates(
  step: Migration,
  roots: GoldenRoots,
  family: FamilyName = "board",
): GoldenRoots {
  const entry = familyEntry(family);
  const document = boardOf(roots);
  run(entry, document, [step], step.from + 1);
  assertEquals(entry.read(document, step.from + 1), step.from + 1);
  const loaded = CrdtDocument.create();
  loaded.import(document.exportSnapshot());
  assertEquals(rootsOfDocument(loaded), rootsOfDocument(document), "the result survives a save");
  return rootsOfDocument(document);
}

/**
 * Applying the step a second time, as a replica that did not see the first would, writes
 * nothing: no new operation, and the same data.
 */
export function assertIdempotent(step: Migration, roots: GoldenRoots): void {
  const document = boardOf(roots);
  const root = { map: (name: string) => loroOf(document).getMap(name) };
  step.apply(root);
  document.commit();
  const once = document.version();
  const data = rootsOfDocument(document);
  step.apply(root);
  assert(!document.changedSince(once), "a second run wrote operations");
  assertEquals(rootsOfDocument(document), data, "a second run changed the data");
}

/**
 * Two replicas of one document migrate it at once and then exchange their changes: both end on
 * the same bytes and on the data one migration gives.
 */
export function assertConverges(
  step: Migration,
  roots: GoldenRoots,
  family: FamilyName = "board",
): void {
  const entry = familyEntry(family);
  const first = boardOf(roots);
  const second = replicaOf(first);
  const alone = rootsOfDocument(replicaOf(first));
  run(entry, first, [step], step.from + 1);
  run(entry, second, [step], step.from + 1);
  first.import(second.exportSince(null));
  second.import(first.exportSince(null));
  assertEquals(first.exportCanonicalSnapshot(), second.exportCanonicalSnapshot());
  assertEquals(entry.read(first, step.from + 1), step.from + 1);
  const single = replicaOf(boardOf(alone));
  run(entry, single, [step], step.from + 1);
  assertEquals(rootsOfDocument(first), rootsOfDocument(single), "the merge is one migration");
}

/**
 * The document with its items joined by what a hostile file could hold: items named after what
 * every object inherits, an item that is not a map, a key far too long and a deeply nested value.
 */
export function hostileOf(roots: GoldenRoots, family: FamilyName = "board"): CrdtDocument {
  const document = boardOf(roots);
  const loro = loroOf(document);
  for (const rootName of HOSTILE_ROOTS[family]) {
    const root = loro.getMap(rootName);
    for (const word of PROTOTYPE_WORDS) {
      const item = root.setContainer(word.slice(0, 64) || "empty", new LoroMap());
      item.set("kind", word);
      item.set("x", word);
    }
    root.set("junk", "not a map");
    root.set("a".repeat(100_000), "an id far too long");
    const deep = root.setContainer("deep", new LoroMap());
    deep.set("kind", "sticky");
    deep.set("nested", { a: { b: { c: [[[[[[1]]]]]] } } });
  }
  document.commit("hostile");
  return document;
}

/**
 * Hostile input is migrated or refused by name, never a crash, and a refusal leaves the document
 * exactly as it was.
 */
export function assertSurvivesHostile(
  step: Migration,
  roots: GoldenRoots,
  family: FamilyName = "board",
): void {
  const entry = familyEntry(family);
  const document = hostileOf(roots, family);
  const before = document.exportCanonicalSnapshot();
  const data = rootsOfDocument(document);
  try {
    run(entry, document, [step], step.from + 1);
  } catch (error) {
    assert(problemOf(error) !== null, "a refusal must be the family's own error");
    assertEquals(rootsOfDocument(document), data, "a refusal left the document changed");
    assertEquals(document.exportCanonicalSnapshot(), before);
    return;
  }
  assertEquals(entry.read(document, step.from + 1), step.from + 1);
}

/**
 * A document of the schema after the step is refused as newer by a build that stops at the
 * step's `from`, and the step is not applied to it.
 */
export function assertRefusesNewer(
  step: Migration,
  roots: GoldenRoots,
  family: FamilyName = "board",
): void {
  const document = boardOf(roots);
  loroOf(document).getMap("meta").set("schema", step.from + 1);
  document.commit();
  const error = assertThrows(() => run(familyEntry(family), document, [step], step.from));
  assertEquals(problemOf(error), "newer_schema");
  assert(error instanceof Error && error.message.includes(`schema ${step.from + 1}`));
}

/**
 * A step that throws leaves the document as it was, and says which step failed: the document holds
 * no change it did not hold before (its version is the same) and reads the same.
 *
 * The version is compared rather than the canonical snapshot's bytes: once a document's history
 * passes a size (the schema 42 fixture, with its table, is the first to), the snapshot the dry run
 * exports lets Loro pack its change store again, and the canonical bytes then come out a byte or
 * two different with no change added (#1263). The version counts every operation, so a write the
 * failed step left behind still fails this check.
 */
export function assertFailureLeavesBoard(
  roots: GoldenRoots,
  from: number,
  family: FamilyName = "board",
): void {
  const broken: Migration = {
    from,
    describe: "a step that fails half way",
    apply: (root) => {
      root.map("meta").set("half", true);
      throw new Error("deliberate");
    },
  };
  const document = boardOf(roots);
  const before = document.version();
  const data = rootsOfDocument(document);
  const error = assertThrows(() => run(familyEntry(family), document, [broken], from + 1));
  assertEquals(problemOf(error), "migration_failed");
  assertEquals(document.version(), before, "the document was changed");
  assertEquals(rootsOfDocument(document), data, "the data was changed");
}
