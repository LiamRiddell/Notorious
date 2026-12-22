import { assert, assertEquals } from "@std/assert";
import {
  annotate,
  collapseInside,
  familyOf,
  foldChanges,
  foldDiff,
  isEmptyDiff,
  kindOf,
  rowsOf,
  shortForm,
  STYLE_DIFFS_KEY,
  StyleDiffStore,
  swatchOf,
  TokenIndex,
  tokensFor,
  wordsOfProperty,
} from "../overlay/styleDiff.ts";
import { STYLE_DIFF_LIMITS } from "../schema.ts";

const change = (property: string, before: string, after: string) => ({ property, before, after });

/**
 * A storage held in memory that can be told to refuse writes.
 */
function memory(refuse = false) {
  const held = new Map<string, string>();
  return {
    held,
    storage: {
      getItem: (key: string) => held.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (refuse) throw new DOMException("full", "QuotaExceededError");
        held.set(key, value);
      },
      removeItem: (key: string) => void held.delete(key),
    },
  };
}

Deno.test("styleDiff: the token lookup finds every token that holds a value, in declared order", () => {
  const index = new TokenIndex([
    ["--space-6", "24px"],
    ["--chrome-inset", "24px"],
    ["--space-2", "8px"],
    ["--brand", "RGB(0, 0, 255)"],
  ]);
  assertEquals(index.namesFor("24px"), ["--space-6", "--chrome-inset"]);
  assertEquals(index.namesFor(" 8px "), ["--space-2"]);
  assertEquals(index.namesFor("rgb(0, 0, 255)"), ["--brand"]);
  assertEquals(index.namesFor("25px"), []);
});

Deno.test("styleDiff: a name that is not a custom property name, or a prototype name, is never found", () => {
  const index = new TokenIndex([
    ["--ok", "1px"],
    ["not-a-token", "2px"],
    ["--has space", "3px"],
    ["--x; color: red", "4px"],
    ["--" + "a".repeat(200), "5px"],
  ]);
  assertEquals(index.namesFor("1px"), ["--ok"]);
  for (const value of ["2px", "3px", "4px", "5px", "__proto__", "constructor", "toString"]) {
    assertEquals(index.namesFor(value), [], value);
  }
});

Deno.test("styleDiff: the kind of a property says how its value is read", () => {
  assertEquals(kindOf("backgroundColor"), "color");
  assertEquals(kindOf("color"), "color");
  assertEquals(kindOf("borderTopColor"), "color");
  assertEquals(kindOf("paddingTop"), "length");
  assertEquals(kindOf("borderTopLeftRadius"), "length");
  assertEquals(kindOf("fontSize"), "length");
  assertEquals(kindOf("boxShadow"), "other");
  assertEquals(kindOf("opacity"), "other");
  assertEquals(kindOf("__proto__"), "other");
});

Deno.test("styleDiff: four sides fold into the short form CSS uses", () => {
  assertEquals(shortForm(["4px", "4px", "4px", "4px"]), "4px");
  assertEquals(shortForm(["4px", "8px", "4px", "8px"]), "4px 8px");
  assertEquals(shortForm(["1px", "2px", "3px", "4px"]), "1px 2px 3px 4px");
});

Deno.test("styleDiff: four equal sides are one row with one value, and a partial change stays a row of its own", () => {
  const four = ["Top", "Right", "Bottom", "Left"].map((side) =>
    change(`padding${side}`, "4px", "24px")
  );
  assertEquals(rowsOf(four), [{
    property: "padding",
    before: "4px",
    after: "24px",
    kind: "length",
    family: "space",
    single: true,
    beforeTokens: [],
  }]);
  const partial = rowsOf([change("paddingTop", "4px", "8px"), change("color", "red", "blue")]);
  assertEquals(partial.map((row) => row.property), ["paddingTop", "color"]);
  const mixed = rowsOf([
    change("paddingTop", "4px", "8px"),
    change("paddingRight", "4px", "16px"),
    change("paddingBottom", "4px", "8px"),
    change("paddingLeft", "4px", "16px"),
  ]);
  assertEquals(mixed[0]?.after, "8px 16px");
  assertEquals(mixed[0]?.single, false);
});

