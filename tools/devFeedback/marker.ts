/**
 * @module
 * The names the dev feedback tool shares with the checks that keep it out of a build (ADR-0562).
 * This file imports nothing, so a packaging task can read the marker without loading the tool.
 */

/**
 * The text every file of the overlay carries, and the server writes into every page it decorates.
 * A release refuses to pack a build that holds it, and a test refuses a production bundle that
 * holds it. It appears in no file under `packages/` or `apps/`.
 */
export const FEEDBACK_MARKER = "notorious-dev-feedback-overlay";

/**
 * The folder at the repository root where the feedback store and the overlay bundle live. It is
 * ignored by git.
 */
export const FEEDBACK_FOLDER = ".feedback";

/**
 * The name the folder `tools/devFeedback` has in an import, which no shipped package may use.
 */
export const FEEDBACK_MODULE_FOLDER = "devFeedback";

/**
 * The variable that turns the tool off for a dev server: `NOTORIOUS_DEV_FEEDBACK=off`.
 */
export const FEEDBACK_SWITCH_VARIABLE = "NOTORIOUS_DEV_FEEDBACK";
