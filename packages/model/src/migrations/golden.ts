/**
 * @module
 * The golden-file suite's engine (#1149, ADR-0303). A fixture is a frozen board as one schema
 * wrote it, with the output expected once every later step has run. `checkGolden` migrates the
 * fixture forward to the current schema and reports every way the result differs from the
 * expected output or from `BOARD_DOCUMENT_SHAPE`, the Valibot shape of a board at the current
 * schema. Fixtures are plain JSON (`goldenDocument.ts`), so a reviewer reads a schema change as a
 * diff of data, and the Loro encoding can change without touching them.
 *
 * Each fixture file is `{ "schema": N, "roots": { ... }, "expected": { ... } }`, where
 * `expected` is the board after migration and holds the string `"$current"` where the schema
 * number goes, so it does not change when a step that leaves the data alone is added.
 */
import {
  check,
  dictionary,
  fieldsOf,
  literal,
  number,
  oneOf,
  optional,
  type Schema,
  text,
  unknownValue,
} from "@notorious/validation";
import { ITEM_ID_PATTERN, STACK_KEY_PATTERN } from "@notorious/protocol";
import { type CrdtDocument, loroOf } from "../crdt.ts";
import { migrateBoard } from "../schema.ts";
import {
  documentFromRoots,
  GoldenError,
  type GoldenRoots,
  rootsOfDocument,
} from "./goldenDocument.ts";
import { sameValue } from "./documentView.ts";
import type { Migration } from "./step.ts";

/**
 * Where a fixture's board came from (ADR-0306): made by the code of the commit that introduced
 * its schema (`generated`, with that commit), or written by hand from the schema's format notes
 * (`hand-built`). A fixture says which, so the guide and the gate can state it truthfully.
 */
const ORIGIN = fieldsOf({
  kind: oneOf(["generated", "hand-built"]),
  commit: optional(text({ min: 7, max: 40, pattern: /^[0-9a-f]+$/ })),
});

/**
 * What every fixture file holds.
 */
const FIXTURE = fieldsOf({
  schema: number({ min: 1, max: 1_000_000, whole: true }),
  origin: optional(ORIGIN),
  roots: unknownValue(),
  expected: unknownValue(),
});

/**
 * How a fixture's board was made: by a past commit's own code, or by hand.
 */
export type FixtureOrigin =
  | { readonly kind: "generated"; readonly commit: string }
  | { readonly kind: "hand-built" };

/**
 * A fixture read from a file: the schema it was frozen at, where its board came from (absent in
 * a file that does not say, which the gate reports), its roots and the expected output.
 */
export interface GoldenFixture {
  readonly schema: number;
  readonly origin?: FixtureOrigin;
  readonly roots: GoldenRoots;
  readonly expected: GoldenRoots;
}

/**
 * The shape of one block at the current schema. Fields beyond these are the kind's own and are
 * left to the kind's tests; these are what every block of every schema has to hold.
 */
const BLOCK_SHAPE = fieldsOf({
  kind: text({ max: 64, min: 1 }),
  z: optional(text({ max: 64, min: 1, pattern: STACK_KEY_PATTERN })),
});

/**
 * The shape of one connector at the current schema.
 */
const CONNECTOR_SHAPE = fieldsOf({
  z: optional(text({ max: 64, min: 1, pattern: STACK_KEY_PATTERN })),
});

/**
 * The shape of a board at the current schema, as `rootsOfDocument` reads it: a `meta` map that
 * says it is a board and which schema, blocks that each name a kind, and connectors.
 */
export const BOARD_DOCUMENT_SHAPE = fieldsOf({
  meta: fieldsOf({
    kind: literal("board"),
    schema: number({ min: 1, max: 1_000_000, whole: true }),
  }),
  blocks: optional(dictionary(BLOCK_SHAPE, { max: 1_000_000, names: ITEM_ID_PATTERN })),
  connectors: optional(dictionary(CONNECTOR_SHAPE, { max: 1_000_000, names: ITEM_ID_PATTERN })),
});

/**
 * What a family of documents brings to the golden suite: how it migrates and the shape its
 * documents have once migrated.
 */
export interface GoldenRules {
  readonly migrate: (
    document: CrdtDocument,
    steps: readonly Migration[],
    current: number,
  ) => unknown;
  readonly shape: Schema<unknown>;
  /**
   * What the document is called in a message: "board", "tree".
   */
  readonly label: string;
}

/**
 * The board's rules, the default of `checkGolden`.
 */
export const BOARD_GOLDEN: GoldenRules = {
  migrate: migrateBoard,
  shape: BOARD_DOCUMENT_SHAPE,
  label: "board",
};

