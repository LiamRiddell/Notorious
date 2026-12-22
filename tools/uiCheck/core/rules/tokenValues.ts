/**
 * @module
 * Values off the design system's scale (taxonomy class TOK, pitfall P1), judged on what the
 * browser computed rather than on the source, so a literal is caught however it was written: a
 * class, an inline style, a string of CSS, a calculation or a stale override. Each token check of
 * the configuration names the computed properties it governs and the token groups whose resolved
 * values it accepts; any other value is a finding that names the nearest token.
 */
import { colorDistance, describeColor, parseColor, type RgbaColor } from "../color.ts";
import { type ElementRecord, type PageSnapshot, pixelsOf, styleOf } from "../snapshot.ts";
import { type Finding, type FindingPlace, labelOf } from "../findings.ts";
import type { CheckConfiguration, TokenCheck } from "../config.ts";
import { checkedElements, isVisible, reportFor, type SnapshotRule } from "./rule.ts";

/**
 * A token's name and its resolved value.
 */
interface ResolvedToken {
  readonly name: string;
  readonly value: string;
}

/**
 * The layers of a computed box shadow, without the empty layers some frameworks put before their
 * own (`rgba(0, 0, 0, 0) 0px 0px 0px 0px`), each with its space folded.
 */
export function shadowLayers(shadow: string): string[] {
  const layers: string[] = [];
  let depth = 0, start = 0;
  for (let i = 0; i <= shadow.length; i++) {
    const character = shadow[i];
    if (character === "(") depth++;
    else if (character === ")") depth--;
    else if ((character === "," && depth === 0) || i === shadow.length) {
      layers.push(shadow.slice(start, i).replace(/\s+/g, " ").trim());
      start = i + 1;
    }
  }
  const empty = /^rgba\(0, 0, 0, 0\) 0px 0px 0px 0px$|^0px 0px 0px 0px rgba\(0, 0, 0, 0\)$/;
  return layers.filter((layer) => layer !== "" && layer !== "none" && !empty.test(layer));
}

/**
 * The tokens a check accepts, from the snapshot's resolved groups.
 */
function acceptedTokens(snapshot: PageSnapshot, check: TokenCheck): ResolvedToken[] {
  return check.groups.flatMap((group) => snapshot.tokens[group] ?? []);
}

/**
 * Whether a computed length is a token's, or an allowed value, or a pill radius.
 */
function lengthMatches(value: string, tokens: readonly ResolvedToken[]): boolean {
  const pixels = pixelsOf(value);
  if (pixels === null) return true;
  return tokens.some((token) => {
    const tokenPixels = pixelsOf(token.value);
    return tokenPixels !== null && Math.abs(Math.abs(pixels) - tokenPixels) < 0.05;
  });
}

/**
 * The token nearest a value, by the check's kind, for a hint; empty when none can be named.
 */
function nearestToken(value: string, tokens: readonly ResolvedToken[], kind: string): string {
  let best = "", bestDistance = Infinity;
  for (const token of tokens) {
    const distance = kind === "color"
      ? colorGap(parseColor(value), parseColor(token.value))
      : Math.abs(
        (pixelsOf(value) ?? Number(value)) - (pixelsOf(token.value) ?? Number(token.value)),
      );
    if (Number.isFinite(distance) && distance < bestDistance) {
      best = `${token.name} (${token.value})`;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * The distance between two colors, or infinity when either could not be read.
 */
function colorGap(left: RgbaColor | null, right: RgbaColor | null): number {
  return left === null || right === null ? Infinity : colorDistance(left, right);
}

/**
 * Whether a computed value is one the check accepts.
 */
export function valueMatches(
  value: string,
  check: TokenCheck,
  tokens: readonly ResolvedToken[],
): boolean {
  if (value === "" || check.allowed.includes(value)) return true;
  if ((check.allowedPatterns ?? []).some((pattern) => new RegExp(pattern).test(value))) return true;
  if (check.kind === "length") return lengthMatches(value, tokens);
  if (check.kind === "color") {
    const color = parseColor(value);
    return color === null || color.alpha === 0 ||
      tokens.some((token) => colorGap(color, parseColor(token.value)) <= 1);
  }
  if (check.kind === "shadow") {
    const accepted = new Set(tokens.flatMap((token) => shadowLayers(token.value)));
    return shadowLayers(value).every((layer) => accepted.has(layer));
  }
  const accepted = tokens.map((token) => token.value.trim());
  return accepted.includes(value.trim());
}

/**
 * The first property of an element that a check refuses, with its value, or null.
 */
function firstRefused(
  element: ElementRecord,
  check: TokenCheck,
  tokens: readonly ResolvedToken[],
): { property: string; value: string } | null {
  for (const property of check.properties) {
    const value = styleOf(element, property);
    if (!valueMatches(value, check, tokens)) return { property, value };
  }
  return null;
}

/**
 * Runs every token check of the configuration over a snapshot.
 */
function checkTokens(
  snapshot: PageSnapshot,
  place: FindingPlace,
  configuration: CheckConfiguration,
): Finding[] {
  const findings: Finding[] = [];
  for (const check of configuration.tokenChecks) {
    const tokens = acceptedTokens(snapshot, check);
    if (tokens.length === 0) continue;
    const rule = { id: check.rule, category: "token" as const, severity: "error" as const };
    for (const element of checkedElements(snapshot)) {
      // The design system's own parts carry its values; only what a surface adds is judged.
      if (!isVisible(element) || element.trusted) continue;
      const refused = firstRefused(element, check, tokens);
      if (refused === null) continue;
      const nearest = nearestToken(refused.value, tokens, check.kind);
      const shown = check.kind === "color"
        ? describeColor(parseColor(refused.value) ?? { red: 0, green: 0, blue: 0, alpha: 1 })
        : refused.value;
      findings.push(reportFor(rule, element, place, {
        message: `${labelOf(element)} has ${refused.property} ${shown}, which no token holds`,
        hint: nearest === "" ? "use a design token" : `use the token nearest it: ${nearest}`,
      }));
    }
  }
  return findings;
}

/**
 * A computed value off the design system's tokens. It reports under each token check's own rule
 * id (`token-spacing`, `token-color` and the rest).
 */
export const TOKEN_VALUES: SnapshotRule = {
  id: "token-values",
  category: "token",
  severity: "error",
  description: "A computed spacing, radius, shadow, layer or color that no token holds.",
  check: checkTokens,
};
