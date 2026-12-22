import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { canvasKindGuide } from "../canvasKinds.ts";
import { judgeVariation, type VariationKit } from "../variations.ts";
import { newRepeatMemory, rememberVariation, repeatRefusal } from "../variationWording.ts";

const KIT: VariationKit = {
  tokens: new Set([
    "--card-radius-board",
    "--link-title-size",
    "--text-body-size",
    "--radius-sticky",
    "--radius-lg",
    "--shadow-sticky",
    "--shadow-card",
    "--space-4",
  ]),
  components: new Set(["Button"]),
  canvasKind: "sticky",
};

const RATIONALE = { changed: "a", why: "b", accessibility: "none" };

/**
 * A variation with the given props and rules, as the agent's reply parses to.
 */
function variation(
  rules: { selector: string; declarations: { property: string; value: string }[] }[],
  props: { component: string; prop: string; value: string }[] = [],
) {
  return { title: "Softer corners", reason: "Rounder paper.", rationale: RATIONALE, props, rules };
}

Deno.test("canvas kinds: every known kind names its tokens and files, and a prototype word falls back safely", () => {
  assert(canvasKindGuide("sticky").tokens.includes("--radius-sticky"));
  assert(canvasKindGuide("linkCard").tokens.includes("--card-radius-board"));
  assert(canvasKindGuide("connector").tokens.includes("--connector"));
  for (const word of [...PROTOTYPE_WORDS, "", "unknownKind"]) {
    const guide = canvasKindGuide(word);
    assert(guide.tokens.length > 0 && guide.files.length > 0, word);
    assert(guide.tokens.every((token) => token.startsWith("--")));
  }
});

Deno.test("judgeVariation on a canvas block: a token on & passes, every other shape is refused in plain words", () => {
  const good = variation([{
    selector: "&",
    declarations: [{ property: "--radius-sticky", value: "var(--radius-lg)" }],
  }]);
  assert(judgeVariation(good, KIT).ok);
  const refused = [
    variation([{
      selector: "&",
      declarations: [{ property: "border-radius", value: "var(--radius-lg)" }],
    }]),
    variation([{
      selector: "&:hover",
      declarations: [{ property: "--radius-sticky", value: "var(--radius-lg)" }],
    }]),
    variation([{
      selector: "& > span",
      declarations: [{ property: "--radius-sticky", value: "var(--radius-lg)" }],
    }]),
    variation([], [{ component: "Button", prop: "variant", value: "outline" }]),
    variation([{
      selector: "&",
      declarations: [{ property: "--not-a-token", value: "var(--radius-lg)" }],
    }]),
    variation([{
      selector: "&",
      declarations: [{ property: "--radius-sticky", value: "var(--shadow-card)" }],
    }]),
  ];
  for (const each of refused) assert(!judgeVariation(each, KIT).ok, JSON.stringify(each));
  // The same shapes pass on an ordinary element, so only a canvas block is held to tokens.
  const plain: VariationKit = { tokens: KIT.tokens };
  assert(judgeVariation(refused[0] ?? good, plain).ok);
  assertEquals(judgeVariation(variation([]), KIT).ok, false);
});

Deno.test("judgeVariation on a canvas block: a token whose name does not say its family is read by the table, and only on a canvas block", () => {
  const card = (property: string, value: string) =>
    variation([{ selector: "&", declarations: [{ property, value }] }]);
  const linkKit: VariationKit = { ...KIT, canvasKind: "linkCard" };
  assert(judgeVariation(card("--card-radius-board", "var(--radius-lg)"), linkKit).ok);
  assert(judgeVariation(card("--link-title-size", "var(--text-body-size)"), linkKit).ok);
  // A radius token is still refused for a size, and an ordinary element reads the name only.
  assert(!judgeVariation(card("--card-radius-board", "var(--space-4)"), linkKit).ok);
  const plain: VariationKit = { tokens: KIT.tokens };
  assert(!judgeVariation(card("--card-radius-board", "var(--radius-lg)"), plain).ok);
});

Deno.test("repeatRefusal on a canvas block: two token variations differ unless they are exactly alike", () => {
  const tokens = (value: string) => ({
    props: [],
    rules: [{
      selector: "&",
      declarations: [{ property: "--connection-dot-size", value }],
    }],
  });
  const memory = newRepeatMemory();
  rememberVariation(tokens("var(--space-2)"), memory, true);
  // The page rules read no look in a token, so a different value is a different variation.
  assertEquals(repeatRefusal(tokens("var(--space-3)"), memory), null);
  assert(repeatRefusal(tokens("var(--space-2)"), memory) !== null);
});
