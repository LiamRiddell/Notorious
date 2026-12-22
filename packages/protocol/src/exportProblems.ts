/**
 * @module
 * The reasons an export's failure carries across the bridge (#1735, ADR-0321, ADR-0513), in its own
 * small module so the core and the page both read the one table.
 */
/**
 * The finer reasons an export's refusal carries across the bridge as its `problem` (#1735,
 * ADR-0321): the page says its own words for each by the catalog, never the core's English
 * message. Each is lower case letters and underscores, as every problem is.
 */
export const EXPORT_PROBLEMS = Object.freeze({
  /**
   * The person pressed Cancel and the export stopped before anything was written.
   */
  canceled: "canceled",
  /**
   * The drive has no room for the export.
   */
  noSpace: "no_space",
  /**
   * The window showing the board cannot paint it (no window follows the board).
   */
  noBoard: "no_board",
  /**
   * There is nothing in the chosen part to export.
   */
  missing: "missing",
  /**
   * The export is past what one file takes.
   */
  tooLarge: "too_large",
  /**
   * The options asked for cannot be exported together.
   */
  invalid: "invalid",
  /**
   * Another export is still running in this window.
   */
  rateLimited: "rate_limited",
});
