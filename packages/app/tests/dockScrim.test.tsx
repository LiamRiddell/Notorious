/**
 * The overlay navigation panel's scrim (#3314): a press on it closes the panel and gives the
 * keyboard to the Notorious mark, it is hidden from a screen reader, and a missing mark is no
 * failure.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { isValidElement } from "react";
import { DockScrim } from "../src/navigationDock.tsx";

/**
 * Runs `body` with a stand-in page whose `titlebar-menu` is `mark`, then puts the page back.
 */
function withPage(mark: { focus(): void } | null, body: () => void): void {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: { getElementById: (id: string) => id === "titlebar-menu" ? mark : null },
  });
  try {
    body();
  } finally {
    if (saved === undefined) Reflect.deleteProperty(globalThis, "document");
    else Object.defineProperty(globalThis, "document", saved);
  }
}

/**
 * The scrim's press handler.
 */
function pressOf(onPress: () => void): () => void {
  const element = DockScrim({ onPress });
  assert(isValidElement<{ onClick: () => void }>(element), "the scrim is an element");
  return element.props.onClick;
}

Deno.test("the scrim is a hidden layer with the kit's class", () => {
  const html = renderToStaticMarkup(<DockScrim onPress={() => {}} />);
  assertStringIncludes(html, 'class="nui-dock__scrim"');
  assertStringIncludes(html, 'aria-hidden="true"');
  assert(!html.includes("tabindex"), "it takes no keyboard stop");
});

Deno.test("a press closes the panel and gives the keyboard to the mark", () => {
  const steps: string[] = [];
  withPage({ focus: () => steps.push("mark focused") }, () => {
    pressOf(() => steps.push("closed"))();
  });
  assertEquals(steps, ["closed", "mark focused"]);
});

Deno.test("a press with no mark on the page still closes the panel, and every press does", () => {
  let closed = 0;
  withPage(null, () => {
    const press = pressOf(() => closed++);
    press();
    press();
  });
  assertEquals(closed, 2);
});
