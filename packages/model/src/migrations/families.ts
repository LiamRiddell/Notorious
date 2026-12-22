/**
 * @module
 * Every family of documents that carries a schema, in one table (#1149, ADR-0305): the board, the
 * vault tree, the thread index and a thread's messages. The gate, the scaffold and the golden
 * suite walk this table, so a family is held to the same checks as the board and a new one is
 * added in one place.
 */
import { NotFoundError } from "@notorious/validation/errors";
import { FORMAT_VERSIONS, type FormatName } from "@notorious/protocol";
import { fieldsOf, literal, number, optional, unknownValue } from "@notorious/validation";
import { BOARD_MIGRATIONS } from "./registry.ts";
import { TREE_MIGRATIONS } from "./treeRegistry.ts";
import { THREAD_INDEX_MIGRATIONS } from "./threadIndexRegistry.ts";
import { THREAD_MESSAGES_MIGRATIONS } from "./threadMessagesRegistry.ts";
import { BOARD_GOLDEN, type GoldenRules } from "./golden.ts";
import type { FamilyName } from "./family.ts";
import type { Migration } from "./step.ts";
import type { CrdtDocument } from "../crdt.ts";
import { readSchema, SchemaError } from "../schema.ts";
import { migrateTree, readTreeSchema, TreeError } from "../tree.ts";
import { migrateThreadIndex, readThreadIndexSchema, ThreadIndexError } from "../threadIndex.ts";
import {
  migrateThreadMessages,
  readThreadMessagesSchema,
  ThreadMessagesError,
} from "../threadMessages.ts";

/**
 * What the gate and the scaffold need to know about one family.
 */
export interface FamilyEntry {
  readonly name: FamilyName;
  /**
   * What the family is called in messages: "board", "vault tree".
   */
  readonly label: string;
  /**
   * The key in `FORMAT_VERSIONS` that holds the family's current schema.
   */
  readonly versionKey: FormatName;
  /**
   * The schema this build writes.
   */
  readonly current: number;
  /**
   * Every step this build knows, in order.
   */
  readonly steps: readonly Migration[];
  /**
   * The frozen fixtures' folder under `packages/model/tests/fixtures/`.
   */
  readonly fixtures: string;
  readonly golden: GoldenRules;
  /**
   * The document's schema, refusing one this build cannot read in the family's error class.
   */
  readonly read: (document: CrdtDocument, current: number) => number;
}

const META_SCHEMA = number({ min: 1, max: 1_000_000, whole: true });

/**
 * A tree has no `meta` at schema 1 and `meta.schema` after a migration.
 */
const TREE_SHAPE = fieldsOf({ meta: fieldsOf({ schema: META_SCHEMA }) });

/**
 * A thread index says it is one and which schema; a thread says which thread it holds.
 */
const THREAD_INDEX_SHAPE = fieldsOf({
  meta: fieldsOf({ kind: literal("threads"), schema: META_SCHEMA }),
});
const THREAD_MESSAGES_SHAPE = fieldsOf({
  meta: fieldsOf({ kind: literal("thread"), schema: META_SCHEMA }),
  messages: optional(unknownValue()),
});

/**
 * The families, the board first.
 */
export const FAMILIES: readonly FamilyEntry[] = Object.freeze([
  {
    name: "board",
    label: "board",
    versionKey: "boardSchema",
    current: FORMAT_VERSIONS.boardSchema,
    steps: BOARD_MIGRATIONS,
    fixtures: "boards",
    golden: BOARD_GOLDEN,
    read: readSchema,
  },
  {
    name: "tree",
    label: "vault tree",
    versionKey: "treeSchema",
    current: FORMAT_VERSIONS.treeSchema,
    steps: TREE_MIGRATIONS,
    fixtures: "trees",
    golden: { migrate: migrateTree, shape: TREE_SHAPE, label: "tree" },
    read: readTreeSchema,
  },
  {
    name: "threadIndex",
    label: "thread index",
    versionKey: "threadIndexSchema",
    current: FORMAT_VERSIONS.threadIndexSchema,
    steps: THREAD_INDEX_MIGRATIONS,
    fixtures: "threadIndexes",
    golden: { migrate: migrateThreadIndex, shape: THREAD_INDEX_SHAPE, label: "thread index" },
    read: readThreadIndexSchema,
  },
  {
    name: "threadMessages",
    label: "thread",
    versionKey: "threadMessagesSchema",
    current: FORMAT_VERSIONS.threadMessagesSchema,
    steps: THREAD_MESSAGES_MIGRATIONS,
    fixtures: "threadMessages",
    golden: { migrate: migrateThreadMessages, shape: THREAD_MESSAGES_SHAPE, label: "thread" },
    read: readThreadMessagesSchema,
  },
]);

/**
 * The entry for family `name`.
 */
export function familyEntry(name: FamilyName): FamilyEntry {
  const entry = FAMILIES.find((each) => each.name === name);
  if (entry === undefined) {
    throw new NotFoundError({
      message: `no document family named ${String(name).slice(0, 64)}`,
      context: { what: "family" },
    });
  }
  return entry;
}

/**
 * What a replica may do with a document of a family right now (ADR-0308): write it, or not
 * because its schema is newer than this build reads (`newer`) or cannot be read at all.
 */
export type FamilyLiveSchema =
  | { readonly writable: true; readonly schema: number }
  | {
    readonly writable: false;
    readonly newer: boolean;
    readonly problem: string;
    readonly message: string;
  };

/**
 * Reads whether this build may write `document` of family `name`, for a document that is already
 * open and has just taken in changes from another replica. It never throws for a schema: a newer
 * or unreadable one is the answer `writable: false`, with the words to show the person.
 */
export function liveSchemaOf(name: FamilyName, document: CrdtDocument): FamilyLiveSchema {
  const entry = familyEntry(name);
  try {
    return { writable: true, schema: entry.read(document, entry.current) };
  } catch (error) {
    const own = error instanceof SchemaError || error instanceof TreeError ||
      error instanceof ThreadIndexError || error instanceof ThreadMessagesError;
    if (!own) throw error;
    const { problem, message } = error;
    return { writable: false, newer: problem === "newer_schema", problem, message };
  }
}

/**
 * Brings `document` of family `name` up to the schema this build writes, through the family's
 * registry, as one change by the app; a current document is left alone. Throws the family's own
 * error for a schema it cannot migrate.
 */
export function migrateFamily(name: FamilyName, document: CrdtDocument): void {
  const entry = familyEntry(name);
  entry.golden.migrate(document, entry.steps, entry.current);
}
