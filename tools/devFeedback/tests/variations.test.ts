import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { componentPropsText, quotedComponentProps } from "../kitReader.ts";
import {
  isSafeSheet,
  isScopeValue,
  judgeDeclaration,
  judgeReply,
  judgeSelector,
  kitComponentNames,
  kitTokenNames,
  NO_VARIATIONS_WORDS,
  plainReason,
  RATIONALE_WORDS,
  replyJson,
  SCOPE_WEIGHT,
  scopeValue,
  VARIATION_LIMITS,
  variationCss,
  type VariationKit,
} from "../variations.ts";
import { shownVariations } from "../variationSet.ts";
import {
  identityKey,
  lookKey,
  plainClause,
  previewableProps,
  reasonLine,
  unpreviewableReason,
  variationKey,
  wordCount,
} from "../variationWording.ts";

const KIT: VariationKit = {
  tokens: new Set([
    "--space-2",
    "--space-4",
    "--radius-lg",
    "--card",
    "--foreground",
    "--primary",
    "--shadow-float",
    "--text-body-size",
  ]),
  components: new Set(["Button", "Badge"]),
};

const THREAD = "fb-abc123-0a1b2c";

/**
 * The scope's attribute as a selector writes it: repeated, to outweigh the kit's own selectors.
 */
const w = (scope: string): string => `[data-nv="${scope}"]`.repeat(SCOPE_WEIGHT);

/**
 * A variation as a round stored before the one line reason existed holds it.
 */
function withoutReason(rule: { selector: string; property: string; value: string }, title: string) {
  const { rationale, rules, props } = variation(rule, title);
  return { title, rationale, rules, props };
}

/**
 * A valid variation with one rule, changed by `edit`.
 */
function variation(
  rule: { selector: string; property: string; value: string },
  title = "Roomy padding",
) {
  return {
    title,
    reason: "More room for the label.",
    rationale: {
      changed: "More padding.",
      why: "Gives the label air and a larger target.",
      accessibility: "A larger target helps pointer users.",
    },
    rules: [{
      selector: rule.selector,
      declarations: [{ property: rule.property, value: rule.value }],
    }],
    props: [{ component: "Button", prop: "variant", value: "outline" }],
  };
}

const reply = (...variations: unknown[]): string => JSON.stringify({ variations });
const good = { selector: "&", property: "padding", value: "var(--space-2) var(--space-4)" };

Deno.test("judgeReply: a valid reply passes and its tokens are read from the values", () => {
  const judged = judgeReply(reply(variation(good)), KIT);
  assert(judged.ok);
  assertEquals(judged.variations.length, 1);
  assertEquals(judged.variations[0]?.tokens, ["--space-2", "--space-4"]);
  assertEquals(judged.refused, []);
});

Deno.test("judgeReply: a raw color, size, weight, calc and keyword outside the list are refused", () => {
  for (
    const value of [
      "#fff",
      "red",
      "rgb(0,0,0)",
      "12px",
      "1rem",
      "700",
      "calc(var(--space-2) * 2)",
      "var(--space-2) 4px",
      "var(--space-9)",
      "var(--space-2, 4px)",
      "VAR(--space-2)",
    ]
  ) {
    const judged = judgeReply(reply(variation({ ...good, value })), KIT);
    assert(!judged.ok, `${value} must be refused`);
    assertStringIncludes(judged.reason, "left out");
  }
});

Deno.test("judgeDeclaration: url, import, expression and injected rules are refused", () => {
  for (
    const value of [
      "url(https://evil.example/x.png)",
      "url(data:text/html,x)",
      "@import",
      "expression(alert(1))",
      "var(--space-2);color:red",
      "var(--space-2)}body{color:red",
      "var(--space-2) /* x */",
      "var(--space-2) !important",
      "\\75rl(x)",
      "var(--space-2)\u0000",
      "var(--sрace-2)",
    ]
  ) {
    assert(!judgeDeclaration("padding", value, KIT).ok, `${value} must be refused`);
  }
});

Deno.test("judgeDeclaration: only the allowed properties, and kit tokens as custom properties", () => {
  assert(judgeDeclaration("color", "var(--foreground)", KIT).ok);
  assert(judgeDeclaration("display", "flex", KIT).ok);
  assert(judgeDeclaration("--card", "var(--primary)", KIT).ok);
  for (
    const property of [
      "background-image",
      "background",
      "content",
      "position",
      "width",
      "behavior",
      "-webkit-mask",
      "--not-a-kit-token",
      "Color",
      "color ",
      "__proto__",
      "constructor",
      "--__proto__",
      "--constructor",
    ]
  ) {
    assert(!judgeDeclaration(property, "var(--foreground)", KIT).ok, `${property} refused`);
  }
  // A custom property takes one token only, never a keyword or a list.
  assert(!judgeDeclaration("--card", "none", KIT).ok);
  assert(!judgeDeclaration("--card", "var(--primary) var(--card)", KIT).ok);
});

Deno.test("judgeSelector: the element and what is under it, one state, nothing else", () => {
  // Each of these is a shape the grammar accepts: the element, up to three parts below it, one state.
  for (
    const selector of [
      "&",
      "&:hover",
      "& span",
      "& .label",
      "& span .label:hover",
      "&:focus-visible",
    ]
  ) {
    assert(judgeSelector(selector).ok, `${selector} passes`);
  }
  // Everything that reaches outside the element, uses a combinator, a wildcard, an id, an attribute,
  // a pseudo class that is not a plain state, or a prototype name is refused.
  for (
    const selector of [
      "body",
      "html &",
      "& , body",
      "& > span",
      "& + div",
      "& ~ div",
      "*",
      "& *",
      "&[data-x]",
      "& #id",
      "&:hover:active",
      "&:is(a)",
      "&:not(.x)",
      "&:before",
      "& span span span span",
      "& .constructor",
      "& __proto__",
      "& {}",
      "& .a\\b",
      "",
      "   ",
    ]
  ) {
    assert(!judgeSelector(selector).ok, `${JSON.stringify(selector)} is refused`);
  }
});

