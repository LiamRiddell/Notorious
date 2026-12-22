/**
 * @module
 *
 * Tests of the `token-scale` rule of the design specification section 6.1 (issue 1748). It takes
 * over the cases of `spacingGrid.test.ts` (an arbitrary pixel length, a fractional step) and the
 * literal guard of `layoutTokens.test.ts` (a size, layer or breakpoint written as a number), and
 * adds the whole Tailwind scale: spacing, size and inset classes, radius, shadow and blur steps,
 * border and ring widths. The token forms, `0`, `px`, `full`, `auto`, `screen`, percentages,
 * fractions and container queries pass. Hostile text: look-alike letters and digits, prototype
 * names, script-shaped text, versions, a huge number and oversized input.
 */
import { assertEquals, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { checkDesignScale, tokenForm } from "../style/designScale.ts";
import { checkRepository, REPOSITORY_ROOT } from "../style/main.ts";

const APP = "packages/app/src/panel.tsx";

/**
 * The classes the rule names in `text`, as written, in order.
 */
function named(text: string): string[] {
  return checkDesignScale(APP, text).map((violation) => violation.message.split(" is a")[0] ?? "");
}

Deno.test("token-scale: spacing, size and inset scale classes are refused with their token form", () => {
  const found = checkDesignScale(
    APP,
    `className="gap-2 px-3 top-16 w-64 max-w-56 -mt-1.5 hover:p-4 size-8"`,
  );
  assertEquals(found.map((violation) => violation.message.split(" is a")[0]), [
    "gap-2",
    "px-3",
    "top-16",
    "w-64",
    "max-w-56",
    "-mt-1.5",
    "p-4",
    "size-8",
  ]);
  assertStringIncludes(found[0]?.message ?? "", "gap-[var(--space-2)]");
  assertStringIncludes(found[2]?.message ?? "", "top-[var(--space-16)]");
  assertStringIncludes(found[3]?.message ?? "", "w-[calc(var(--space-unit)*64)]");
  assertStringIncludes(found[5]?.message ?? "", "-mt-[var(--space-1-5)]");
  assertEquals(tokenForm("", "gap", "2"), "gap-[var(--space-2)]");
  assertEquals(tokenForm("", "w", "2"), "w-[calc(var(--space-unit)*2)]");
  assertEquals(tokenForm("-", "mt", "7"), "-mt-[calc(var(--space-unit)*7)]");
});

Deno.test("token-scale: the token forms, zero, px, full, auto, screen, fractions and queries pass", () => {
  const accepted = [
    `className="gap-[var(--space-2)] w-[var(--menu-width)] p-[calc(var(--space-2)-1px)]"`,
    `className="p-0 m-0 top-0 inset-0 gap-0 w-0 h-px w-full h-screen m-auto w-auto"`,
    `className="w-1/2 top-1/2 h-[50%] w-[100%]"`,
    `className="grid @min-[52rem]:grid-cols-3 @container"`,
    `className="text-[10px] ring-[3px] border-[3px] opacity-50 leading-5 text-3.5 scale-1.5"`,
    `className="rounded-[var(--radius-island)] shadow-[var(--shadow-float)] z-[var(--z-toast)]"`,
    `className="border border-0 ring-0 shadow rounded-full z-auto blur-[var(--blur)]"`,
    `style={{ minmax: "minmax(var(--shortcut-column-width), 1fr)", zIndex: "var(--z-panel)" }}`,
  ];
  for (const text of accepted) assertEquals(named(text), [], text);
});

Deno.test("token-scale: a literal length is refused, on or off the 4 px grid", () => {
  assertEquals(
    named(`className="p-[5px] hover:-mt-[3px] md:focus:inset-x-[7px] h-[3px] gap-y-[14px]"`),
    ["p-[5px]", "-mt-[3px]", "inset-x-[7px]", "h-[3px]", "gap-y-[14px]"],
  );
  assertEquals(named(`"top-[-28px] max-w-[28rem] pt-[8vh] p-[4.5px] w-[320px] size-[18px]"`), [
    "top-[-28px]",
    "max-w-[28rem]",
    "pt-[8vh]",
    "p-[4.5px]",
    "w-[320px]",
    "size-[18px]",
  ]);
  assertEquals(named(`"ps-[1px] me-[9px] start-[13px] min-h-[22rem] basis-[10px]"`).length, 5);
});

Deno.test("token-scale: a fractional step is a scale class like any other", () => {
  assertEquals(
    named(`"px-0.5 py-1.5 gap-2.5 -top-1.5 hover:h-0.5 p-1.0 px-3.5 p-1.25 md:hover:-mt-2.25"`),
    [
      "px-0.5",
      "py-1.5",
      "gap-2.5",
      "-top-1.5",
      "h-0.5",
      "p-1.0",
      "px-3.5",
      "p-1.25",
      "-mt-2.25",
    ],
  );
  // A class with more after the number, a word that ends like a class and a version are not one.
  assertEquals(named(`"stop-3.5 mapping-1.25 p-3.5x p-3.5-2 p-3.5.2 version 1.2.3"`), []);
});

Deno.test("token-scale: shadow and blur steps, unnamed radii, layers and widths are refused", () => {
  // The kit names its radii for Tailwind (tailwindPage.ts): `rounded-lg` is `var(--radius-lg)`.
  assertEquals(
    named(`className="rounded-sm rounded-md rounded-lg rounded-xl rounded-2xl rounded-t-xl"`),
    [],
  );
  assertEquals(
    named(
      `className="rounded-3xl rounded-t-3xl shadow-md blur-sm z-20 -z-10 focus:z-50 border-2 ring-2 border-x-4"`,
    ),
    [
      "rounded-3xl",
      "rounded-t-3xl",
      "shadow-md",
      "blur-sm",
      "z-20",
      "-z-10",
      "z-50",
      "border-2",
      "ring-2",
      "border-x-4",
    ],
  );
  assertEquals(named(`className="z-0 z-30 z-50"`), ["z-0", "z-30", "z-50"]);
  assertEquals(named(`"z-[950] z-[-1]"`), ["z-[950]", "z-[-1]"]);
});

Deno.test("token-scale: a window breakpoint, a grid track and a layer in a style are refused", () => {
  assertEquals(named(`className="fixed min-[1152px]:grid-cols-4 max-[600px]:hidden"`), [
    "min-[1152px]",
    "max-[600px]",
  ]);
  assertEquals(named(`gridTemplateColumns: "repeat(auto-fill, minmax(360px, 1fr))"`), [
    "minmax(360px",
  ]);
  assertEquals(named(`style={{ zIndex: 20 }} ghost.style.zIndex = "50"`), [
    "zIndex: 20",
    `zIndex = "50`,
  ]);
  assertEquals(named(`Object.assign(style, { zIndex: "50", zIndex:-1 })`), [
    `zIndex: "50`,
    "zIndex:-1",
  ]);
  assertEquals(named(`"zIndexed: 20" myzIndex: 5 "zIndex"`), []);
});

Deno.test("token-scale: comments, look-alikes, prototype names and oversized input", async () => {
  // A class in a comment is not code, in .ts and in .tsx.
  assertEquals(checkDesignScale("packages/app/src/a.ts", "// the card pads px-4, not px-3.5."), []);
  assertEquals(checkDesignScale(APP, `/**\n * gap-2 and rounded-lg\n */\nconst x = 1;`), []);
  // A class inside a longer word is not a class.
  assertEquals(named(`className="tw-[280px] my-w-[3px] tz-40 fuzz-20 lazy-10"`), []);
  assertEquals(named(`"__proto__" "constructor" <script>w-[</script>`), []);
  // Cyrillic letters and full-width digits that read as a class are refused as the class.
  assertEquals(named(`"р-[5px]"`), ["p-[5px]"]);
  assertEquals(named(`"p-[５px] z-１０"`), ["p-[5px]", "z-10"]);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(named(`${word}:p-[5px]`), ["p-[5px]"], word);
      assertEquals(named(`p-[${word}px]`), [], word);
      assertEquals(named(`${word}:p-3.5`), ["p-3.5"], word);
      assertEquals(named(`p-${word}.5`), [], word);
    }
  });
  assertEquals(named(`<script>alert("p-[5px]")</script>`), ["p-[5px]"]);
  assertEquals(named(`p-[${"9".repeat(100_000)}px]`), []);
  assertEquals(named(`p-${"9".repeat(100_000)}.5`), []);
  assertEquals(named(" p-3.5".repeat(10_000)).length, 10_000);
  assertEquals(named(`${"a:".repeat(50_000)}p-3.5`).length, 1);
  assertEquals(named(" p-[5px]".repeat(10_000)).length, 10_000);
  assertEquals(named(""), []);
});

Deno.test("token-scale: the repository has no error finding of the scale rule", async () => {
  const found = (await checkRepository(REPOSITORY_ROOT)).filter((violation) =>
    violation.rule === "token-scale" && violation.severity !== "warning"
  );
  assertEquals(found, []);
});