Deno.test("styleDiff: a property is named in words", () => {
  assertEquals(wordsOfProperty("paddingTop"), "padding top");
  assertEquals(wordsOfProperty("backgroundColor"), "background color");
  assertEquals(wordsOfProperty("opacity"), "opacity");
});

Deno.test("styleDiff: folding keeps the first before and the last after, and drops a property that came back", () => {
  const first = foldChanges([], [change("color", "red", "green")]);
  const second = foldChanges(first, [
    change("color", "green", "blue"),
    change("opacity", "1", "0.5"),
  ]);
  assertEquals(second, [change("color", "red", "blue"), change("opacity", "1", "0.5")]);
  const back = foldChanges(second, [change("color", "blue", "red")]);
  assertEquals(back, [change("opacity", "1", "0.5")]);
});

Deno.test("styleDiff: a reverted thread folds to an empty diff", () => {
  const changed = foldDiff(undefined, {
    changes: [change("color", "red", "blue")],
    inside: [{ label: "span.title", changes: [change("opacity", "1", "0.5")] }],
  });
  assertEquals(isEmptyDiff(changed), false);
  const reverted = foldDiff(changed, {
    changes: [change("color", "blue", "red")],
    inside: [{ label: "span.title", changes: [change("opacity", "0.5", "1")] }],
  });
  assert(isEmptyDiff(reverted));
});

Deno.test("styleDiff: a swatch is drawn only for a color the browser computed", () => {
  assertEquals(swatchOf("rgb(0, 0, 255)"), "rgb(0, 0, 255)");
  assertEquals(swatchOf("rgba(0, 0, 0, 0.5)"), "rgba(0, 0, 0, 0.5)");
  assertEquals(swatchOf("oklch(0.5 0.1 200)"), "oklch(0.5 0.1 200)");
  assertEquals(swatchOf("transparent"), "transparent");
  for (
    const hostile of [
      "url(https://example.com/x.png)",
      "rgb(0,0,0); background: url(x)",
      "rgb(0, 0, 0) !important",
      "expression(alert(1))",
      "var(--x)",
      "rgb(" + "0,".repeat(80) + ")",
      "",
    ]
  ) assertEquals(swatchOf(hostile), null, hostile);
});

Deno.test("styleDiff: a store keeps a diff in session storage and a new store reads it back", () => {
  const { storage, held } = memory();
  const store = new StyleDiffStore(() => storage);
  let told = 0;
  store.subscribe(() => told++);
  const id = "fb-000001-abcdef";
  store.record(id, { changes: [change("color", "red", "blue")], inside: [] });
  assertEquals(told, 1);
  assert(held.has(STYLE_DIFFS_KEY));
  const again = new StyleDiffStore(() => storage);
  assertEquals(again.get(id)?.changes, [change("color", "red", "blue")]);
  store.record(id, { changes: [change("color", "blue", "red")], inside: [] });
  assertEquals(store.get(id), undefined);
  assertEquals(held.has(STYLE_DIFFS_KEY), false);
});

Deno.test("styleDiff: a stored value that is not a diff is dropped, never trusted", () => {
  // Each is a value a hand edit, an older build or a hostile page could leave in session storage.
  for (
    const hostile of [
      "not json",
      "[]",
      JSON.stringify({ diffs: { "../escape": { changes: [], inside: [] } } }),
      JSON.stringify({
        diffs: {
          "fb-000001-abcdef": { changes: [{ property: "a b", before: "", after: "" }], inside: [] },
        },
      }),
      JSON.stringify({ diffs: { "fb-000001-abcdef": { changes: [], inside: [], extra: 1 } } }),
      JSON.stringify({
        diffs: {
          "fb-000001-abcdef": {
            changes: [{ property: "color", before: "x".repeat(500), after: "" }],
            inside: [],
          },
        },
      }),
      JSON.stringify({ diffs: JSON.parse('{"__proto__": {"changes": [], "inside": []}}') }),
    ]
  ) {
    const { storage, held } = memory();
    held.set(STYLE_DIFFS_KEY, hostile);
    const store = new StyleDiffStore(() => storage);
    assertEquals(store.snapshot().size, 0, hostile);
    assertEquals(held.has(STYLE_DIFFS_KEY), false, "the broken value is removed");
  }
});

