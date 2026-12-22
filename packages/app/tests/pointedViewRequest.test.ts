/**
 * @module
 * A pointed table's view as its window request (#1668, ADR-0477): the stored sort and filters are
 * named in the window query's own words so the dataset's actor draws the stored view; numbers
 * go as numbers; parts that cannot be a request are left out. Hostile: column names that are no
 * ids, prototype names, script-shaped values, more filters than the cap, torn numbers.
 */
import { assertEquals } from "@std/assert";
import { CONTENT_WINDOW_CAPS } from "@notorious/plugins";
import { PROTOTYPE_WORDS } from "#test-kit";
import { viewRequestOf } from "../src/pointedViewRequest.ts";

Deno.test("view request: a view with neither sort nor filters asks for nothing more", () => {
  assertEquals(viewRequestOf(undefined), {});
  assertEquals(viewRequestOf({}), {});
  assertEquals(viewRequestOf({ layout: "cards", group: "c1" }), {});
});

Deno.test("view request: the sort and each test are named as the window query names them", () => {
  const request = viewRequestOf({
    sort: { column: "c1", direction: "descending" },
    filters: [
      { column: "c0", test: "contains", value: "Acme" },
      { column: "c0", test: "is", value: "Acme" },
      { column: "c0", test: "isNot", value: "Acme" },
      { column: "c2", test: "empty" },
      { column: "c2", test: "notEmpty", value: "ignored" },
      { column: "c3", test: "above", value: "10" },
      { column: "c3", test: "below", value: "1.5" },
    ],
  });
  assertEquals(request.sort, [{ field: "c1", descending: true }]);
  assertEquals(request.filter?.map((each) => each.operator), [
    "contains",
    "equals",
    "notEquals",
    "empty",
    "notEmpty",
    "greater",
    "less",
  ]);
  assertEquals(request.filter?.[5]?.value, 10);
  assertEquals(request.filter?.[6]?.value, 1.5);
  assertEquals(request.filter?.[0]?.value, "Acme");
  // A test that asks nothing of a value sends none.
  assertEquals(request.filter?.[3], { field: "c2", operator: "empty" });
  assertEquals(request.filter?.[4], { field: "c2", operator: "notEmpty" });
});

Deno.test("view request: text that only looks like a number stays text", () => {
  const values = ["", " ", "1e3", "0x10", "010", "1,5", "Infinity", "10 "];
  const request = viewRequestOf({
    filters: values.map((value) => ({ column: "c0", test: "above" as const, value })),
  });
  const sent = request.filter?.map((each) => each.value);
  // Only a number written as itself is one ("10 " is trimmed to 10).
  assertEquals(sent, ["", " ", "1e3", "0x10", "010", "1,5", "Infinity", 10]);
});

Deno.test("view request: a column that is no id, past the cap, or a prototype name is not asked for", () => {
  const sort = viewRequestOf({ sort: { column: "Due date", direction: "ascending" } });
  assertEquals(sort, {});
  const names = viewRequestOf({
    filters: ["Due date", "", "a".repeat(200), "<script>", "ünï", "-lead"].map((column) => ({
      column,
      test: "empty" as const,
    })),
  });
  assertEquals(names, {});
  // A prototype name reads as any other field: the dataset refuses it as unknown.
  for (const word of PROTOTYPE_WORDS.filter((each) => /^[A-Za-z0-9]/.test(each))) {
    assertEquals(
      viewRequestOf({ sort: { column: word, direction: "ascending" } }).sort?.[0]?.field,
      word,
    );
  }
  const many = viewRequestOf({
    filters: Array.from(
      { length: 40 },
      (_value, at) => ({ column: `c${at}`, test: "empty" as const }),
    ),
  });
  assertEquals(many.filter?.length, CONTENT_WINDOW_CAPS.filter);
});
