/**
 * @module
 * Every recent vault's row opens it (parity pass 10, the launcher row click): the row's title is
 * one real button stretched over the whole row, so a press anywhere on it, Enter and Space all
 * open the vault, and the row shows its press. The kit draws the button; these hold what the
 * launcher relies on: the button is there, its click opens the vault, only a row that opens
 * has it, and the press is drawn. Hostile: a status or a name that is a prototype word, and
 * text shaped like markup.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Nui } from "@notorious/ui/kit";

/**
 * One prop of an element, read as a value from outside and so unknown.
 */
function propOf(element: ReactElement, name: string): unknown {
  const props: unknown = element.props;
  return typeof props === "object" && props !== null ? Reflect.get(props, name) : undefined;
}

/**
 * A status the kit does not name, as a page would read one from a hostile source: it passes
 * through JSON, which answers whatever type is asked of it, so the kit's refusal is what is tested.
 */
function hostileStatus(word: string): "missing" {
  const read: { status: "missing" } = JSON.parse(JSON.stringify({ status: word }));
  return read.status;
}

/**
 * The element of the row that takes the click: the kit's list row, found without drawing it.
 */
function listRowOf(row: ReactElement): ReactElement {
  const child = propOf(row, "children");
  assert(isValidElement(child), "the vault row holds the list row");
  return child;
}

/**
 * The click handler the row gives its title button, or undefined for a row that does not open.
 */
function clickOf(row: ReactElement): (() => void) | undefined {
  const click = propOf(listRowOf(row), "onClick");
  return typeof click === "function" ? () => void Reflect.apply(click, undefined, []) : undefined;
}

const BASE = { name: "My vault", path: "C:\\Users\\Sam\\Documents\\Notorious\\My vault" };

Deno.test("vault row: a click on the row opens the vault, once", () => {
  let opened = 0;
  const row = Nui.VaultRow({ ...BASE, onOpen: () => (opened += 1) });
  const click = clickOf(row);
  assert(click !== undefined, "a vault that opens has a click handler");
  click();
  assertEquals(opened, 1);
});

Deno.test("vault row: the title is one real button over the row, so Enter and Space open it", () => {
  const html = renderToStaticMarkup(<Nui.VaultRow {...BASE} onOpen={() => {}} />);
  const button = html.match(/<button[^>]*nui-list-row__hit[^>]*>/)?.[0] ?? "";
  assertStringIncludes(button, 'type="button"');
  assertStringIncludes(html, "nui-list-row__hit");
  assertStringIncludes(html, 'data-interactive="true"');
  // One button for the open, not a second one that could take the press first.
  assertEquals(html.match(/nui-list-row__hit/g)?.length, 1);
});

Deno.test("vault row: a vault that is missing, newer or damaged does not open", () => {
  for (const status of ["missing", "newer", "damaged"] as const) {
    let opened = 0;
    const row = Nui.VaultRow({ ...BASE, status, onOpen: () => (opened += 1) });
    assertEquals(clickOf(row), undefined, `${status} has no click`);
    assertEquals(opened, 0);
    assertFalse(renderToStaticMarkup(row).includes("nui-list-row__hit"));
  }
});

Deno.test("vault row: a row with no handler is a button that does nothing, not a crash", () => {
  const click = clickOf(Nui.VaultRow({ ...BASE }));
  assert(click !== undefined);
  click();
});

Deno.test("vault row: prototype words and markup as a name or a status are text and refused", () => {
  expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const html = renderToStaticMarkup(
        <Nui.VaultRow name={word} path={word} status={hostileStatus(word)} onOpen={() => {}} />,
      );
      assertStringIncludes(html, "nui-list-row");
    }
  });
  const hostile = renderToStaticMarkup(
    <Nui.VaultRow name="<img src=x onerror=alert(1)>" path="</button><script>1</script>" />,
  );
  assertFalse(hostile.includes("<img"));
  assertFalse(hostile.includes("<script>"));
});

Deno.test("vault row: the row shows its press while its button is pressed", async () => {
  const sheet = await Deno.readTextFile(
    new URL("../../ui/src/kit/bundle.css", import.meta.url),
  );
  assertStringIncludes(
    sheet,
    '.nui-list-row[data-interactive="true"]:has(.nui-list-row__hit:active)',
  );
  // The button covers the whole row, so a press anywhere is on it.
  assertStringIncludes(
    sheet,
    '.nui-list-row__hit::after {\n  content: "";\n  position: absolute;\n  inset: 0;',
  );
});