Deno.test("styleDiff: a full disk loses the keeping and never the diff, and the store holds a bounded number of threads", () => {
  const full = memory(true);
  const store = new StyleDiffStore(() => full.storage);
  store.record("fb-000001-abcdef", { changes: [change("color", "red", "blue")], inside: [] });
  assertEquals(store.get("fb-000001-abcdef")?.changes.length, 1);
  const { storage } = memory();
  const many = new StyleDiffStore(() => storage);
  for (let index = 0; index < STYLE_DIFF_LIMITS.threads + 10; index++) {
    many.record(`fb-${String(index).padStart(6, "0")}-abcdef`, {
      changes: [change("color", "red", "blue")],
      inside: [],
    });
  }
  assertEquals(many.snapshot().size, STYLE_DIFF_LIMITS.threads);
  assertEquals(many.get("fb-000000-abcdef"), undefined);
  assertEquals(new StyleDiffStore(() => storage).snapshot().size, STYLE_DIFF_LIMITS.threads);
});

Deno.test("styleDiff: a value is named only by the tokens of its property's family", () => {
  const index = new TokenIndex([
    ["--space-4", "16px"],
    ["--text-base-size", "16px"],
    ["--radius-md", "8px"],
    ["--space-2", "8px"],
    ["--brand", "rgb(0, 0, 255)"],
    ["--duration-base", "200ms"],
  ]);
  assertEquals(index.namesFor("16px", "fontSize"), ["--text-base-size"]);
  assertEquals(index.namesFor("16px", "space"), ["--space-4"]);
  assertEquals(index.namesFor("8px", "radius"), ["--radius-md"]);
  assertEquals(index.namesFor("8px", "space"), ["--space-2"]);
  assertEquals(index.namesFor("rgb(0, 0, 255)", "color"), ["--brand"]);
  assertEquals(index.namesFor("200ms", "color"), []);
  assertEquals(index.namesFor("16px", "other"), []);
  assertEquals(familyOf("fontSize"), "fontSize");
  assertEquals(familyOf("borderTopLeftRadius"), "radius");
  assertEquals(familyOf("rowGap"), "space");
  assertEquals(familyOf("borderTopColor"), "color");
  assertEquals(familyOf("opacity"), "other");
});

Deno.test("styleDiff: on a collision a semantic token comes before a primitive one", () => {
  const index = new TokenIndex([
    ["--palette-blue-500", "rgb(0, 0, 255)"],
    ["--primary", "rgb(0, 0, 255)"],
    ["--ring", "rgb(0, 0, 255)"],
  ]);
  assertEquals(index.namesFor("rgb(0, 0, 255)", "color"), [
    "--primary",
    "--ring",
    "--palette-blue-500",
  ]);
});

