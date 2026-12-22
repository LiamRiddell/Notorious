import { assertEquals, assertFalse } from "@std/assert";
import { type AnchorFacts, confirmsAnchor } from "../overlay/anchorConfirm.ts";
import { selectorEndsInHandle } from "../overlay/anchor.ts";
import { namedStep } from "../overlay/selector.ts";

const GET_STARTED: AnchorFacts = {
  tag: "button",
  name: "",
  words: "Get started",
  component: "Button",
  source: { file: "packages/ui/src/base/components/button.tsx", line: 55, column: 7 },
};
const stranger = (words: string, change: Partial<AnchorFacts> = {}): AnchorFacts => ({
  ...GET_STARTED,
  words,
  ...change,
});

Deno.test("confirmsAnchor: the owner's case, Back and Skip are not the Get started button", () => {
  // Every kit button is written at the same place of the button component, so the place proves nothing.
  assertFalse(confirmsAnchor(GET_STARTED, stranger("Back")));
  assertFalse(confirmsAnchor(GET_STARTED, stranger("Skip")));
  assertEquals(confirmsAnchor(GET_STARTED, stranger("Get started")), true);
});

Deno.test("confirmsAnchor: words are compared ignoring case and white space, and an empty side never agrees", () => {
  assertEquals(confirmsAnchor(GET_STARTED, stranger("  GET   started ")), true);
  assertFalse(
    confirmsAnchor(stranger(""), stranger("")),
    "two elements with no words are strangers",
  );
  assertFalse(confirmsAnchor(GET_STARTED, stranger("")));
  assertFalse(confirmsAnchor(stranger(""), GET_STARTED));
});

Deno.test("confirmsAnchor: the accessible name confirms, and a different tag never does", () => {
  const labeled = stranger("", { name: "Close dialog" });
  assertEquals(confirmsAnchor(labeled, stranger("x", { name: "close dialog" })), true);
  assertFalse(confirmsAnchor(labeled, stranger("x", { name: "Open dialog" })));
  assertFalse(confirmsAnchor(GET_STARTED, stranger("Get started", { tag: "a" })));
  assertEquals(confirmsAnchor(GET_STARTED, stranger("Get started", { tag: "BUTTON" })), true);
});

Deno.test("confirmsAnchor: another file or another component contradicts even when the words match", () => {
  const elsewhere = stranger("Get started", {
    source: { file: "packages/app/src/other.tsx", line: 1, column: 1 },
  });
  assertFalse(confirmsAnchor(GET_STARTED, elsewhere));
  assertFalse(confirmsAnchor(GET_STARTED, stranger("Get started", { component: "Link" })));
  // A line that moved in the same file does not.
  const moved = stranger("Get started", {
    source: { file: "packages/ui/src/base/components/button.tsx", line: 85, column: 7 },
  });
  assertEquals(confirmsAnchor(GET_STARTED, moved), true);
  // Nothing known on one side contradicts nothing.
  const { component: _component, source: _source, ...bare } = GET_STARTED;
  assertEquals(confirmsAnchor(bare, stranger("Get started")), true);
});

Deno.test("confirmsAnchor: a handle of one element confirms an element whose words were edited, but not another tag", () => {
  assertEquals(confirmsAnchor(GET_STARTED, stranger("Begin"), true), true);
  assertFalse(confirmsAnchor(GET_STARTED, stranger("Begin", { tag: "div" }), true));
  assertFalse(confirmsAnchor(GET_STARTED, stranger("Begin", { component: "Link" }), true));
});

Deno.test("confirmsAnchor: hostile words and look-alike characters are only words", () => {
  for (
    const words of [
      "__proto__",
      "constructor",
      "<img src=x onerror=alert(1)>",
      "Get​ started",
      "Gеt started",
      "x".repeat(100_000),
    ]
  ) {
    assertFalse(confirmsAnchor(GET_STARTED, stranger(words)), words.slice(0, 20));
  }
  assertEquals(confirmsAnchor(stranger("__proto__"), stranger("__proto__")), true);
});

Deno.test("selectorEndsInHandle: only an id or a test id on the last step is a handle", () => {
  assertEquals(selectorEndsInHandle("main > button#start"), true);
  assertEquals(selectorEndsInHandle(`div > button[data-testid="start"]`), true);
  assertFalse(selectorEndsInHandle(`div > button[data-slot="button"]`));
  assertFalse(selectorEndsInHandle("div#app > button:nth-of-type(2)"));
  assertEquals(selectorEndsInHandle("#start"), true);
  assertFalse(selectorEndsInHandle(""));
  assertFalse(selectorEndsInHandle("button#a b"));
});

Deno.test("namedStep: a plain name makes the step specific, a hostile one is left out", () => {
  const element = (attributes: Record<string, string>) => ({
    tagName: "BUTTON",
    id: "",
    parentElement: null,
    previousElementSibling: null,
    nextElementSibling: null,
    getAttribute: (name: string) => attributes[name] ?? null,
  });
  assertEquals(
    namedStep("button", element({ "aria-label": "Close dialog" })),
    `button[aria-label="Close dialog"]`,
  );
  assertEquals(namedStep("input", element({ name: "email" })), `input[name="email"]`);
  assertEquals(namedStep("button", element({})), "button");
  for (
    const hostile of [`a"] , body [x`, "a]b", "a'b", "x".repeat(200), "", "<b>", "a\nb", "a\\b"]
  ) {
    assertEquals(
      namedStep("button", element({ "aria-label": hostile })),
      "button",
      hostile.slice(0, 10),
    );
  }
});
