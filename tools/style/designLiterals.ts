/**
 * @module
 *
 * The literal colors and opacities that cannot be tokens, declared where the rules live (ADR-0506,
 * issue 1747). It is not an allowance file: each entry names a file, a rule, the exact number of
 * findings the file holds and the reason none of them can read a token, and the check keeps the
 * list honest. A file with more findings than declared is refused with all of them (a new literal
 * cannot hide among the old); a file with fewer is refused as a stale declaration, so the list only
 * shrinks. A value that can be a token is a token, so an entry is rare: a number the canvas draws
 * when no token can be read, a color written into a file outside Notorious, a mask whose color is
 * never seen.
 *
 * ```mermaid
 * flowchart LR
 *   FOUND["a file's findings of one rule"] --> ENTRY{"a declaration for that file and rule?"}
 *   ENTRY -->|"no"| KEEP["every finding stands"]
 *   ENTRY -->|"yes, same count"| DROP["declared: none stands"]
 *   ENTRY -->|"yes, more found"| KEEP
 *   ENTRY -->|"yes, fewer found"| STALE["one finding: lower the count"]
 * ```
 */
import type { RuleName, Violation } from "./rules.ts";

/**
 * One declaration: `count` findings of `rule` in `path`, and why none can be a token.
 */
export interface DeclaredLiterals {
  readonly path: string;
  readonly rule: RuleName;
  readonly count: number;
  readonly reason: string;
}

/**
 * The reason the canvas holds colors as numbers, shared by the entries that draw them.
 */
const CANVAS_NUMBERS =
  "The canvas draws in numbers, not CSS, and may import only the kit's motion entry point (engineering.md), so the value it draws with when a token cannot be read is held here.";

/**
 * Every declaration. Adding one needs a reason a reviewer accepts; removing one is the aim.
 */
export const DECLARED_LITERALS: readonly DeclaredLiterals[] = Object.freeze([
  {
    path: "packages/canvas/src/blockSprite/blockSprite.ts",
    rule: "token-colors",
    count: 1,
    reason: "An opaque mask fill: only its coverage is read, the color is never seen.",
  },
  {
    path: "packages/canvas/src/connectorStrokes.ts",
    rule: "token-colors",
    count: 1,
    reason: `The halo behind a line label when the board has no ground color. ${CANVAS_NUMBERS}`,
  },
  {
    path: "packages/canvas/src/linkTokens.ts",
    rule: "token-colors",
    count: 4,
    reason:
      `The video play button's fallback and the light fills of the three preview tones (the kit's tone tokens, compared with tokens.css by previewTones.test.ts). ${CANVAS_NUMBERS}`,
  },
  {
    path: "packages/canvas/src/linkTokens.ts",
    rule: "token-opacity",
    count: 1,
    reason: `The video play button's fallback alpha. ${CANVAS_NUMBERS}`,
  },
  {
    path: "packages/canvas/src/paperLift.ts",
    rule: "token-colors",
    count: 2,
    reason: "A shadow is measured by painting black on a scratch canvas that is never shown.",
  },
  {
    path: "packages/canvas/src/sceneThemeFallback.ts",
    rule: "token-colors",
    count: 6,
    reason:
      `The kit's light theme for a test, a story before the kit's styles arrive and a picture painted off the page; a test compares each with tokens.css. ${CANVAS_NUMBERS}`,
  },
  {
    path: "packages/canvas/src/sceneThemeFallback.ts",
    rule: "token-opacity",
    count: 4,
    reason:
      `The alphas of the same fallback theme, compared with tokens.css by a test. ${CANVAS_NUMBERS}`,
  },
  {
    path: "packages/canvas/src/selectionImage.ts",
    rule: "token-colors",
    count: 2,
    reason:
      "A picture of the selection painted on a white sheet for a file outside Notorious, where no page token exists.",
  },
  {
    path: "packages/plugin-drawings/src/strokeDefinition.ts",
    rule: "token-colors",
    count: 1,
    reason:
      "The ink an exported file draws a stroke in when its color follows the theme: a file outside Notorious has no tokens, and a test holds this to `foreground`.",
  },
  {
    path: "packages/plugin-stamps/src/stampDefinition.ts",
    rule: "token-colors",
    count: 7,
    reason:
      "The stamps' own identity colors, drawn on the canvas as numbers and written into exported pictures, the same in both themes.",
  },
]);

/**
 * `violations` of one file with the declared literals taken out, and a finding for a declaration
 * that no longer fits: the file holds fewer than it says, so the count is stale.
 */
export function withoutDeclared(
  path: string,
  violations: readonly Violation[],
  table: readonly DeclaredLiterals[] = DECLARED_LITERALS,
): Violation[] {
  const out: Violation[] = [];
  const rules = new Set(violations.map((violation) => violation.rule));
  for (const entry of table) {
    if (entry.path === path) rules.add(entry.rule);
  }
  for (const rule of rules) {
    const found = violations.filter((violation) => violation.rule === rule);
    const entry = table.find((each) => each.path === path && each.rule === rule);
    if (entry === undefined || found.length > entry.count) {
      out.push(...found);
    } else if (found.length < entry.count) {
      out.push({
        path,
        line: 0,
        rule,
        message:
          `the declaration in designLiterals.ts holds ${entry.count} but the file has ${found.length}; lower its count`,
      });
    }
  }
  return out;
}
