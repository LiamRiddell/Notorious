/**
 * @module
 * The overlays' no match state (§4.12, #1712): the kit EmptyState with its words and one action,
 * and Clear search, which empties the query and gives the field the keyboard back, never throwing
 * for an overlay that already closed or text shaped like script.
 */
import { assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { clearSearch, SearchNoMatch } from "../src/searchNoMatch.tsx";

Deno.test("no match: the kit empty state with its words and one action", () => {
  const html = renderToStaticMarkup(
    <SearchNoMatch
      title="No matches"
      description="Try other words."
      clear="Clear search"
      onClear={() => {}}
    />,
  );
  assertStringIncludes(html, "nui-empty-state");
  assertStringIncludes(html, "No matches");
  assertStringIncludes(html, "Try other words.");
  assertEquals((html.match(/<button/g) ?? []).length, 1);
  assertStringIncludes(html, 'data-search-no-match=""');
});

Deno.test("no match: words shaped like script are text", () => {
  const hostile = '"><img src=x onerror=alert(1)><script>alert(2)</script>';
  const html = renderToStaticMarkup(
    <SearchNoMatch
      title={hostile}
      description={hostile}
      clear={hostile}
      onClear={() => {}}
      mark={hostile}
    />,
  );
  assertFalse(html.includes("<script>"));
  assertFalse(html.includes("<img"));
});

Deno.test("no match: clearing with no overlay left empties the query and throws nothing", () => {
  const set: string[] = [];
  clearSearch(null, (query) => set.push(query));
  assertEquals(set, [""]);
});

Deno.test("no match: clearing gives the overlay's own field the keyboard", () => {
  const focused: string[] = [];
  const field = { isConnected: true, focus: () => focused.push("field") };
  const root = { querySelector: (selector: "input") => selector === "input" ? field : null };
  const set: string[] = [];
  // A stand-in root: only its first field is read.
  clearSearch(root, (query) => set.push(query));
  assertEquals(set, [""]);
  assertEquals(focused, ["field"]);
});
