/**
 * @module
 * The lengths, ratios and times a line's marks, its label and its flow are drawn with (#1831), read
 * from the kit's tokens with the rest of the scene's theme, so no painter of a line holds a number
 * of its own: the marks in the middle of a stretch (`connector-stretch-size`,
 * `connector-segment-length`), their edge (`stroke-hairline`), the label's chip
 * (`connector-label-width`, `space-1`, `space-0-5`, `radius-xs`, `text-caption-line`) and the flow
 * (`connector-flow-*`, `duration-flow`). A line's end handles take the block handles' own tokens.
 * The fallback is the light value of each token, which a test compares with
 * `packages/ui/tokens/tokens.css`.
 */
import { cssPixels, type SceneTheme } from "./sceneTheme.ts";

/**
 * What a line's painters read of the theme.
 */
export interface LineTokens {
  /**
   * How wide the dot in the middle of a stretch is, and the bar on an elbowed one, in screen
   * pixels: `connector-stretch-size`.
   */
  readonly stretchSize: number;
  /**
   * How long the bar on an elbowed line's stretch is, in screen pixels, without its round ends:
   * `connector-segment-length`.
   */
  readonly segmentLength: number;
  /**
   * The edge of those marks, in screen pixels: `stroke-hairline`.
   */
  readonly edge: number;
  /**
   * The widest a label is before it wraps, in board units: `connector-label-width`.
   */
  readonly labelWidth: number;
  /**
   * The room left and right of a label's text: `space-1`.
   */
  readonly labelPadX: number;
  /**
   * The room above and below a label's text: `space-0-5`.
   */
  readonly labelPadY: number;
  /**
   * The corners of a label's chip: `radius-xs`.
   */
  readonly labelRadius: number;
  /**
   * The height of one line of a label's text at its usual size: `text-caption-line`.
   */
  readonly labelLine: number;
  /**
   * How long a flow's dash is, in widths of its line: `connector-flow-on`.
   */
  readonly flowOn: number;
  /**
   * How long the gap between two dashes is, in widths of its line: `connector-flow-off`.
   */
  readonly flowOff: number;
  /**
   * How thick a flow's dash is, in widths of its line: `connector-flow-thickness`.
   */
  readonly flowThickness: number;
  /**
   * How long a dash takes to reach the place of the next, in milliseconds: `duration-flow`.
   */
  readonly flowPeriodMs: number;
}

/**
 * The light value of each token, used when a token cannot be read.
 */
export const FALLBACK_LINE_TOKENS: LineTokens = Object.freeze({
  stretchSize: 8,
  segmentLength: 12,
  edge: 1,
  labelWidth: 240,
  labelPadX: 4,
  labelPadY: 2,
  labelRadius: 4,
  labelLine: 20,
  flowOn: 2,
  flowOff: 5,
  flowThickness: 0.55,
  flowPeriodMs: 900,
});

/**
 * A line's tokens from the page's, each falling back on its own to its light value.
 */
export function readLineTokens(read: (token: string) => string): LineTokens {
  const fallback = FALLBACK_LINE_TOKENS;
  // The page hands a space token back as its `calc()`, so its base step is read instead.
  const spaceUnit = cssPixels(read("--space-unit"), fallback.labelPadX);
  return Object.freeze({
    stretchSize: cssPixels(read("--connector-stretch-size"), fallback.stretchSize),
    segmentLength: cssPixels(read("--connector-segment-length"), fallback.segmentLength),
    edge: cssPixels(read("--stroke-hairline"), fallback.edge),
    labelWidth: cssPixels(read("--connector-label-width"), fallback.labelWidth),
    labelPadX: spaceUnit,
    labelPadY: spaceUnit / 2,
    labelRadius: cssPixels(read("--radius-xs"), fallback.labelRadius),
    labelLine: cssPixels(read("--text-caption-line"), fallback.labelLine),
    flowOn: cssPixels(read("--connector-flow-on"), fallback.flowOn),
    flowOff: cssPixels(read("--connector-flow-off"), fallback.flowOff),
    flowThickness: cssPixels(read("--connector-flow-thickness"), fallback.flowThickness),
    flowPeriodMs: cssPixels(read("--duration-flow").replace("ms", ""), fallback.flowPeriodMs),
  });
}

/**
 * The line tokens of `theme`: the ones it read, or the light values for a theme made without them.
 */
export function lineTokensOf(theme: Pick<SceneTheme, "line">): LineTokens {
  return theme.line ?? FALLBACK_LINE_TOKENS;
}