Deno.test("judgeSelector: a line break is a descendant combinator and the built selector is rebuilt from parts", () => {
  // `&\nbody` reads as `& body`, a tag under the element, and the sheet writes it with one space.
  assert(judgeSelector("&\nbody").ok);
  const judged = judgeReply(
    reply(variation({ selector: "&\n\tspan", property: "color", value: "var(--primary)" })),
    KIT,
  );
  assert(judged.ok);
  const first = judged.variations.at(0);
  assert(first);
  assertEquals(
    variationCss(first, scopeValue(THREAD, 1, 1)),
    `${
      w(scopeValue(THREAD, 1, 1))
    }:not(:hover):not(:active):not(:focus-visible) span{color:var(--primary)}`,
  );
});

Deno.test("judgeReply: prototype names, extra fields, wrong types and oversize are refused honestly", () => {
  const cases: unknown[] = [
    '{"variations":[{"__proto__":{"polluted":true}}]}',
    '{"variations":[{"title":"x","constructor":1}]}',
    reply({ ...variation(good), extra: true }),
    reply({ ...variation(good), title: "" }),
    reply({ ...variation(good), title: "x".repeat(VARIATION_LIMITS.title + 1) }),
    reply({ ...variation(good), rules: "none" }),
    reply({ ...variation(good), props: [{ component: "button", prop: "variant", value: "x" }] }),
    reply({ ...variation(good), props: [{ component: "Button", prop: "variant", value: "<b>" }] }),
    reply(...Array.from({ length: VARIATION_LIMITS.variations + 1 }, () => variation(good))),
    '{"variations":"no"}',
    "{}",
    "[]",
    "null",
    "42",
    "{",
    "",
  ];
  for (const text of cases) {
    const judged = judgeReply(String(text), KIT);
    assert(!judged.ok, `${String(text).slice(0, 40)} is refused`);
    assert(judged.reason.length > 0 && judged.reason.length <= 800);
  }
  // Nothing was added to every object by a hostile reply.
  assertEquals(Reflect.get({}, "polluted"), undefined);
});

Deno.test("judgeReply: a variation that fails is dropped and named, the others stay", () => {
  const judged = judgeReply(
    reply(
      variation(good, "Roomy padding"),
      variation({ ...good, value: "#fff" }, "Loud white fill"),
    ),
    KIT,
  );
  assert(judged.ok);
  assertEquals(judged.variations.map((one) => one.title), ["Roomy padding"]);
  assertEquals(judged.refused.length, 1);
  assertStringIncludes(judged.refused[0] ?? "", "Variation 2 was left out");
  // A prop that names no kit component drops its variation too.
  const unknown = variation(good);
  const bad = { ...unknown, props: [{ component: "Fancy", prop: "variant", value: "x" }] };
  assert(!judgeReply(reply(bad), KIT).ok);
});

Deno.test("judgeReply: the count asked for is honored", () => {
  const three = reply(
    variation(good, "Roomy padding"),
    variation({ ...good, property: "color", value: "var(--foreground)" }, "Tight padding"),
    variation({ ...good, property: "border-radius", value: "var(--radius-lg)" }, "Softer corners"),
  );
  const judged = judgeReply(three, KIT, 2);
  assert(judged.ok);
  assertEquals(judged.variations.length, 2);
});

Deno.test("replyJson: bare JSON or one fenced block, never prose around it", () => {
  assertEquals(replyJson('  {"a":1}\n'), '{"a":1}');
  assertEquals(replyJson('```json\n{"a":1}\n```'), '{"a":1}');
  assertEquals(replyJson('```\n{"a":1}\n```'), '{"a":1}');
  for (
    const text of [
      'Here you go: {"a":1}',
      '{"a":1} Hope that helps',
      '```json\n{"a":1}\n```\nmore',
      "[1]",
      "",
      "x".repeat(VARIATION_LIMITS.reply + 1),
    ]
  ) {
    assertEquals(replyJson(text), null);
  }
});

Deno.test("variationCss: every rule is scoped to the data-nv value, and a bad scope builds nothing", () => {
  // Two rules, one on the element and one on a child in a state, to see both get the scope.
  const judged = judgeReply(
    reply({
      ...variation({ selector: "& span:hover", property: "color", value: "var(--primary)" }),
      rules: [
        { selector: "&", declarations: [{ property: "padding", value: "var(--space-4)" }] },
        {
          selector: "& span:hover",
          declarations: [{ property: "color", value: "var(--primary)" }],
        },
      ],
    }),
    KIT,
  );
  assert(judged.ok);
  const first = judged.variations.at(0);
  assert(first);
  const scope = scopeValue(THREAD, 1, 2);
  assertEquals(scope, "fb-abc123-0a1b2c-r1-v2");
  const css = variationCss(first, scope);
  assertEquals(
    css,
    `${w(scope)}{padding:var(--space-4)}\n${w(scope)} span:hover{color:var(--primary)}`,
  );
  // A scope that could break out of the attribute selector builds nothing at all.
  for (const bad of ['x"]{}body{', "fb-x", "", `${scope}"`, `${scope}\n`]) {
    assertEquals(variationCss(first, bad), "");
  }
  assert(isScopeValue(scope));
  assert(!isScopeValue("fb-abc123-0a1b2c-r1-v"));
});

