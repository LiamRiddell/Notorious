/**
 * @module
 * The hover of every kit button variant changes its fill (#3687). A variant whose hover fill
 * resolves to the same value as its fill at rest looks the same under the pointer, which the
 * interface check reports as a hover missing. The kit's own glass hover was that: its hover token
 * `glass-strong` is an alias of `glass`. This reads the kit sheet and every amendment, follows the
 * color tokens' aliases and fails when a variant's hover fill is its resting fill.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { COLOR_TOKENS } from "../src/colorTokens.ts";
import { KIT_AMENDMENTS_CSS } from "../module.ts";

const kitCss = await Deno.readTextFile(new URL("../src/kit/bundle.css", import.meta.url));

/**
 * The variants whose hover is a change of the fill. Ghost rests on no fill and link is a text with
 * an underline, so neither is held here.
 */
const FILLED_VARIANTS = ["default", "secondary", "outline", "glass", "assistant", "destructive"];

/**
 * One rule: its selectors and the declared value of the button fill, if it declares one (`--nui-button-bg`).
 */
interface FillRule {
  readonly selectors: readonly string[];
  readonly fill: string;
}

/**
 * The rules of a sheet that declare `--nui-button-bg`, in source order. Comments and at-rules
 * that nest rules are skipped.
 */
function fillRules(css: string): FillRule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: FillRule[] = [];
  for (const match of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const fill = /--nui-button-bg:\s*([^;]+);?/.exec(match[2] ?? "")?.[1];
    if (fill === undefined) continue;
    const selectors = (match[1] ?? "").split(",").map((part) => part.trim().replace(/\s+/g, " "));
    rules.push({ selectors, fill: fill.trim() });
  }
  return rules;
}

/**
 * The name a color token stands for once its aliases are followed.
 */
function canonicalToken(name: string): string {
  let current = name;
  for (let step = 0; step < 10; step++) {
    const value = Object.entries(COLOR_TOKENS).find(([key]) => key === current)?.[1];
    const alias = typeof value === "string" ? /^\{([a-z0-9-]+)\}$/.exec(value)?.[1] : undefined;
    if (alias === undefined) return current;
    current = alias;
  }
  return current;
}

/**
 * A fill with every `var(--token)` replaced by the token it ends in, so two spellings of one value
 * read the same.
 */
function canonicalFill(fill: string): string {
  return fill.replace(
    /var\(--([a-z0-9-]+)\)/g,
    (_all, name: string) => `{${canonicalToken(name)}}`,
  );
}

/**
 * The fill a variant takes at rest or under the pointer, in the sheets given, the last rule
 * winning as the amendments do.
 */
function fillOf(variant: string, state: "rest" | "hover", sheets: readonly string[]): string {
  const rest = `.nui-button[data-variant="${variant}"]`;
  let found = "";
  for (const sheet of sheets) {
    for (const rule of fillRules(sheet)) {
      const matches = rule.selectors.some((selector) => {
        const bare = selector.replace(/^:root /, "");
        return state === "rest" ? bare === rest : bare.startsWith(`${rest}:hover`);
      });
      if (matches) found = rule.fill;
    }
  }
  return found === "" ? "" : canonicalFill(found);
}

Deno.test("every filled kit button variant changes its fill under the pointer", () => {
  for (const variant of FILLED_VARIANTS) {
    const rest = fillOf(variant, "rest", [kitCss, KIT_AMENDMENTS_CSS]);
    const hover = fillOf(variant, "hover", [kitCss, KIT_AMENDMENTS_CSS]);
    assert(rest !== "" && hover !== "", `${variant} has a fill at rest and under the pointer`);
    assertNotEquals(hover, rest, `${variant} looks the same under the pointer as at rest`);
  }
});

Deno.test("the glass hover needs the amendment: the kit's own hover token is the resting one", () => {
  // The control for the test above: without the amendment glass reads the same hovered as at rest,
  // so the test would fail if the amendment were dropped.
  assertEquals(
    fillOf("glass", "hover", [kitCss]),
    fillOf("glass", "rest", [kitCss]),
    "the kit alone leaves glass unchanged under the pointer",
  );
  assertNotEquals(
    fillOf("glass", "hover", [kitCss, KIT_AMENDMENTS_CSS]),
    fillOf("glass", "rest", [kitCss, KIT_AMENDMENTS_CSS]),
  );
});

Deno.test("hostile spellings: an alias chain, a missing variant and an empty sheet", () => {
  assertEquals(canonicalToken("glass-strong"), canonicalToken("glass"));
  assertEquals(canonicalToken("no-such-token"), "no-such-token");
  assertEquals(canonicalToken("__proto__"), "__proto__");
  assertEquals(fillOf("no-such-variant", "hover", [kitCss]), "");
  assertEquals(fillOf("glass", "hover", [""]), "");
});
