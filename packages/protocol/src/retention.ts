/**
 * @module
 * How long a vault keeps every single change (collaboration.md, "How long history is kept",
 * #352). The setting is the vault's, kept in its tree, so every device and every agent working
 * in the vault reads the same one. History older than it is thinned to checkpoints, never thrown
 * away; "forever" keeps every change.
 */

/**
 * Every retention choice, shortest first.
 */
export const RETENTION_CHOICES = ["7d", "30d", "90d", "forever"] as const;

/**
 * One retention choice.
 */
export type Retention = (typeof RETENTION_CHOICES)[number];

/**
 * The retention a vault has until someone sets one: long enough to find and undo an agent's
 * work from last month.
 */
export const DEFAULT_RETENTION: Retention = "30d";

/**
 * True when `value` is a retention choice.
 */
export function isRetention(value: unknown): value is Retention {
  return RETENTION_CHOICES.some((choice) => choice === value);
}

/**
 * How many days a retention choice keeps every change, or null for forever.
 */
export function retentionDays(retention: Retention): number | null {
  switch (retention) {
    case "7d":
      return 7;
    case "30d":
      return 30;
    case "90d":
      return 90;
    case "forever":
      return null;
  }
}