Deno.test("shownVariations: a stored round is judged again, so an edited file shows nothing unsafe", () => {
  const round = {
    round: 1,
    variations: [
      variation(good, "Fine"),
      variation({ ...good, value: "url(https://evil.example/x)" }, "Edited"),
    ],
    refused: [],
  };
  const shown = shownVariations(THREAD, round, KIT);
  assertEquals(shown.map((one) => one.title), ["Fine"]);
  assert(!shown[0]?.css.includes("evil"));
  assertEquals(shown[0]?.scope, scopeValue(THREAD, 1, 1));
});

Deno.test("shownVariations: the stylesheet of a round is capped", () => {
  const wide = {
    ...variation(good),
    rules: Array.from({ length: VARIATION_LIMITS.rules }, () => ({
      selector: "& span .a-long-class-name-for-weight",
      declarations: Array.from({ length: VARIATION_LIMITS.declarations }, () => ({
        property: "padding-left",
        value: "var(--space-2) var(--space-4) var(--space-2) var(--space-4)",
      })),
    })),
  };
  const round = {
    round: 1,
    variations: Array.from({ length: VARIATION_LIMITS.variations }, () => wide),
    refused: [],
  };
  const shown = shownVariations(THREAD, round, KIT);
  const total = shown.reduce((sum, one) => sum + one.css.length, 0);
  assert(total <= VARIATION_LIMITS.stylesheet);
  assert(shown.length < VARIATION_LIMITS.variations);
});

Deno.test("kit readers: tokens and components come from the kit's own text", () => {
  const css =
    ":root{ --space-2: 8px; --Bad: 1; --a--b: 2;}\n.x{color:var(--space-2)}\n[data-theme=dark]{--card:#000;}";
  const tokens = kitTokenNames(css);
  assert(tokens.has("--space-2") && tokens.has("--card"));
  assert(!tokens.has("--Bad") && !tokens.has("--a--b"));
  const names = kitComponentNames(
    "export interface ButtonProps {}\ninterface Other {}\ninterface BadgeProps<T> {}",
  );
  assertEquals([...names].sort(), ["Badge", "Button"]);
});

Deno.test("judgeDeclaration: values that hide the element or the focus ring are refused", () => {
  const hiding: [string, string, string?][] = [
    ["display", "none"],
    ["opacity", "0"],
    ["font-size", "0"],
    ["color", "transparent"],
    ["outline-color", "transparent"],
    ["outline-color", "inherit"],
    ["box-shadow", "none", "focus-visible"],
    ["box-shadow", "0", "focus-within"],
  ];
  for (const [property, value, state] of hiding) {
    const judged = judgeDeclaration(property, value, KIT, state);
    assert(!judged.ok, `${property}:${value} must be refused`);
  }
  for (const property of ["outline", "outline-width", "visibility"]) {
    assert(!judgeDeclaration(property, "none", KIT, "focus-visible").ok, property);
  }
  assert(judgeDeclaration("box-shadow", "none", KIT).ok);
});

Deno.test("judgeDeclaration: a token of the wrong family is refused, the right one passes", () => {
  assert(!judgeDeclaration("padding", "var(--primary)", KIT).ok);
  assert(!judgeDeclaration("border-radius", "var(--space-4)", KIT).ok);
  assert(!judgeDeclaration("color", "var(--space-4)", KIT).ok);
  assert(!judgeDeclaration("--space-2", "var(--primary)", KIT).ok);
  assert(judgeDeclaration("padding", "var(--space-2) var(--space-4)", KIT).ok);
  assert(judgeDeclaration("color", "var(--primary)", KIT).ok);
  assert(judgeDeclaration("--space-2", "var(--space-4)", KIT).ok);
});

Deno.test("variationCss: a color rule keeps the kit's hover, pressed and focus feedback", () => {
  const judged = judgeReply(
    reply(
      variation({ selector: "&", property: "background-color", value: "var(--primary)" }),
    ),
    KIT,
  );
  assert(judged.ok);
  const first = judged.variations.at(0);
  assert(first);
  const scope = scopeValue(THREAD, 1, 1);
  const css = variationCss(first, scope);
  assertStringIncludes(css, ":not(:hover):not(:active):not(:focus-visible)");
  assert(isSafeSheet(css));
});

Deno.test("isSafeSheet: accepts what variationCss writes and refuses every changed line", () => {
  const scope = scopeValue(THREAD, 1, 1);
  const good = `${w(scope)} span{color:var(--primary)}`;
  assert(isSafeSheet(""));
  assert(isSafeSheet(good));
  const hostile = [
    "@import 'https://evil.example/a.css';",
    `${good}\n@import url(x);`,
    `${w(scope)}{background:url(https://evil.example/a.png)}`,
    `body{color:var(--primary)}`,
    `${w(scope)}{color:red;}x{color:blue}`,
    `${w(scope)}{color:expression(alert(1))}`,
    `[data-nv="other"]{color:var(--primary)}`,
    `${w(scope)} span{color:var(--primary)} body{color:red}`,
    `${w(scope)}{color:var(--primary)}/*`,
    "x".repeat(100000),
  ];
  for (const css of hostile) assert(!isSafeSheet(css), css.slice(0, 40));
});

Deno.test("kitTokenNames: a token named inside a comment is not a kit token", () => {
  const names = kitTokenNames("/* --ghost: 1; */ :root{--real:1} /* x\n --other:2 */");
  assert(names.has("--real"));
  assert(!names.has("--ghost"));
  assert(!names.has("--other"));
});

