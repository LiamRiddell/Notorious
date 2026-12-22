/**
 * @module
 * What a board schema step is, and how a developer declares one (#1149, ADR-0303). A step is a
 * file under `steps/` that default-exports `defineStep({ ... })`: the schema it starts from, why
 * an older build must not read the result, the shapes it expects before and after, and a pure
 * `migrate(view)` over the helper API in `documentView.ts`. The registry (`registry.ts`) lists the
 * files; `deno task migration:new` writes both.
 *
 * ```mermaid
 * flowchart LR
 *   FILE["steps/board002Name.ts<br/>defineStep"] --> REG["registry.ts<br/>the ordered list"]
 *   REG --> RUN["migrateBoard<br/>dry run, then one change"]
 *   FILE --> TEST["tests/migrations/board002Name.test.ts"]
 *   REG --> GATE["migration:check<br/>chain, tests, idempotence"]
 * ```
 */
import { ArgumentError } from "@notorious/validation/errors";
import { DocumentView, type MigrationRoot, type ShapeRule } from "./documentView.ts";

export { StepError } from "./documentView.ts";
export type { DocumentView, MigrationRoot, ShapeRule };

/**
 * One migration: from schema `from` to `from + 1`, as edits to the root maps. A step must be
 * deterministic (the same document in, the same edits out, on every replica) and idempotent
 * (applied to its own output it writes nothing).
 */
export interface Migration {
  readonly from: number;
  readonly describe: string;
  readonly apply: (root: MigrationRoot) => void;
  /**
   * The schema it brings the board to. Always `from + 1` for a step in the registry; a step
   * written without it (a test's) is `from + 1` too.
   */
  readonly to?: number;
  /**
   * `step` for one made with `defineStep`; a step written by hand (a test's) has none.
   */
  readonly kind?: "step";
  /**
   * True when the step writes only the new number, so the runner can skip its dry run.
   */
  readonly noop?: boolean;
  /**
   * The file stem of a registered step (`board002Name`), which names its test.
   */
  readonly id?: string;
  /**
   * What an older build would do wrong with the migrated board, for release notes.
   */
  readonly why?: string;
}

/**
 * What a step declares.
 */
export interface StepDeclaration {
  /**
   * The file stem, camelCase, starting `board` and the schema it brings the board to:
   * `board002BlockPriority`. The test for the step is named after it.
   */
  readonly id: string;
  readonly from: number;
  readonly to: number;
  /**
   * One line for history and docs: what changes.
   */
  readonly describe: string;
  /**
   * What a build that reads only the schema before would do wrong with the board it cannot
   * know (drop a field, show a hidden thing), which is why the number rises.
   */
  readonly why: string;
  /**
   * The shape of an item before the step and after it, by root map name (`blocks`,
   * `connectors`). An item that does not match `before` is left as it is; an item that does not
   * match `after` once the step has run fails the step, and the board is left unchanged.
   */
  readonly shapes?: Readonly<Record<string, ShapeRule>>;
  /**
   * The change itself, written with the view's helpers.
   */
  readonly migrate: (view: DocumentView) => void;
}

/**
 * The pattern a step's id follows: camelCase, the family (`board`, `tree`, `threadIndex` or
 * `threadMessages`), three digits of the target schema, then a name.
 */
export const STEP_ID = /^(?:board|tree|threadIndex|threadMessages)\d{3}[A-Z][A-Za-z0-9]{0,63}$/;

/**
 * The most characters of a step's description and reason, so release notes stay readable.
 */
const MAX_WORDS = 400;

/**
 * Refuses a declaration that is not a step the registry can chain, naming the first thing wrong.
 */
function checkDeclaration(declaration: StepDeclaration): void {
  // Step 1: the id names a family and a step number, and the schemas follow each other.
  if (!STEP_ID.test(declaration.id)) {
    throw new ArgumentError({
      message: `step id ${JSON.stringify(declaration.id)} must look like board002BlockPriority`,
      context: { argument: "id" },
    });
  }
  if (
    !Number.isSafeInteger(declaration.from) || declaration.from < 1 ||
    declaration.to !== declaration.from + 1
  ) {
    throw new ArgumentError({
      message: `step ${declaration.id} must go from a schema to the next one`,
      context: { argument: "to" },
    });
  }
  // Step 2: the id's three digits are the schema the step reaches, whatever the family's prefix.
  if (
    !declaration.id.replace(/^[a-zA-Z]+?(?=\d)/, "").startsWith(
      String(declaration.to).padStart(3, "0"),
    )
  ) {
    throw new ArgumentError({
      message: `step ${declaration.id} is named for a schema other than ${declaration.to}`,
      context: { argument: "id" },
    });
  }
  // Step 3: the words that go into release notes are there and not too long.
  for (
    const [name, value] of [["describe", declaration.describe], ["why", declaration.why]] as const
  ) {
    if (value.trim() === "" || value.length > MAX_WORDS) {
      throw new ArgumentError({
        message: `step ${declaration.id}: ${name} must be 1 to ${MAX_WORDS} characters`,
        context: { argument: name },
      });
    }
  }
}

/**
 * Makes a step. The declaration is checked when the file loads, so a wrong id, a skipped schema or an
 * empty reason fails the first test run instead of a user's board.
 */
export function defineStep(declaration: StepDeclaration): Migration {
  checkDeclaration(declaration);
  return Object.freeze({
    from: declaration.from,
    to: declaration.to,
    describe: declaration.describe,
    why: declaration.why,
    id: declaration.id,
    kind: "step",
    noop: false,
    apply: (root: MigrationRoot) => {
      const view = new DocumentView(root, declaration.shapes ?? {});
      declaration.migrate(view);
      view.verify();
    },
  });
}
