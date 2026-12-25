/**
 * The outline where a block was (#4329): one named shape with nothing inside it and no stop for the
 * keyboard, marked while it leaves; a blank name leaves it out of what a screen reader finds, and
 * markup in a name is part of the name; and its line does not follow anything's size.
 */
import { assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PlaceMark } from "../src/parts/placeMark.tsx";
import { PLACE_MARK_CSS } from "../src/parts/placeMarkCss.ts";

Deno.test("place mark: an outline with its whole name, and no more", () => {
  assertEquals(
    renderToStaticMarkup(<PlaceMark label="Old budget, removed" />),
    '<div class="nui-place-mark" role="img" aria-label="Old budget, removed"></div>',
  );
});

Deno.test("place mark: it is marked only while it leaves", () => {
  assertStringIncludes(
    renderToStaticMarkup(<PlaceMark label="Old budget, removed" leaving />),
    ' data-leaving="true"',
  );
  assertFalse(
    renderToStaticMarkup(<PlaceMark label="Old budget, removed" leaving={false} />)
      .includes("data-leaving"),
  );
});

Deno.test("place mark: boundary: a blank name is no name, so nothing nameless is read out", () => {
  for (const label of ["", " \n "]) {
    assertEquals(
      renderToStaticMarkup(<PlaceMark label={label} />),
      '<div class="nui-place-mark" aria-hidden="true"></div>',
    );
  }
});

Deno.test("place mark: hostile: markup in a name is part of the name", () => {
  const label = '"><img src=x onerror="alert(1)">';
  assertEquals(
    renderToStaticMarkup(<PlaceMark label={label} />),
    '<div class="nui-place-mark" role="img" ' +
      'aria-label="&quot;&gt;&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"></div>',
  );
});

Deno.test("place mark: it never takes the pointer, and fades the same way with motion reduced", () => {
  assertStringIncludes(PLACE_MARK_CSS, "pointer-events: none");
  assertFalse(PLACE_MARK_CSS.includes("reduced-motion"));
  assertFalse(PLACE_MARK_CSS.includes("transform"));
});