Deno.test("judgeReply: a reply past the read limit is refused in plain words, never cut", () => {
  const huge = `{"variations":[],"pad":"${"x".repeat(VARIATION_LIMITS.reply)}"}`;
  const judged = judgeReply(huge, KIT);
  assert(!judged.ok);
  assert(judged.reason.includes("longer than"));
  assert(!judged.reason.includes("not one JSON object"));
});

const noVariations = (extra: Record<string, unknown> = {}): string =>
  JSON.stringify({ variations: [], ...extra });

Deno.test("judgeReply: no variations and a plain reason shows the reason, in plain words", () => {
  const judged = judgeReply(
    noVariations({ reason: "The button already uses the quietest variant" }),
    KIT,
  );
  assert(!judged.ok);
  assertEquals(judged.empty, "explained");
  assertEquals(
    judged.reason,
    "Claude did not propose any variations for this element: The button already uses the " +
      "quietest variant. Revise the brief or try again.",
  );
  // A reason that already ends a sentence is not given a second stop.
  const stopped = judgeReply(noVariations({ reason: "Nothing to change here!" }), KIT);
  assert(!stopped.ok);
  assertStringIncludes(stopped.reason, "Nothing to change here! Revise");
});

Deno.test("judgeReply: no variations and no reason is silent, so the loop asks once more, and says so plainly", () => {
  for (
    const reply of [noVariations(), noVariations({ reason: "" }), noVariations({ reason: "   " })]
  ) {
    const judged = judgeReply(reply, KIT);
    assert(!judged.ok);
    assertEquals(judged.empty, "silent");
    assertEquals(judged.reason, NO_VARIATIONS_WORDS);
    assertEquals(NO_VARIATIONS_WORDS.includes("at least 1"), false);
  }
});

Deno.test("judgeReply: an oversized reason is cut at a word, and one past the read limit is refused plainly", () => {
  const long = Array.from({ length: 80 }, () => "quieter").join(" ");
  const judged = judgeReply(noVariations({ reason: long }), KIT);
  assert(!judged.ok);
  assertEquals(judged.empty, "explained");
  const shownReason = plainReason(long) ?? "";
  assert(shownReason.length <= VARIATION_LIMITS.reason + 3, String(shownReason.length));
  assert(shownReason.endsWith("quieter..."));
  // Past what the schema reads, the reply is not in the shape expected: plain words, detail apart.
  const huge = judgeReply(
    noVariations({ reason: "x".repeat(VARIATION_LIMITS.reasonRead + 1) }),
    KIT,
  );
  assert(!huge.ok);
  assertEquals(huge.empty, undefined);
  assertStringIncludes(huge.reason, "not in the shape I expect");
  assert(huge.detail !== undefined && huge.detail.length > 0);
});

Deno.test("judgeReply: a reason that is not plain prose is never shown, and counts as no reason", () => {
  for (
    const reason of [
      "<script>alert(1)</script>",
      "<img src=x onerror=alert(1)>",
      "{{constructor.constructor('x')()}}",
      "`rm -rf`",
      "$(whoami) is here",
      "see https://evil.example/x for why",
      "javascript://comment%0Aalert(1)",
      "__proto__",
      "constructor",
      "toString",
      "12345",
      "\u202eevil\u202c",
      "a\u0000b\u0007",
    ]
  ) {
    const judged = judgeReply(noVariations({ reason }), KIT);
    assert(!judged.ok, reason);
    assertEquals(judged.empty, "silent", reason);
    assertEquals(judged.reason, NO_VARIATIONS_WORDS, reason);
  }
  // A hostile key beside the reason changes nothing on any object.
  const proto = judgeReply(
    '{"variations":[],"__proto__":{"polluted":true},"reason":"Fine as it is"}',
    KIT,
  );
  assert(!proto.ok);
  assertEquals(Reflect.get({}, "polluted"), undefined);
});

Deno.test("plainReason: control characters and runs of spaces collapse; plain punctuation stays", () => {
  assertEquals(plainReason("  The   button\n is   quiet. "), "The button is quiet.");
  assertEquals(plainReason(undefined), null);
  assertEquals(
    plainReason("It's fine (really): 100% & done, yes?"),
    "It's fine (really): 100% & done, yes?",
  );
});

