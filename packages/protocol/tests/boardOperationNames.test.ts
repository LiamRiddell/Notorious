/**
 * @module
 * `BOARD_OPERATION_NAMES` lists every edit the protocol reads and nothing else: the list and the
 * `action` of `BOARD_OPERATION` are held to each other at compile time, and each name is read as
 * an edit with that action while a word that is no edit is refused by its action. Hostile: the
 * prototype words, a name in another case and a name with a hidden character are no edits.
 */
import { assert, assertEquals } from "@std/assert";
import { check } from "@notorious/validation";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BOARD_OPERATION_NAMES } from "../module.ts";
import { BOARD_OPERATION, type BoardOperation } from "../src/collaborationMessages.ts";

/**
 * The actions the schema reads that the list leaves out, and the names the list holds that the
 * schema does not read. Both are `never` when the two agree.
 */
type Unlisted = Exclude<BoardOperation["action"], typeof BOARD_OPERATION_NAMES[number]>;
type Unread = Exclude<typeof BOARD_OPERATION_NAMES[number], BoardOperation["action"]>;

/**
 * True only when `Missing` is empty, so a disagreement fails the type check.
 */
type Agrees<Missing> = [Missing] extends [never] ? true : false;

const EVERY_ACTION_LISTED: Agrees<Unlisted> = true;
const EVERY_NAME_READ: Agrees<Unread> = true;

/**
 * Whether the schema refused `action` as no edit at all, rather than for a field it lacks.
 */
function refusedAsNoEdit(action: string): boolean {
  const read = check(BOARD_OPERATION, { action });
  return !read.ok && read.problem.message === "has no accepted action";
}

Deno.test("board operation names: the list and the schema's actions agree", () => {
  assert(EVERY_ACTION_LISTED && EVERY_NAME_READ);
  assertEquals(new Set(BOARD_OPERATION_NAMES).size, BOARD_OPERATION_NAMES.length, "no repeats");
  for (const name of BOARD_OPERATION_NAMES) assert(!refusedAsNoEdit(name), name);
  // The board link edit the list once left out, found by the docs audit.
  assert(BOARD_OPERATION_NAMES.some((name) => name === "target"));
});

Deno.test("board operation names: hostile words are no edits", () => {
  const hostile = [...PROTOTYPE_WORDS, "", "ADD", "Add", "add\u200b", " add", "ops", "target "];
  for (const word of hostile) {
    assert(refusedAsNoEdit(word), JSON.stringify(word));
    assert(!BOARD_OPERATION_NAMES.some((name) => name === word), JSON.stringify(word));
  }
});
