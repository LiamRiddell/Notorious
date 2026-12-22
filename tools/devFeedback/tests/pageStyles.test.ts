import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { shadowSheetText } from "../overlay/kit/pageStyles.ts";

Deno.test("shadowSheetText: a descendant of the root becomes a descendant of the host", () => {
  assertEquals(
    shadowSheetText(":root .nui-segmented-control__thumb { position: absolute; }"),
    ":host .nui-segmented-control__thumb { position: absolute; }",
  );
  assertEquals(
    shadowSheetText(":root > .x { top: 0; }").includes(":host"),
    false,
    "a child step is left",
  );
});

Deno.test("shadowSheetText: the motion guard holds on the host and a theme or mark reads the host's ancestors", () => {
  assertEquals(
    shadowSheetText(":root:not([data-reduced-motion]) .nui-x { transition: none; }"),
    ":host .nui-x { transition: none; }",
  );
  assertEquals(
    shadowSheetText(':root[data-theme="dark"] .nui-x { color: red; }'),
    ':host-context([data-theme="dark"]) .nui-x { color: red; }',
  );
  assertStringIncludes(
    shadowSheetText(":root[data-reduced-motion] :is(.a, .b) { transition: none; }"),
    ":host-context([data-reduced-motion]) :is(.a, .b)",
  );
});

Deno.test("shadowSheetText: tokens and other shapes are never redefined on the host", () => {
  // A token rule on the root would override the page's own values the host inherits, so it stays.
  for (
    const text of [
      ":root { --primary: red; }",
      ":root{--x:1}",
      ":root:not([data-x])[data-y] { --a: 1; }",
      ".a :root-like { }",
      "",
    ]
  ) {
    assertEquals(shadowSheetText(text), text);
  }
  // Hostile text is returned as text, whatever it holds.
  const hostile = "</style><script>alert(1)</script> :root .x { }";
  assert(shadowSheetText(hostile).startsWith("</style><script>"));
  assertEquals(shadowSheetText("a".repeat(200_000)).length, 200_000);
});