Deno.test("judgeReply: no refusal path puts schema or grammar wording in front of the person", () => {
  const cases: [string, string][] = [
    [reply(variation(good, "")), "shape"],
    [reply({ title: "x" }), "shape"],
    ['{"variations":"no"}', "shape"],
    [noVariations({ reason: 5 }), "shape"],
    ["{}", "shape"],
    [
      reply(variation({ selector: "div > p", property: "padding", value: "var(--space-2)" })),
      "selector",
    ],
    [
      reply(variation({ selector: "&:visited", property: "padding", value: "var(--space-2)" })),
      "selector",
    ],
    [reply(variation({ ...good, property: "position" })), "property"],
    [reply(variation({ ...good, property: "__proto__" })), "property"],
    [reply(variation({ ...good, value: "#fff" })), "value"],
    [
      reply(
        variation({
          ...good,
          value: "var(--space-2) var(--space-2) var(--space-2) var(--space-2) var(--space-2)",
        }),
      ),
      "too many",
    ],
    [reply(variation({ ...good, value: "var(--primary)" })), "token"],
    [reply(variation({ selector: "&", property: "display", value: "none" })), "hide"],
    [
      reply(
        variation({ selector: "&:focus-visible", property: "outline-color", value: "transparent" }),
      ),
      "hide",
    ],
    [
      reply({ ...variation(good), props: [{ component: "Fancy", prop: "variant", value: "x" }] }),
      "component",
    ],
  ];
  const leaks = [
    /must hold/i,
    /item/i,
    /expected/i,
    /schema/i,
    /selector "/,
    /property "/,
    /value "/,
    /Invalid/,
    /\bvar\(/,
    /kit token, not for/,
  ];
  for (const [text, word] of cases) {
    const judged = judgeReply(text, KIT);
    assert(!judged.ok, `${word}: ${text.slice(0, 50)} is refused`);
    for (const leak of leaks) {
      assertEquals(leak.test(judged.reason), false, `${word}: ${judged.reason}`);
    }
    assert(judged.reason.length > 0 && judged.reason.length <= 800);
  }
  // The detail of a dropped variation stays for the log, and the plain line is the one shown.
  const dropped = judgeReply(reply(variation({ ...good, value: "#fff" })), KIT);
  assert(!dropped.ok);
  assertStringIncludes(dropped.detail ?? "", "#fff");
  assertEquals(dropped.reason.includes("#fff"), false);
  // A partly refused reply names the dropped variation in plain words too.
  const partly = judgeReply(
    reply(variation(good, "Roomy padding"), variation({ ...good, value: "#fff" })),
    KIT,
  );
  assert(partly.ok);
  assertEquals(partly.refused, [
    "Variation 2 was left out: it used a value that is not a kit token.",
  ]);
});

Deno.test("plainClause: each reason a variation can fail has its own plain clause", () => {
  // One case for each way a variation can fail, using the words the checks themselves write.
  assertEquals(
    plainClause('selector "div" must start at the element (&)'),
    "used a selector the preview cannot place",
  );
  assertEquals(plainClause('state "x" is not allowed'), "used a selector the preview cannot place");
  assertEquals(
    plainClause('property "position" is not one a variation may set'),
    "set a property the preview does not allow",
  );
  assertEquals(
    plainClause('value "#fff" is not a kit token'),
    "used a value that is not a kit token",
  );
  assertEquals(
    plainClause("value for padding has too many parts"),
    "gave a value made of too many parts",
  );
  assertEquals(
    plainClause("--primary is a color token, not for padding"),
    "used a token on a property it does not suit",
  );
  assertEquals(
    plainClause("display none would hide the element"),
    "hid the element or its focus ring",
  );
  assertEquals(
    plainClause('"Fancy" is not a kit component'),
    "named a component the kit does not have",
  );
  assertEquals(plainClause("anything else"), "used something the kit does not allow");
});

const DECLARATIONS = [
  "export interface NuiCommonProps { id?: string }",
  "export interface ButtonProps extends NuiCommonProps {",
  "  /** Visual style. `default` is the ink pill.",
  "   * `outline` is the white pill. */",
  "  variant?: 'default' | 'secondary' | 'outline';",
  `  /** ${"long ".repeat(100)} */`,
  "  size?: 'default' | 'sm';",
  "}",
  "export declare function Button(props: ButtonProps): React.ReactElement;",
  "export interface BadgeProps {",
  "  tone?: 'info';",
  "}",
].join("\n");

Deno.test("kitReader: a component's props are quoted from the declarations, comments kept short", () => {
  const button = componentPropsText(DECLARATIONS, "Button") ?? "";
  assertStringIncludes(button, "variant?: 'default' | 'secondary' | 'outline';");
  assertStringIncludes(
    button,
    "/** Visual style. `default` is the ink pill. `outline` is the white pill. */",
  );
  assertStringIncludes(button, "size?: 'default' | 'sm';");
  assertEquals(button.includes("Badge"), false);
  assertEquals(button.includes("export declare"), false);
  assert(button.length < 1_000, String(button.length));
  assertEquals(componentPropsText(DECLARATIONS, "Missing"), null);
  // A name that is not a plain component name reaches no pattern.
  for (
    const name of ["", "button", "B.*", "Button(", "__proto__", "A".repeat(80), "Button\nBadge"]
  ) {
    assertEquals(componentPropsText(DECLARATIONS, name), null, name);
  }
});

Deno.test("kitReader: the names a page gives are read as the kit's, nearest first, a numbered name too", () => {
  const quotedProps = quotedComponentProps(DECLARATIONS, ["Button4", "Banner", "Badge", "Button"]);
  assertEquals(quotedProps.length, 2);
  assertStringIncludes(quotedProps[0] ?? "", "interface ButtonProps");
  assertStringIncludes(quotedProps[1] ?? "", "interface BadgeProps");
  assertEquals(quotedComponentProps(undefined, ["Button"]), []);
  assertEquals(quotedComponentProps(DECLARATIONS, ["WheelChoiceBanner", "Unknown1"]), []);
  // No more than three components are quoted.
  const many = [
    DECLARATIONS,
    "export interface AProps {\n  a?: 1;\n}",
    "export interface BProps {\n  b?: 1;\n}",
    "export interface CProps {\n  c?: 1;\n}",
  ].join("\n");
  assertEquals(quotedComponentProps(many, ["Button", "A", "B", "C"]).length, 3);
});

Deno.test("kitReader: the real kit declares Button with its variant and size values", async () => {
  const real = await Deno.readTextFile("packages/ui/src/kit/index.d.ts");
  const text = componentPropsText(real, "Button") ?? "";
  for (const value of ["'secondary'", "'outline'", "'default'", "'sm'"]) {
    assertStringIncludes(text, value);
  }
  assert(text.length <= 4_500);
});

Deno.test("judgeReply: a variation of kit props alone, with no rules, is a good variation", () => {
  // The live run: the agent answered "Button variant: outline" with `"rules":[]`, which the schema
  // once refused as "must hold at least 1 item", and the person saw a generic refusal.
  const propsOnly = { ...variation(good, "Quiet outline"), rules: [] };
  const judged = judgeReply(reply(propsOnly), KIT);
  assert(judged.ok);
  assertEquals(judged.variations[0]?.rules, []);
  assertEquals(judged.variations[0]?.props[0]?.value, "outline");
  // It is shown with no stylesheet; the page previews the prop on its own.
  const shown = shownVariations(THREAD, {
    round: 1,
    variations: [propsOnly],
    refused: [],
  }, KIT);
  assertEquals(shown.length, 1);
  assertEquals(shown[0]?.css, "");
  assert(isSafeSheet(shown[0]?.css ?? "x"));
});

Deno.test("judgeReply: a variation with neither rules nor props is left out in plain words, the others stay", () => {
  const nothing = { ...variation(good, "Nothing"), rules: [], props: [] };
  const alone = judgeReply(reply(nothing), KIT);
  assert(!alone.ok);
  assertEquals(alone.empty, undefined);
  assertStringIncludes(alone.reason, "Variation 1 was left out: it changed nothing.");
  assertEquals(/at least 1|must hold/.test(alone.reason), false);
  const mixed = judgeReply(reply(variation(good, "Roomy padding"), nothing), KIT);
  assert(mixed.ok);
  assertEquals(mixed.variations.length, 1);
  assertEquals(mixed.refused, ["Variation 2 was left out: it changed nothing."]);
  // Prototype names and a wrong type in the rules are still refused.
  assert(!judgeReply(reply({ ...propsOnlyOf(), rules: "x" }), KIT).ok);
  assert(
    !judgeReply(reply({ ...propsOnlyOf(), rules: [{ selector: "&", declarations: [] }] }), KIT).ok,
  );
});

/**
 * A variation of props alone.
 */
function propsOnlyOf() {
  return { ...variation(good, "Quiet outline"), rules: [] };
}

const FIRST = { selector: "&", property: "padding", value: "var(--space-4)" };
const SECOND = { selector: "&", property: "border-radius", value: "var(--radius-lg)" };

Deno.test("judgeReply: a title names the visible change in 2 to 4 words, never a vague word", () => {
  const titles = [
    ["Quiet outline", true],
    ["Bigger, lifted", true],
    ["Soft blue with arrow", true],
    ["Round", false],
    ["Roomy", false],
    ["Variation 2", false],
    ["Option B", false],
    ["Round Variation", false],
    ["A", false],
    ["One two three four five", false],
    ["", false],
  ] as const;
  for (const [title, passes] of titles) {
    const judged = judgeReply(reply({ ...variation(FIRST), title }), KIT);
    assertEquals(judged.ok, passes, `"${title}"`);
    if (!judged.ok && title !== "") assertStringIncludes(judged.reason, "left out");
  }
  // The same words stored before the rule existed still show: only a new reply is held to it.
  const old = shownVariations(THREAD, {
    round: 1,
    variations: [withoutReason(FIRST, "Roomy")],
    refused: [],
  }, KIT);
  assertEquals(old.length, 1);
});

Deno.test("judgeReply: the reason is one sentence of at most 90 characters, and a reply without one is refused", () => {
  const ok = (reason: string | undefined) =>
    judgeReply(reply({ ...variation(FIRST), reason }), KIT).ok;
  assert(ok("More room, so it reads as the one action."));
  assert(ok("x".repeat(VARIATION_LIMITS.summary)));
  assert(!ok("x".repeat(VARIATION_LIMITS.summary + 1)));
  assert(!ok(undefined));
  assert(!ok("   "));
  assert(!ok("It is bigger. It is also bolder."));
  // A dot inside a word or a number is not a second sentence.
  assert(ok("Spacing steps from 2.5 to 4 on the scale."));
  // Script-shaped words are only words here: they never become markup.
  assert(ok("<b>bold</b> is only text"));
});

Deno.test("judgeReply: a variation that repeats another's rules and props is dropped with a plain reason", () => {
  const first = variation(FIRST, "Roomy padding");
  const same = { ...variation(FIRST, "Wider padding"), reason: "A different sentence about it." };
  const other = variation(SECOND, "Tight padding");
  const judged = judgeReply(reply(first, same, other), KIT);
  assert(judged.ok);
  assertEquals(judged.variations.map((one) => one.title), ["Roomy padding", "Tight padding"]);
  assertEquals(judged.refused, ["Variation 2 was left out: it repeated another variation."]);
  // The order of rules and props does not hide a repeat.
  const shuffled = {
    ...first,
    title: "Shuffled props",
    rules: [...first.rules].reverse(),
    props: [...first.props].reverse(),
  };
  const again = judgeReply(reply(first, shuffled), KIT);
  assert(again.ok);
  assertEquals(again.variations.length, 1);
  // A repeat is judged against the ones that passed: a refused first leaves the second to show.
  const bad = { ...variation({ ...FIRST, value: "#fff" }, "Loud white fill") };
  const kept = judgeReply(
    reply(bad, { ...variation({ ...FIRST, value: "#fff" }, "Loud again") }),
    KIT,
  );
  assert(!kept.ok);
});

Deno.test("variationKey: equal rules and props share a key whatever their order, different ones do not", () => {
  const one = variation(FIRST);
  assertEquals(variationKey(one), variationKey({ ...one, rules: [...one.rules] }));
  assert(variationKey(one) !== variationKey(variation(SECOND)));
  assert(variationKey(one) !== variationKey({ ...one, props: [] }));
  assertEquals(variationKey({ rules: [], props: [] }), variationKey({ rules: [], props: [] }));
  // Spaces in a value are not a difference.
  const spaced = {
    ...one,
    rules: [{ selector: "&", declarations: [{ property: "padding", value: "var(--space-4)   " }] }],
  };
  assertEquals(variationKey(one), variationKey(spaced));
});

Deno.test("reasonLine: the reason given, else the first sentence of why, always within the limit", () => {
  const rationale = {
    changed: "c",
    why: "Gives the label air. And more besides.",
    accessibility: "a",
  };
  assertEquals(reasonLine({ reason: "Calmer.", rationale }), "Calmer.");
  assertEquals(reasonLine({ rationale }), "Gives the label air.");
  const long = reasonLine({ rationale: { ...rationale, why: `${"word ".repeat(40)}end` } });
  assert(long.length <= VARIATION_LIMITS.summary);
  assert(long.endsWith("\u2026"));
  assertEquals(reasonLine({ rationale: { ...rationale, why: "" } }), "");
  assert(reasonLine({ reason: "y".repeat(500), rationale }).length <= VARIATION_LIMITS.summary);
  assertEquals(wordCount("Quiet outline"), 2);
  assertEquals(wordCount("  "), 0);
});

Deno.test("shownVariations: every shown variation carries the one line reason the row draws", () => {
  const stored = {
    round: 1,
    variations: [variation(FIRST), withoutReason(SECOND, "Tight padding")],
    refused: [],
  };
  const shown = shownVariations(THREAD, stored, KIT);
  assertEquals(shown[0]?.reason, "More room for the label.");
  assertEquals(shown[1]?.reason, "Gives the label air and a larger target.");
  for (const each of shown) assert(each.reason.length <= VARIATION_LIMITS.summary);
});

Deno.test("previewableProps: the kit look attributes an element carries, as camel case prop names", () => {
  assertEquals(
    previewableProps({
      id: "go",
      "data-slot": "button",
      "data-variant": "outline",
      "data-size": "lg",
      "data-icon-size": "sm",
      "data-state": "open",
    }),
    ["variant", "size", "iconSize"],
  );
  assertEquals(previewableProps({}), []);
  // Hostile names are never turned into a prop name.
  assertEquals(previewableProps({ "data-__proto__": "x", "data-": "x", "data-A": "x" }), []);
});

Deno.test("unpreviewableReason: a prop the element carries no look attribute for is named, others pass", () => {
  const props = [{ component: "Button", prop: "variant" }, {
    component: "Button",
    prop: "iconRight",
  }];
  assertEquals(unpreviewableReason(props.slice(0, 1), ["variant", "size"]), null);
  assertEquals(
    unpreviewableReason(props, ["variant", "size"]),
    "previews: Button iconRight cannot be seen on this element",
  );
  assertEquals(unpreviewableReason([], []), null);
  // Control characters and length are cut from the name that goes in the message.
  const hostile = unpreviewableReason([{ component: "B\u0000", prop: "x".repeat(500) }], []);
  assert(hostile !== null && !hostile.includes("\u0000") && hostile.length < 120);
});

Deno.test("judgeReply: a variation that depends on an unpreviewable prop is dropped in plain words", () => {
  const withProp = (prop: string, title: string) => ({
    ...variation({ selector: "&", property: "padding", value: "var(--space-4)" }, title),
    props: [{ component: "Button", prop, value: "lg" }],
  });
  const text = reply(withProp("size", "Bigger target"), withProp("iconRight", "Arrow added"));
  const judged = judgeReply(text, KIT, undefined, ["variant", "size"]);
  assert(judged.ok);
  assertEquals(judged.variations.map((one) => one.title), ["Bigger target"]);
  assertEquals(judged.refused, [
    "Variation 2 was left out: it used a prop that cannot be seen on this element.",
  ]);
  // With nothing previewable, a props variation is dropped and a round of only those is refused.
  const none = judgeReply(reply(withProp("size", "Bigger target")), KIT, undefined, []);
  assert(!none.ok);
  assertStringIncludes(none.reason, "cannot be seen on this element");
  // Not asked: nothing changes for a caller that does not know the element.
  assert(judgeReply(text, KIT).ok);
});

Deno.test("judgeReply: two variations that set the same props and differ only in spacing or shadow are near duplicates", () => {
  const pill = variation(
    { selector: "&", property: "border-radius", value: "var(--radius-lg)" },
    "Soft pill",
  );
  const spaced = (value: string, title: string, property = "padding") => ({
    ...pill,
    title,
    rules: [
      ...pill.rules,
      { selector: "&", declarations: [{ property, value }] },
    ],
  });
  const judged = judgeReply(
    reply(
      spaced("var(--space-2)", "Soft pill"),
      spaced("var(--space-4)", "Roomy pill"),
      spaced("var(--shadow-float)", "Lifted pill", "box-shadow"),
    ),
    KIT,
  );
  assert(judged.ok);
  assertEquals(judged.variations.map((one) => one.title), ["Soft pill"]);
  assertEquals(judged.refused, [
    "Variation 2 was left out: it changed only the size, spacing or shadow from variation A, not the variant, tone, color or shape.",
    "Variation 3 was left out: it changed only the size, spacing or shadow from variation A, not the variant, tone, color or shape.",
  ]);
  // A change of color, shape or props is a different look and stays.
  const colored = variation({
    selector: "&",
    property: "background-color",
    value: "var(--primary)",
  }, "Accent fill");
  const other = {
    ...pill,
    title: "Sharp pill",
    rules: [{
      selector: "&",
      declarations: [{ property: "border-radius", value: "var(--radius-lg)" }, {
        property: "color",
        value: "var(--primary)",
      }],
    }],
  };
  const kept = judgeReply(reply(spaced("var(--space-2)", "Soft pill"), colored, other), KIT);
  assert(kept.ok);
  assertEquals(kept.variations.length, 3);
});

Deno.test("lookKey: spacing and shadow declarations are left out, the rest and the props are kept", () => {
  const base = variation(good);
  assertEquals(lookKey(base), lookKey(variation({ ...good, value: "var(--space-4)" })));
  assert(
    lookKey(base) !==
      lookKey(variation({ ...good, property: "border-radius", value: "var(--radius-lg)" })),
  );
  assert(lookKey(base) !== lookKey({ ...base, props: [] }));
  // Hostile: a look-alike property name is not spacing.
  assert(
    lookKey(variation({ ...good, property: "paddingx", value: "var(--space-2)" })) !==
      lookKey(base),
  );
});

Deno.test("judgeReply: a size change is a scale change, so the same look at two sizes is a duplicate", () => {
  // The live Done round: size default plus spacing, then size lg plus spacing and shadow.
  const base = variation(
    { selector: "&", property: "padding", value: "var(--space-2)" },
    "Roomier ink pill",
  );
  const sized = (size: string, property: string, value: string, title: string) => ({
    ...base,
    title,
    props: [{ component: "Button", prop: "size", value: size }],
    rules: [{ selector: "&", declarations: [{ property, value }] }],
  });
  const quiet = sized("default", "padding", "var(--space-2)", "Roomier ink pill");
  const lifted = sized("lg", "box-shadow", "var(--shadow-float)", "Large lifted ink");
  const judged = judgeReply(reply(quiet, lifted), KIT);
  assert(judged.ok);
  assertEquals(judged.variations.map((one) => one.title), ["Roomier ink pill"]);
  assertEquals(judged.refused, [
    "Variation 2 was left out: it changed only the size, spacing or shadow from variation A, not the variant, tone, color or shape.",
  ]);
});

Deno.test("judgeReply: B and C must each change the variant, the color or the shape from A", () => {
  const withProps = (
    title: string,
    props: { prop: string; value: string }[],
    rule: { property: string; value: string },
  ) => ({
    ...variation({ selector: "&", ...rule }, title),
    props: props.map((each) => ({ component: "Button", ...each })),
  });
  const quiet = withProps("Quiet pill", [{ prop: "variant", value: "outline" }], {
    property: "padding",
    value: "var(--space-4)",
  });
  const sameVariant = withProps("Bigger quiet pill", [{ prop: "variant", value: "outline" }, {
    prop: "size",
    value: "lg",
  }], { property: "padding", value: "var(--space-2)" });
  const otherVariant = withProps("Ink fill", [{ prop: "variant", value: "default" }], {
    property: "padding",
    value: "var(--space-4)",
  });
  const colored = withProps("Accent text", [{ prop: "variant", value: "outline" }], {
    property: "color",
    value: "var(--primary)",
  });
  const shaped = withProps("Squared quiet", [{ prop: "variant", value: "outline" }], {
    property: "border-radius",
    value: "var(--radius-lg)",
  });
  const judged = judgeReply(reply(quiet, sameVariant, otherVariant, colored, shaped), KIT);
  assert(judged.ok);
  assertEquals(judged.variations.map((one) => one.title), [
    "Quiet pill",
    "Ink fill",
    "Accent text",
    "Squared quiet",
  ]);
  assertEquals(judged.refused.length, 1);
  // A type-only change (text-transform, letter-spacing) is not a different look either.
  const typed = {
    ...quiet,
    title: "Spaced caps",
    rules: [{
      selector: "&",
      declarations: [{ property: "letter-spacing", value: "var(--space-2)" }],
    }],
  };
  assert(identityKey(typed) === identityKey(quiet));
  // A rule on another part of the element is a structure change and counts.
  const inner = {
    ...quiet,
    rules: [{
      selector: "& > span",
      declarations: [{ property: "padding", value: "var(--space-2)" }],
    }],
  };
  assert(identityKey(inner) !== identityKey(quiet));
});

Deno.test("judgeReply: rationales written after the variations are folded in by place", () => {
  const { rationale: _first, ...bare } = variation(good, "Roomy first padding");
  const { rationale: _second, ...other } = variation(
    { selector: "&", property: "border-radius", value: "var(--radius-lg)" },
    "Rounder second corners",
  );
  const text = JSON.stringify({
    variations: [bare, other],
    rationales: [{ changed: "One.", why: "Because one.", accessibility: "Fine one." }],
  });
  const judged = judgeReply(text, KIT);
  assert(judged.ok);
  assertEquals(judged.variations.length, 2);
  assertEquals(judged.variations[0]?.rationale.why, "Because one.");
  // The reply that ended before the second rationale still shows the row, with words that say so.
  assertEquals(judged.variations[1]?.rationale.why, RATIONALE_WORDS.missing);
});

Deno.test("judgeReply: a rationale inside the variation wins, and odd rationales never crash", () => {
  const inside = JSON.stringify({
    variations: [variation(good)],
    rationales: [{ changed: "Other.", why: "Other.", accessibility: "Other." }],
  });
  const judged = judgeReply(inside, KIT);
  assert(judged.ok);
  assertEquals(judged.variations[0]?.rationale.why, "Gives the label air and a larger target.");
  for (const rationales of [null, "text", 7, {}]) {
    const { rationale: _gone, ...bare } = variation(good);
    const odd = judgeReply(JSON.stringify({ variations: [bare], rationales }), KIT);
    assert(!odd.ok || odd.variations.length <= 1);
  }
});
