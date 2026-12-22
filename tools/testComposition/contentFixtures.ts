/**
 * @module
 * `#content-fixtures` (#1662): the content types the core's own tests of the edit set use, data
 * and pure functions only, so a test of any package, the page's included, can join one without
 * the content actor (`#content-document` gives replicas over it).
 */
import { ContentPlanRefusal, type ContentTypePart } from "@notorious/model";
import { fieldsOf, list, number, optional, text, union } from "@notorious/validation";

/**
 * A card's item, as the fixture's list and tree hold it.
 */
const ITEM = fieldsOf({
  label: text({ max: 200 }),
  tags: optional(list(text({ max: 32 }), { max: 8 })),
});

/**
 * The fixture's declaration.
 */
const FIXTURE: ContentTypePart = {
  type: "fixtureCards",
  roots: {
    title: { kind: "text", maxLength: 200 },
    cells: { kind: "map", value: text({ max: 1_000 }), maxKeys: 1_000 },
    files: { kind: "pointers", maxKeys: 100 },
    items: { kind: "list", item: ITEM, maxItems: 1_000 },
    outline: { kind: "tree", item: ITEM, maxItems: 1_000 },
  },
  limits: { maxEdits: 500, maxValueLength: 4_096 },
  create: () => [{ operation: "text", root: "title", changes: [{ insert: "Cards" }] }],
  summary: (document) => `${document.text("title")}: ${document.size("items")} items`,
  searchText: (document) => {
    const cells = document.page("cells", 0, 1_000).map((entry) => String(entry.value));
    return [document.text("title"), ...cells].join("\n");
  },
  writers: {
    markdown: (document) => {
      const items = document.page("items", 0, 1_000).map((entry) => `- ${entry.key}`);
      return [`# ${document.text("title")}`, ...items].join("\n");
    },
    csv: (document) => {
      const rows = document.page("cells", 0, 1_000).map((entry) =>
        `${entry.key},${String(entry.value)}`
      );
      return ["key,value", ...rows].join("\n");
    },
  },
  // One plan, for the tests of a plugin's command run inside the actor (#1668): set a cell to a
  // text, naming the key and the text as `input`.
  plans: {
    "cell.set": (_document, input) => {
      const key = Object(input).key;
      const value = Object(input).value;
      if (typeof key !== "string" || typeof value !== "string") {
        throw new ContentPlanRefusal("a cell is set with a key and a text");
      }
      return [{ operation: "set", root: "cells", key, value }];
    },
  },
  steps: [],
};

/**
 * A content type with one root of each kind, for the core's tests of the edit set: a title text,
 * cells by key, files by pointer, a list of items and an outline.
 */
export const FIXTURE_CARDS: ContentTypePart = FIXTURE;

/**
 * A row's item in the rows fixture: rows hold nothing of their own, their cells hold the values.
 */
const ROW = fieldsOf({});

/**
 * A content type with views, for the core's tests of the window query: rows in a list, fields
 * named in `columns`, and each cell at `<row>.<field>` in `cells`. A row with no cell for a field
 * reads empty.
 */
export const FIXTURE_ROWS: ContentTypePart = {
  type: "fixtureRows",
  roots: {
    rows: { kind: "list", item: ROW, maxItems: 1_000_000 },
    columns: { kind: "map", value: text({ max: 100 }), maxKeys: 100 },
    cells: {
      kind: "map",
      value: union([text({ max: 1_000 }), number({ min: -1e15, max: 1e15 })]),
      maxKeys: 1_000_000,
    },
  },
  limits: { maxEdits: 10_000, maxValueLength: 4_096 },
  create: () => [],
  summary: (document) => `${document.size("rows")} rows`,
  searchText: () => "",
  writers: { markdown: (document) => `${document.size("rows")} rows` },
  query: {
    rows: "rows",
    fields: (document) => document.page("columns", 0, 100).map((entry) => entry.key),
    value: (document, row, field) => {
      const value = document.get("cells", `${row}.${field}`);
      return typeof value === "string" || typeof value === "number" ? value : null;
    },
    changed: (root, key) => {
      if (root === "rows") return { row: key, field: null };
      if (root !== "cells") return null;
      const dot = key.indexOf(".");
      return dot < 1 ? null : { row: key.slice(0, dot), field: key.slice(dot + 1) };
    },
    // Each key of `columns` is a column's id and its value the column's name.
    columns: {
      root: "columns",
      read: (document) =>
        document.page("columns", 0, 100).map((entry) => ({
          id: entry.key,
          name: String(entry.value),
          type: "text",
          width: null,
        })),
    },
  },
  steps: [],
};
