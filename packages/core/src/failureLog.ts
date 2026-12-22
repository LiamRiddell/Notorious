/**
 * @module
 *
 * How the core keeps a failure it recovers from (ADR-0321, docs/architecture/errors.md). A catch
 * that answers a fallback (a preview not kept on a full disk, a listener that threw, a file that
 * could not be read) never drops what it caught: it hands it here, and anything that is not an
 * honest refusal is written to the log as a NotoriousError, from the core unless it says
 * otherwise.
 *
 * ```mermaid
 * flowchart LR
 *   CATCH["a catch with a fallback"] --> TYPED["UnexpectedError.from: a NotoriousError as it is,<br/>anything else wrapped"]
 *   TYPED -->|"a refusal"| KEPT["not logged: the refusal is the answer"]
 *   TYPED -->|"recoverable or fatal"| LOG["logError: one line to the log"]
 * ```
 */
import { type ErrorPart, type NotoriousError, UnexpectedError } from "@notorious/validation/errors";
import { logError } from "@notorious/validation/errorReports";

/**
 * Logs `thrown` unless it is a refusal, and answers it as a NotoriousError: a NotoriousError as
 * it is, anything else wrapped as an UnexpectedError from `part` with it as the cause.
 */
export function logFailure(thrown: unknown, part: ErrorPart = "core"): NotoriousError {
  const typed = UnexpectedError.from(thrown, part);
  if (typed.severity !== "refusal") logError(typed);
  return typed;
}
