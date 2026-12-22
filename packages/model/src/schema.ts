/**
 * @module
 * Board schema versions and their migrations. A schema change is never a rewrite of the
 * vault's files, which are written once (AGENTS.md, priority 3): a migration is an ordinary
 * edit to the document, saved as a new change like any other. It must be deterministic and
 * write the same values on every replica, so two devices that migrate the same board at once
 * merge to one result.
 *
 * The steps live in `migrations/`, one file per step under `migrations/steps/`, added with
 * `deno task migration:new` (docs/architecture/schema-migrations.md). Vault format 3 started the
 * schema again at 1, so there are none yet. This file holds the number, the refusal of a newer
 * board and the runner. The number itself is `FORMAT_VERSIONS.boardSchema`, held with the other
 * format versions in `@notorious/protocol`.
 */
import type { LoroMap } from "loro-crdt";
import { NotSupportedError } from "@notorious/validation/errors";
import { FORMAT_VERSIONS } from "@notorious/protocol";
import { type CrdtDocument, loroOf } from "./crdt.ts";
import { BOARD_MIGRATIONS } from "./migrations/registry.ts";
import { type DocumentFamily, migrateDocument, planFor } from "./migrations/family.ts";
import type { Migration, MigrationRoot } from "./migrations/step.ts";

export { BOARD_MIGRATIONS };
export type { Migration, MigrationRoot };

/**
 * The board schema this build writes. Vault format 3 started it again at 1 (ADR-0404 §1): a board
 * of schema 1 holds every block and root as `docs/architecture/vault-format.md` describes it today,
 * and no build reads a board written before format 3. A later shape raises the number with a step
 * of its own (`deno task migration:new`).
 */
export const BOARD_SCHEMA = FORMAT_VERSIONS.boardSchema;

/**
 * Why a document's schema could not be used.
 *
 * - `newer_schema`: a newer build made it.
 * - `bad_schema`: the number is not a whole number, or no step leads from it to this build's.
 * - `not_a_board`: the document is not a board.
 * - `migration_failed`: a step threw, or its result broke the shape it declared; the board was
 *   left as it was.
 */
export type SchemaProblem = "newer_schema" | "bad_schema" | "not_a_board" | "migration_failed";

/**
 * A document whose schema this build cannot read, with the reason.
 */
export class SchemaError extends NotSupportedError {
  readonly problem: SchemaProblem;

  constructor(problem: SchemaProblem, message: string, options: { readonly cause?: unknown } = {}) {
    super({
      code: "board.schema-unsupported",
      message,
      context: { problem },
      cause: options.cause,
    });
    this.name = "SchemaError";
    this.problem = problem;
  }
}

/**
 * The commit message every migration carries, followed by `:from->to`. A migration is made by the
 * app, not by a person: it has no writer, and this prefix is how history tells it from an edit.
 */
export const MIGRATION_MESSAGE = "board.migrated";

/**
 * Reads a board's schema version, refusing one this build cannot read.
 */
export function readSchema(document: CrdtDocument, current: number = BOARD_SCHEMA): number {
  const meta = loroOf(document).getMap("meta");
  try {
    return readSchemaFrom(meta, current);
  } finally {
    // The handle goes back now, not in the runtime's one late batch of finalizers when the board
    // is let go: a board opens once and its handle would wait for a collection (#1533).
    meta.free();
  }
}

/**
 * The schema version `meta` records, if it is a board's and one this build reads.
 */
function readSchemaFrom(meta: LoroMap, current: number): number {
  const kind = meta.get("kind");
  if (kind !== "board") throw new SchemaError("not_a_board", "this document is not a board");
  const schema = meta.get("schema");
  if (typeof schema !== "number" || !Number.isSafeInteger(schema) || schema < 1) {
    throw new SchemaError("bad_schema", "the board's schema version is not a whole number");
  }
  if (schema > current) {
    throw new SchemaError(
      "newer_schema",
      `this board uses schema ${schema}, made by a newer Notorious; this version reads up to ${current}`,
    );
  }
  return schema;
}

/**
 * The board as the shared engine sees a document family (migrations/family.ts).
 */
const BOARD_FAMILY: DocumentFamily = {
  name: "board",
  noun: "board schema",
  message: MIGRATION_MESSAGE,
  read: readSchema,
  refuse: (problem, message) => new SchemaError(problem, message),
};

/**
 * The steps from `schema` up to `current`, in order. A gap throws before anything is written.
 */
export function migrationPlan(
  schema: number,
  migrations: readonly Migration[],
  current: number,
): Migration[] {
  return planFor(BOARD_FAMILY, schema, migrations, current);
}

/**
 * Brings a board up to `current` as one change made by the app, and returns the schemas it
 * migrated through; an empty list means the board was already current. A step that changes more
 * than the number is first run on a copy, so one that fails leaves the board exactly as it was;
 * every step and the new number are one commit, `board.migrated:from->to`, with no writer, so a
 * person's undo (which goes back only to marks taken after a board opens) cannot reach it. It is
 * safe to call again at any time (after a sync brought in a lower number, say).
 */
export function migrateBoard(
  document: CrdtDocument,
  migrations: readonly Migration[] = BOARD_MIGRATIONS,
  current: number = BOARD_SCHEMA,
): number[] {
  return migrateDocument(BOARD_FAMILY, document, migrations, current);
}

/**
 * What a replica may do with a board right now. An older build that finds a newer schema must
 * not write, because the board holds a shape it would drop (ADR-0303).
 */
export type LiveSchema =
  | { readonly writable: true; readonly schema: number }
  | {
    readonly writable: false;
    readonly problem: SchemaProblem;
    readonly message: string;
  };

/**
 * Reads whether this build may write `document`, for a board that is already open and has just
 * taken in changes from another replica. It never throws: a newer or unreadable schema is the
 * answer `writable: false` with the words to show the person.
 */
export function liveSchema(document: CrdtDocument, current: number = BOARD_SCHEMA): LiveSchema {
  try {
    return { writable: true, schema: readSchema(document, current) };
  } catch (error) {
    if (!(error instanceof SchemaError)) throw error;
    return { writable: false, problem: error.problem, message: error.message };
  }
}
