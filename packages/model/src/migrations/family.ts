/**
 * @module
 * The engine every document family shares (#1149, ADR-0305): a board, the vault tree, the thread
 * index and a thread's messages each carry a schema number in their `meta` map and move forward
 * by a chain of steps. A family says how to read its number and how to refuse in its own error
 * class; the engine plans the chain, tries it on a copy when any step changes data, applies it as
 * one change with the number written last, and puts the document back when a step fails.
 *
 * ```mermaid
 * flowchart LR
 *   FAMILY["DocumentFamily<br/>read, refuse, commit message"] --> RUN["migrateDocument"]
 *   STEPS["the family's registry"] --> RUN
 *   RUN --> COPY["dry run on a copy"] --> REAL["one commit, number last"]
 * ```
 */
import { CrdtDocument, loroOf } from "../crdt.ts";
import type { Migration, MigrationRoot } from "./step.ts";

/**
 * The kinds of document that carry a schema, by the prefix of their step ids.
 */
export const FAMILY_NAMES = ["board", "tree", "threadIndex", "threadMessages"] as const;

/**
 * One family's name.
 */
export type FamilyName = (typeof FAMILY_NAMES)[number];

/**
 * What the engine needs to know about a family of documents.
 */
export interface DocumentFamily {
  readonly name: FamilyName;
  /**
   * How the family's errors name its schema: "board schema", "vault tree schema".
   */
  readonly noun: string;
  /**
   * The commit message of a migration, followed by `:from->to`. A migration is the app's: it has
   * no writer.
   */
  readonly message: string;
  /**
   * The document's schema, refusing one the build cannot read in the family's own error class.
   */
  readonly read: (document: CrdtDocument, current: number) => number;
  /**
   * The family's error for a gap in the chain (`bad_schema`) or a step that failed
   * (`migration_failed`).
   */
  readonly refuse: (problem: "bad_schema" | "migration_failed", message: string) => Error;
}

/**
 * The steps from `schema` up to `current`, in order. A gap throws before anything is written.
 */
export function planFor(
  family: DocumentFamily,
  schema: number,
  steps: readonly Migration[],
  current: number,
): Migration[] {
  const plan: Migration[] = [];
  for (let at = schema; at < current; at++) {
    const step = steps.find((each) => each.from === at);
    if (step === undefined) {
      throw family.refuse("bad_schema", `no migration from ${family.noun} ${at}`);
    }
    plan.push(step);
  }
  return plan;
}

/**
 * The root maps of `document` as they stood just before the first migration that took it past
 * `schema` (a commit `<message>:from->to` with `from <= schema < to`), or null when none did.
 */
function rootBefore(
  family: DocumentFamily,
  document: CrdtDocument,
  schema: number,
): MigrationRoot | null {
  const prefix = family.message.replaceAll(".", "\\.");
  const pattern = new RegExp(`^${prefix}:([0-9]{1,6})->([0-9]{1,6})$`);
  const earlier = document.beforeFirstChange((message) => {
    const [, from, to] = pattern.exec(message) ?? [];
    return from !== undefined && to !== undefined && Number(from) <= schema && Number(to) > schema;
  });
  if (earlier === null) return null;
  const loro = loroOf(earlier);
  return { map: (name) => loro.getMap(name) };
}

/**
 * Applies `plan` to `document` and writes the new number, as pending edits. A step that throws
 * is reported as `migration_failed`, naming the step.
 */
function applyPlan(family: DocumentFamily, document: CrdtDocument, plan: readonly Migration[]) {
  const loro = loroOf(document);
  const root: MigrationRoot = {
    map: (name) => loro.getMap(name),
    before: (schema) => rootBefore(family, document, schema),
  };
  for (const step of plan) {
    try {
      step.apply(root);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "it threw";
      throw family.refuse(
        "migration_failed",
        `the step from ${family.noun} ${step.from} to ${step.from + 1} failed: ${reason}`,
      );
    }
  }
  const last = plan.at(-1);
  if (last !== undefined) loro.getMap("meta").set("schema", last.from + 1);
}

/**
 * Runs `plan` on a copy of `document`, so a step that fails does so where nothing is kept.
 */
function dryRun(family: DocumentFamily, document: CrdtDocument, plan: readonly Migration[]) {
  const copy = CrdtDocument.create();
  copy.import(document.exportSnapshot());
  applyPlan(family, copy, plan);
}

/**
 * Brings `document` up to `current` as one change made by the app, and returns the schemas it
 * migrated through; an empty list means it was already current.
 *
 * - A step that changes more than the number is first run on a copy, so one that throws (or
 *   whose result breaks the shape it declared) leaves the document exactly as it was.
 * - Every step and the new number are one commit, `<message>:from->to`, with no writer.
 * - It is safe to call again at any time: a current document returns at once, and a step
 *   applied to its own output writes nothing.
 */
export function migrateDocument(
  family: DocumentFamily,
  document: CrdtDocument,
  steps: readonly Migration[],
  current: number,
): number[] {
  const schema = family.read(document, current);
  if (schema === current) return [];
  const plan = planFor(family, schema, steps, current);
  // Step 1: prove the chain on a copy when any step does more than write the number.
  if (plan.some((step) => step.noop !== true)) dryRun(family, document, plan);
  // Step 2: apply it for real, and commit once. If a step that is not deterministic fails only
  // now, the document goes back.
  const mark = document.mark();
  try {
    applyPlan(family, document, plan);
  } catch (error) {
    document.revertTo(mark, `${family.message}.reverted`);
    throw error;
  }
  document.commit(`${family.message}:${schema}->${current}`);
  return plan.map((step) => step.from);
}