/**
 * Reads a fixture file's text, or says what is wrong with it.
 */
export function readGoldenFixture(source: string): GoldenFixture {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch (error) {
    throw new GoldenError("a golden fixture is not JSON", { cause: error });
  }
  const read = check(FIXTURE, value, "fixture");
  if (!read.ok) {
    throw new GoldenError(`a golden fixture ${read.problem.path} ${read.problem.message}`);
  }
  const { roots, expected, origin } = read.value;
  const named = { schema: read.value.schema, roots: asRoots(roots), expected: asRoots(expected) };
  return origin === undefined ? named : { ...named, origin: originOf(origin) };
}

/**
 * Narrows a fixture's `origin` to one of the two forms: a generated board names its commit and a
 * hand-built one names none.
 */
function originOf(
  origin: { readonly kind: string; readonly commit?: string | undefined },
): FixtureOrigin {
  if (origin.kind === "generated" && origin.commit !== undefined) {
    return { kind: "generated", commit: origin.commit };
  }
  if (origin.kind === "hand-built" && origin.commit === undefined) return { kind: "hand-built" };
  throw new GoldenError("a golden fixture's origin is generated with a commit, or hand-built");
}

/**
 * What the gate says about a fixture's origin: nothing when it names one, else the problem.
 */
export function originProblem(name: string, fixture: GoldenFixture): string | null {
  return fixture.origin === undefined
    ? `fixture ${name} does not say whether it was generated or hand-built (origin)`
    : null;
}

/**
 * Narrows a value read from a fixture to the root maps it must be.
 */
function asRoots(value: unknown): GoldenRoots {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new GoldenError("a golden fixture's roots must be an object");
  }
  return Object.fromEntries(Object.entries(value));
}

/**
 * What a fixture is expected to migrate to under schema `current`: its `expected` with the
 * `"$current"` marker replaced by the number.
 */
export function expectedAt(fixture: GoldenFixture, current: number): GoldenRoots {
  const meta = fixture.expected["meta"];
  if (typeof meta !== "object" || meta === null || Array.isArray(meta)) return fixture.expected;
  return { ...fixture.expected, meta: { ...meta, schema: current } };
}

/**
 * The roots of a migrated board with the schema number replaced by the `"$current"` marker, the
 * form a fixture's `expected` is kept in.
 */
export function markCurrent(roots: GoldenRoots): GoldenRoots {
  const meta = roots["meta"];
  if (typeof meta !== "object" || meta === null || Array.isArray(meta)) return roots;
  return { ...roots, meta: { ...meta, schema: "$current" } };
}

/**
 * Migrates `fixture` to `current` with `steps`, and lists every way the outcome is wrong. An
 * empty list means the fixture migrates to exactly its expected output and the output matches the
 * current shape of its family (a board's unless `rules` say otherwise). That each step is idempotent is checked apart (`stepRepeatProblem`),
 * on the fixture of the schema the step starts from.
 */
export function checkGolden(
  fixture: GoldenFixture,
  steps: readonly Migration[],
  current: number,
  rules: GoldenRules = BOARD_GOLDEN,
): string[] {
  const problems: string[] = [];
  const document = documentFromRoots(fixture.roots);
  try {
    rules.migrate(document, steps, current);
  } catch (error) {
    return [`v${fixture.schema}: ${error instanceof Error ? error.message : "did not migrate"}`];
  }
  const after = rootsOfDocument(document);
  if (!sameValue(after, expectedAt(fixture, current))) {
    problems.push(`v${fixture.schema}: the migrated board is not the expected output`);
  }
  const shape = check(rules.shape, after, rules.label);
  if (!shape.ok) {
    problems.push(`v${fixture.schema}: ${shape.problem.path} ${shape.problem.message}`);
  }
  return problems;
}

/**
 * Runs `step` twice on the board frozen at its own `from` and says what is wrong: it throws on a
 * board of its schema, or the second run writes an operation or changes the data. Null means it
 * is idempotent on that board.
 */
export function stepRepeatProblem(step: Migration, fixture: GoldenFixture): string | null {
  const label = `the step from schema ${step.from}`;
  const document = documentFromRoots(fixture.roots);
  const loro = loroOf(document);
  const root = { map: (name: string) => loro.getMap(name) };
  try {
    step.apply(root);
    document.commit();
    const once = document.version();
    const data = rootsOfDocument(document);
    step.apply(root);
    if (document.changedSince(once) || !sameValue(rootsOfDocument(document), data)) {
      return `${label} is not idempotent: a second run wrote to the board`;
    }
  } catch (error) {
    return `${label} threw on a board of its own schema: ${
      error instanceof Error ? error.message : "it threw"
    }`;
  }
  return null;
}
