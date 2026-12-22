/**
 * @module
 * The words for a script that a read only key wrote a change in. A key that only reads is offered
 * no command that changes a board, so a call to `board.block.add` is not in its API, and the type
 * check answers only that the property does not exist on its type, which reads as a typing mistake.
 * The refusal says what is true instead: the key may only read, and the person can allow more.
 */
import type { TransactedRun } from "@notorious/mcp-code-mode";

/**
 * TypeScript's code for a property a type does not have.
 */
const UNKNOWN_PROPERTY = 2339;

/**
 * What a read only key is told after a type error on a name that may be a write.
 */
export const READ_ONLY_WORDS = "Your key may only read, so the commands that change a board " +
  "(add, move, remove and the rest) are not in your API, and a call to one reads as a name that " +
  "does not exist. Read with the commands you have, or call access_request to ask the person " +
  "for write access.";

/**
 * The run with READ_ONLY_WORDS added to a type refusal that names an unknown property, when the key
 * only reads; every other run, and every key that may write, is returned as it is.
 */
export function withReadOnlyHint(run: TransactedRun, readOnly: boolean): TransactedRun {
  const error = run.result.error;
  if (!readOnly || error === undefined || error.code !== "codemode.types") return run;
  if (!(error.errors ?? []).some((each) => each.code === UNKNOWN_PROPERTY)) return run;
  return {
    ...run,
    result: { ...run.result, error: { ...error, message: `${error.message}\n${READ_ONLY_WORDS}` } },
  };
}
