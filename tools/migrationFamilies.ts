/**
 * @module
 * Where each document family keeps its files and what `docs/architecture/vault-format.md` says
 * about its schema (#1149, ADR-0305). The gate (`migrationCheck.ts`) and the scaffold
 * (`migrationNew.ts`) both read this table, so a family is checked and scaffolded the same way
 * as the board.
 */
import type { FamilyName } from "@notorious/model";
import { NotFoundError } from "@notorious/validation/errors";

/**
 * The files and the page text of one family.
 */
export interface FamilyFiles {
  readonly name: FamilyName;
  /**
   * The family's registry file, which carries the two scaffold markers.
   */
  readonly registry: string;
  /**
   * The phrases `vault-format.md` must hold for the current `schema`.
   */
  readonly phrases: (schema: number) => string[];
  /**
   * The text swaps that bring `vault-format.md` from schema `from` to `to`.
   */
  readonly swaps: (from: number, to: number) => Array<[string, string]>;
}

const MODEL = "packages/model/src";

/**
 * The board's phrases: its schema is quoted in three places.
 */
const BOARD_FILES: FamilyFiles = {
  name: "board",
  registry: `${MODEL}/migrations/registry.ts`,
  phrases: (schema) => [
    `records its schema (now ${schema})`,
    `board uses schema ${
      schema + 1
    }, made by a newer Notorious; this version reads up to ${schema}`,
  ],
  // The whole refusal sentence, "board" in it, so the tree's own sentence is never swapped.
  swaps: (from, to) => [
    [`records its schema (now ${from})`, `records its schema (now ${to})`],
    [
      `board uses schema ${from + 1}, made by a newer Notorious; this version reads up to ${from}`,
      `board uses schema ${to + 1}, made by a newer Notorious; this version reads up to ${to}`,
    ],
  ],
};

const TREE_FILES: FamilyFiles = {
  name: "tree",
  registry: `${MODEL}/migrations/treeRegistry.ts`,
  phrases: (schema) => [
    `inside the tree** (schema ${schema},`,
    `tree uses schema ${schema + 1}, made by a newer Notorious; this version reads up to ${schema}`,
  ],
  swaps: (from, to) => [
    [`inside the tree** (schema ${from},`, `inside the tree** (schema ${to},`],
    [
      `tree uses schema ${from + 1}, made by a newer Notorious; this version reads up to ${from}`,
      `tree uses schema ${to + 1}, made by a newer Notorious; this version reads up to ${to}`,
    ],
  ],
};

const THREAD_INDEX_FILES: FamilyFiles = {
  name: "threadIndex",
  registry: `${MODEL}/migrations/threadIndexRegistry.ts`,
  phrases: (schema) => [`records its own schema (now ${schema})`],
  swaps: (from, to) => [[
    `records its own schema (now ${from})`,
    `records its own schema (now ${to})`,
  ]],
};

const THREAD_MESSAGES_FILES: FamilyFiles = {
  name: "threadMessages",
  registry: `${MODEL}/migrations/threadMessagesRegistry.ts`,
  phrases: (schema) => [`records its schema (now ${schema}) and its thread's id`],
  swaps: (from, to) => [[
    `records its schema (now ${from}) and its thread's id`,
    `records its schema (now ${to}) and its thread's id`,
  ]],
};

/**
 * Every family's files, the board first.
 */
export const FAMILY_FILES: readonly FamilyFiles[] = Object.freeze([
  BOARD_FILES,
  TREE_FILES,
  THREAD_INDEX_FILES,
  THREAD_MESSAGES_FILES,
]);

/**
 * The files of family `name`.
 */
export function filesOf(name: FamilyName): FamilyFiles {
  const found = FAMILY_FILES.find((each) => each.name === name);
  if (found === undefined) throw new NotFoundError({ message: `no document family named ${name}` });
  return found;
}
