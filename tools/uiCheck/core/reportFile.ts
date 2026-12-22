/**
 * @module
 * The JSON form of a report, read back through a schema: a repair loop's baseline and the
 * experiment's saved runs are files from outside the run, so they are checked before use.
 */
import { list, number, object, oneOf, text } from "./validation.ts";

/**
 * One finding as the JSON report holds it.
 */
export const FINDING_SCHEMA = object({
  rule: text({ max: 200 }),
  category: oneOf([
    "token",
    "fit",
    "overlap",
    "alignment",
    "target",
    "state",
    "focus",
    "accessibility",
    "contrast",
    "mirroring",
    "window",
    "family",
    "motion",
  ]),
  severity: oneOf(["error", "warning"]),
  path: text({ max: 4_000 }),
  message: text({ max: 4_000 }),
  hint: text({ max: 4_000 }),
  variant: text({ max: 200 }),
  target: text({ max: 1_000 }),
});

/**
 * The part of a JSON report a comparison reads: its findings and how many targets it drew.
 */
export const FINDINGS_SCHEMA = object({
  findings: list(FINDING_SCHEMA, { max: 1_000_000 }),
  targets: number({ min: 0, max: 1_000_000, whole: true }),
});
