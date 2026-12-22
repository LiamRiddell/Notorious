/**
 * @module
 * The one place the check reaches its schema and error library. In Notorious that is
 * `@notorious/validation`, reached by its path because the command runs from Storybook's install
 * (where Playwright is) and that install does not see the workspace's names. A standalone copy of
 * the check swaps this file for one over Valibot and plain error classes; nothing else changes.
 */
export {
  boolean,
  dictionary,
  type Infer,
  list,
  nullable,
  number,
  object,
  oneOf,
  read,
  text,
} from "../../../packages/validation/module.ts";
export {
  ArgumentError,
  fallbackWhenExpected,
  FormatError,
  IOError,
  isNotoriousError,
  NotFoundError,
  TimeoutError,
} from "../../../packages/validation/errors.ts";
export { ValidationError } from "../../../packages/validation/module.ts";
export { logFailure } from "../../../packages/validation/errorReports.ts";
