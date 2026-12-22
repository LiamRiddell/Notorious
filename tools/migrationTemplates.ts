/**
 * @module
 * The text of the two files `deno task migration:new` writes for a step (#1149, ADR-0303): the
 * step and its test. The placeholder phrase `NOT YET WRITTEN` marks what the developer must
 * replace; `deno task migration:check` fails while it is still in either file.
 */

import type { FamilyName } from "@notorious/model";

/**
 * The phrase that marks a template's placeholder. The gate looks for it.
 */
export const PLACEHOLDER = "NOT YET WRITTEN";

/**
 * What each family's document is called in the text of a step.
 */
const NOUNS: Readonly<Record<FamilyName, string>> = {
  board: "Board",
  tree: "Vault tree",
  threadIndex: "Thread index",
  threadMessages: "Thread",
};

/**
 * The root maps a step of each family walks with `view.items(...)`, for the template's hint.
 */
const ROOT_HINTS: Readonly<Record<FamilyName, string>> = {
  board: "blocks",
  tree: "brandColors",
  threadIndex: "threads",
  threadMessages: "messages",
};

/**
 * The step file for `id`, from schema `from` to the next, for a document of `family`.
 */
export function stepFileText(
  id: string,
  from: number,
  description: string,
  family: FamilyName = "board",
): string {
  // The text is the file a developer edits; its placeholder is what the gate looks for.
  const to = from + 1;
  return `/**
 * @module
 * ${NOUNS[family]} schema step ${from} to ${to}: ${description}.
 * ${PLACEHOLDER}: say in the \`why\` below what a build that reads only schema ${from} would do
 * wrong with a document of schema ${to}, and write \`migrate\`.
 */
import { defineStep } from "../step.ts";

export default defineStep({
  id: ${JSON.stringify(id)},
  from: ${from},
  to: ${to},
  describe: ${JSON.stringify(description)},
  why: "${PLACEHOLDER}: what an older build would do wrong with this document",
  // The shape of an item before and after, by root map. An item that does not match \`before\` is
  // left alone; one that does not match \`after\` once the step ran fails the step and the document
  // is left as it was. Use \`fieldsOf\` from @notorious/validation to name only the fields you need.
  shapes: {},
  migrate: (view) => {
    // Every helper writes only what differs, so running the step twice writes nothing:
    //   for (const block of view.items("${ROOT_HINTS[family]}")) {
    //     block.setDefault("priority", 0);               // add a default
    //     block.rename("hue", "color");               // rename a key
    //     block.convert("w", (w) => typeof w === "number" ? Math.round(w) : undefined);
    //     block.drop("legacy");                          // drop a field
    //     block.moveTo("note", view.meta, "boardNote");  // move a field to another item
    //   }
    // Iteration is sorted by id and the helpers refuse containers, so replicas agree.
    // Do not read a clock, a random number or the replica's id.
    void view;
  },
});
`;
}

/**
 * The test file for the step \`id\`, which starts from schema \`from\`, for a document of
 * \`family\`.
 */
export function stepTestText(id: string, from: number, family: FamilyName = "board"): string {
  const fixture = `v${String(from).padStart(3, "0")}`;
  // The kit's checks take the family last; the board is their default.
  const via = family === "board" ? "" : `, ${JSON.stringify(family)}`;
  const noun = NOUNS[family].toLowerCase();
  return `/**
 * @module
 * Tests of ${id}: the contract every schema step keeps (a migrated ${noun} survives a save,
 * a second run writes nothing, two replicas converge, hostile input is migrated or refused, a
 * newer ${noun} is refused, a failing step leaves it alone), then what this step changes.
 */
import { assertEquals } from "@std/assert";
import step from "../../src/migrations/steps/${id}.ts";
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
 * The ${noun} frozen at schema ${from} (${fixture}.json), the one this step starts from.
 */
const roots = (await fixtureAt(${from}${via})).roots;

Deno.test("${id}: migrates a ${noun} and the result survives a save", () => {
  assertMigrates(step, roots${via});
});

Deno.test("${id}: a second run writes nothing", () => {
  assertIdempotent(step, roots);
});

Deno.test("${id}: two replicas migrating at once converge to one ${noun}", () => {
  assertConverges(step, roots${via});
});

Deno.test("${id}: hostile input is migrated or refused, never a crash", () => {
  assertSurvivesHostile(step, roots${via});
});

Deno.test("${id}: a ${noun} of the next schema is refused by name", () => {
  assertRefusesNewer(step, roots${via});
});

Deno.test("${id}: a step that fails half way leaves the ${noun} as it was", () => {
  assertFailureLeavesBoard(roots, step.from${via});
});

Deno.test("${id}: does what it says", () => {
  // ${PLACEHOLDER}: assert what changes in \`roots\` and what does not. For example:
  //   const migrated = assertMigrates(step, roots);
  //   assertEquals(migrated["blocks"], expectedBlocks);
  assertEquals(step.to, ${from + 1});
});
`;
}
