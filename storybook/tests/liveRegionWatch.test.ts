/// <reference lib="dom" />
import { assertEquals, assertStringIncludes } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  type ArrivedRegion,
  liveRegionProblems,
  pathOf,
  regionsArrivingWithText,
  type WatchedNode,
} from "../harness/liveRegionWatch.ts";

/**
 * A stand-in for an inserted element: it matches the live selector when `live`, holds `text`, and
 * has `inside` for the live regions below it.
 */
function node(
  attributes: Readonly<Record<string, string>>,
  text: string,
  options: {
    live?: boolean;
    inside?: readonly WatchedNode[];
    nodeType?: number;
  } = {},
): WatchedNode {
  return {
    nodeType: options.nodeType ?? 1,
    localName: "div",
    textContent: text,
    matches: () => options.live ?? false,
    querySelectorAll: () => options.inside ?? [],
    getAttribute: (name) => Object.hasOwn(attributes, name) ? attributes[name] ?? null : null,
  };
}

Deno.test("live region: a status that arrives with its text is named", () => {
  const status = node({ role: "status" }, "Saved", { live: true });
  const arrived = regionsArrivingWithText(status);
  assertEquals(arrived, [{ path: '<div role="status">', text: "Saved" }]);
  const [sentence] = liveRegionProblems(arrived);
  assertStringIncludes(
    sentence ?? "",
    '<div role="status"> was added to the page already holding "Saved"',
  );
  assertStringIncludes(sentence ?? "", "mount the region empty");
});

Deno.test("live region: a region that arrives empty passes, and so does one with spaces only", () => {
  assertEquals(
    regionsArrivingWithText(node({ role: "alert" }, "", { live: true })),
    [],
  );
  assertEquals(
    regionsArrivingWithText(node({ role: "alert" }, " \n ", { live: true })),
    [],
  );
});

Deno.test("live region: a region inside an inserted subtree is found, and a plain node is not", () => {
  const status = node({ "aria-live": "polite" }, "Three results", {
    live: true,
  });
  const panel = node({}, "Three results", { inside: [status] });
  assertEquals(regionsArrivingWithText(panel).map((region) => region.text), [
    "Three results",
  ]);
  assertEquals(regionsArrivingWithText(node({}, "Hello")), []);
});

Deno.test("live region: a region whose text is set by a later record of the batch arrived empty", () => {
  const status = node({ role: "status" }, "Saved", { live: true });
  assertEquals(regionsArrivingWithText(status, () => true), []);
  assertEquals(regionsArrivingWithText(status, () => false).length, 1);
});

Deno.test("live region: text nodes, comments and a missing element API are skipped", () => {
  assertEquals(
    regionsArrivingWithText(node({}, "Saved", { nodeType: 3, live: true })),
    [],
  );
  assertEquals(regionsArrivingWithText({ nodeType: 1, textContent: "x" }), []);
  assertEquals(regionsArrivingWithText({ nodeType: 8, textContent: "x" }), []);
});

Deno.test("live region: the problems name each region once and cut a long text", () => {
  const same: ArrivedRegion = { path: "<div>", text: "A" };
  assertEquals(liveRegionProblems([same, same, same]).length, 1);
  assertEquals(liveRegionProblems([]), []);
  const long = regionsArrivingWithText(
    node({ role: "status" }, "x".repeat(5_000), { live: true }),
  );
  assertEquals(long[0]?.text.length, 80);
});

Deno.test("live region: hostile attribute values and look-alike text are named safely", () => {
  const hostile = node(
    { role: 'status"><script>alert(1)</script>', "aria-label": "‮".repeat(200) },
    "аdmin",
    { live: true },
  );
  const [region] = regionsArrivingWithText(hostile);
  assertEquals(region?.text, "аdmin");
  assertEquals((region?.path.length ?? 0) < 200, true);
  for (const word of PROTOTYPE_WORDS) {
    const prototype = node({ [word]: "x" }, word, { live: true });
    assertEquals(regionsArrivingWithText(prototype)[0]?.text, word);
    assertEquals(typeof pathOf(prototype), "string");
  }
});