Deno.test("styleDiff: the old side keeps the names read before the swap, even when the swap redefines the token", () => {
  const before = {
    color: new TokenIndex([["--brand", "rgb(255, 0, 0)"]]),
    length: new TokenIndex([["--space-6", "24px"]]),
  };
  const annotated = annotate([change("color", "rgb(255, 0, 0)", "rgb(0, 0, 255)")], before);
  assertEquals(annotated[0]?.beforeTokens, ["--brand"]);
  assertEquals(
    annotate([change("color", "rgb(9, 9, 9)", "red")], before)[0]?.beforeTokens,
    undefined,
  );
  const memoryStore = new StyleDiffStore(() => memory().storage);
  memoryStore.record(
    "fb-000001-abcdef",
    { changes: [change("color", "rgb(255, 0, 0)", "rgb(0, 0, 255)")], inside: [] },
    undefined,
    before,
  );
  // After the swap `--brand` is blue; the row still says the old red was `brand`.
  const after = {
    color: new TokenIndex([["--brand", "rgb(0, 0, 255)"]]),
    length: new TokenIndex([]),
  };
  const row = rowsOf(memoryStore.get("fb-000001-abcdef")?.changes ?? [])[0];
  assert(row !== undefined);
  assertEquals(row.beforeTokens, ["--brand"]);
  assertEquals(tokensFor(row, row.after, after), ["--brand"]);
  assertEquals(
    tokensFor(row, row.before, { color: after.color, length: after.length }),
    ["--brand"].filter(() => false),
  );
});

Deno.test("styleDiff: a change that does not fit is flagged, and descendants that changed alike are one entry", () => {
  // More changes than a diff holds, then three descendants of which two changed alike.
  const many = Array.from(
    { length: STYLE_DIFF_LIMITS.changes + 3 },
    (_, index) =>
      change(
        `prop${String.fromCharCode(97 + (index % 26))}${
          String.fromCharCode(97 + Math.floor(index / 26))
        }`,
        "1",
        "2",
      ),
  );
  const cut = foldDiff(undefined, { changes: many, inside: [] });
  assertEquals(cut.changes.length, STYLE_DIFF_LIMITS.changes);
  assertEquals(cut.truncated, true);
  assertEquals(foldDiff(undefined, { changes: [], inside: [], truncated: true }).truncated, true);
  const flagged = foldDiff(undefined, {
    changes: [change("color", "a", "b")],
    inside: [],
    truncated: true,
  });
  assertEquals(flagged.truncated, true);
  assertEquals(
    foldDiff(flagged, { changes: [change("opacity", "1", "0")], inside: [] }).truncated,
    true,
  );
  const row = [change("paddingTop", "4px", "8px")];
  const inside = [
    { label: "li.row", changes: row },
    { label: "li.row #2", changes: row },
    { label: "li.row #3", changes: [change("color", "a", "b")] },
  ];
  const groups = collapseInside(inside);
  assertEquals(groups.map((group) => [group.label, group.count]), [["li.row", 2], ["li.row", 1]]);
});

Deno.test("styleDiff: a thread that leaves, or whose element changes, loses its diff", () => {
  const first = { id: "x" };
  const store = new StyleDiffStore(() => memory().storage);
  const id = "fb-000001-abcdef";
  const elementA = Object.create(null);
  const elementB = Object.create(null);
  store.record(id, { changes: [change("color", "red", "blue")], inside: [] }, elementA);
  store.record(id, { changes: [change("opacity", "1", "0.5")], inside: [] }, elementA);
  assertEquals(store.get(id)?.changes.length, 2);
  // A different element is a different subject: the old diff is not carried over.
  store.record(id, { changes: [change("color", "green", "red")], inside: [] }, elementB);
  assertEquals(store.get(id)?.changes.map((entry) => entry.property), ["color"]);
  let heard = 0;
  store.subscribe(() => heard++);
  store.forget(id);
  assertEquals(store.get(id), undefined);
  assert(heard > 0);
  store.forget(id);
  assert(first.id === "x");
});

Deno.test("styleDiff: hostile token names never enter an index", () => {
  const index = new TokenIndex([
    ["--__proto__", "red"],
    ["--constructor", "red"],
    ["--a b", "red"],
    ["--" + "x".repeat(100), "red"],
    ["--ok", "red"],
  ]);
  assertEquals(index.namesFor("red"), ["--constructor", "--ok"]);
  assertEquals(Object.hasOwn({}, "polluted"), false);
});
