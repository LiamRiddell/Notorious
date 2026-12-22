/**
 * A content type's readers run whatever the switch says (#1662, ADR-0406 §2): search text, the
 * summary and the writers of a type answer with its plugin on, off and unreleased, each capped by
 * the core; and a pointed block's read state is Plugin off for a type no plugin registers,
 * Unreleased for a held plugin's, Newer past the installed version and an update below the floor.
 */
import { assert, assertEquals } from "@std/assert";
import { PluginHost } from "@notorious/plugins";
import { routeErrorLog } from "@notorious/validation/errorReports";
import {
  applyContentEdits,
  CONTENT_CAPS,
  contentExport,
  type ContentReadContext,
  contentReadState,
  contentSearchEntries,
  contentSearchText,
  contentSummary,
  type ContentTypePart,
  CrdtDocument,
  createContentDocument,
  DOCUMENT_ENTRY_KEY,
  joinContentType,
  markContentVersion,
} from "../module.ts";

/**
 * A type whose readers say what its document holds, for an owner given by the test.
 */
function typeNamed(type: string): ContentTypePart {
  return {
    type,
    roots: { body: { kind: "text", maxLength: 2_000_000 } },
    limits: { maxEdits: 10, maxValueLength: 100 },
    create: () => [{ operation: "text", root: "body", changes: [{ insert: "Quarterly plan" }] }],
    summary: (document) => document.text("body"),
    searchText: (document) => document.text("body"),
    writers: {
      markdown: (document) => `# ${document.text("body")}`,
      csv: (document) => `body\n${document.text("body")}`,
    },
    steps: [],
  };
}

const HELD = typeNamed("heldNotes");
const OFF = typeNamed("offNotes");
joinContentType("stamps", HELD);
// A released plugin, on by default, that a person can turn off (tables and diagrams are held).
joinContentType("connectors", OFF);

/**
 * A read context over `host` with every plugin at version 1 and no floor, unless given.
 */
function context(host: PluginHost, floor = 0): ContentReadContext {
  return { host, installed: () => 1, floor: () => floor };
}

Deno.test("content readers: search text and export work with the plugin unreleased", () => {
  const host = new PluginHost();
  assert(host.isHeld("stamps"));
  const document = createContentDocument(HELD, 1);
  assertEquals(contentSearchText("heldNotes", document), "Quarterly plan");
  assertEquals(contentExport("heldNotes", document, "markdown"), "# Quarterly plan");
  assertEquals(contentExport("heldNotes", document, "csv"), "body\nQuarterly plan");
  assertEquals(contentSummary("heldNotes", document), "Quarterly plan");
  assertEquals(contentReadState("heldNotes", document, context(host)), "unreleased");
});

Deno.test("content readers: search text and export work with the plugin off", () => {
  const host = new PluginHost({ stored: new Map([["connectors", false]]) });
  assert(!host.isEnabled("connectors") && !host.isHeld("connectors"));
  const document = createContentDocument(OFF, 1);
  assertEquals(contentSearchText("offNotes", document), "Quarterly plan");
  assertEquals(contentExport("offNotes", document, "markdown"), "# Quarterly plan");
  assertEquals(contentReadState("offNotes", document, context(host)), "plugin-off");
  const on = new PluginHost();
  assertEquals(contentReadState("offNotes", document, context(on)), "loaded");
});

Deno.test("content readers: a type no plugin registers reads as Plugin off, whatever its name", () => {
  const host = new PluginHost({ everyPluginOn: true });
  const document = createContentDocument(OFF, 1);
  for (const type of ["nobodysType", "__proto__", "constructor", "offNotes​", ""]) {
    assertEquals(contentReadState(type, document, context(host)), "plugin-off", type);
    assertEquals(contentSearchText(type, document), "");
    assertEquals(contentExport(type, document, "markdown"), null);
  }
  assertEquals(contentExport("offNotes", document, "canvas"), null);
});

Deno.test("content readers: newer past the installed version, an update below the floor", () => {
  const host = new PluginHost({ everyPluginOn: true });
  const document = createContentDocument(OFF, 1);
  markContentVersion(document, 2);
  document.commit("content.step:offNotes:1->2");
  assertEquals(contentReadState("offNotes", document, context(host)), "newer");
  assertEquals(contentReadState("offNotes", document, context(host, 2)), "update-required");
  assertEquals(contentReadState("offNotes", CrdtDocument.create(), context(host)), "unreadable");
});

Deno.test("content readers: what a reader answers is capped by the core", () => {
  const document = createContentDocument(OFF, 1);
  applyContentEdits(document, OFF, [{
    operation: "text",
    root: "body",
    changes: [{ insert: "\u{1F600}".repeat(CONTENT_CAPS.summary) }],
  }]);
  const summary = contentSummary("offNotes", document);
  assert(summary.length <= CONTENT_CAPS.summary);
  // A cut never splits a surrogate pair.
  assert(!/[\uD800-\uDBFF]$/.test(summary));
});

Deno.test("content readers: a reader that throws answers none and is logged, never thrown on", () => {
  // Every reader of the type throws; each call answers none and leaves one line in the log.
  const broken: ContentTypePart = {
    ...typeNamed("brokenNotes"),
    summary: () => {
      throw new TypeError("a broken summary");
    },
    searchText: () => {
      throw new TypeError("a broken reader");
    },
    writers: {
      markdown: () => {
        throw new TypeError("a broken writer");
      },
    },
  };
  assertEquals(joinContentType("tables", broken), null);
  const document = createContentDocument(broken, 1);
  const reports: string[] = [];
  const unroute = routeErrorLog((line) => reports.push(line));
  try {
    assertEquals(contentSearchText("brokenNotes", document), "");
    assertEquals(contentSummary("brokenNotes", document), "");
    assertEquals(contentExport("brokenNotes", document, "markdown"), null);
  } finally {
    unroute();
  }
  assertEquals(reports.length, 3, "each failure is logged");
});

Deno.test("content readers: joining checks the type, whoever joins it", () => {
  assert(joinContentType("tables", { ...typeNamed("x"), type: "__proto__" })?.includes("no form"));
  assert(joinContentType("tables", { ...typeNamed("y"), roots: {} }) !== null);
  assertEquals(joinContentType("tables", OFF), null, "the same part again is no refusal");
});

/**
 * A dataset-like type whose rows are the lines of its body, each searched as an entry of its own.
 */
const ROWS: ContentTypePart = {
  ...typeNamed("rowNotes"),
  searchEntries: (document) =>
    document.text("body").split("\n").map((line, at) => ({ key: `r${at}`, text: line })),
};
joinContentType("tables", ROWS);

Deno.test("content readers: a dataset's rows are search entries with its plugin off", () => {
  const host = new PluginHost();
  assert(!host.isEnabled("tables"));
  const document = createContentDocument(ROWS, 1);
  applyContentEdits(document, ROWS, [{
    operation: "text",
    root: "body",
    changes: [{ retain: "Quarterly plan".length }, { insert: "\nharbor budget" }],
  }]);
  assertEquals(contentSearchEntries("rowNotes", document), [
    { key: "r0", text: "Quarterly plan" },
    { key: "r1", text: "harbor budget" },
  ]);
  // A type with no entries of its own is one entry of its search text.
  assertEquals(contentSearchEntries("offNotes", createContentDocument(OFF, 1)), [
    { key: DOCUMENT_ENTRY_KEY, text: "Quarterly plan" },
  ]);
  assertEquals(contentSearchEntries("nobodysType", document), []);
  assertEquals(contentSearchEntries("__proto__", document), []);
});

/**
 * What a hostile plugin's entry reader answers: entries of every wrong form among good ones.
 */
function hostileEntries(): readonly { key: string; text: string }[] {
  const answered: unknown[] = [
    { key: "ok", text: "kept" },
    { key: "ok", text: "twice" },
    { key: "../escape", text: "path" },
    { key: "", text: "empty" },
    { key: "__proto__", text: "a name like another" },
    { key: "number", text: 7 },
    null,
    "not an entry",
    { key: "big", text: "x".repeat(CONTENT_CAPS.searchText) },
    { key: "late", text: "past the cap" },
  ];
  return Reflect.apply(Array.prototype.slice, answered, []);
}

Deno.test("content readers: entries of no form, twice or past the cap are not kept", () => {
  const hostile: ContentTypePart = { ...typeNamed("hostileRows"), searchEntries: hostileEntries };
  assertEquals(joinContentType("tables", hostile), null);
  const entries = contentSearchEntries("hostileRows", createContentDocument(hostile, 1));
  assertEquals(entries.map((entry) => entry.key), ["ok", "__proto__", "big"]);
  const total = entries.reduce((sum, entry) => sum + entry.text.length, 0);
  assertEquals(total, CONTENT_CAPS.searchText);
});

Deno.test("content readers: entries that throw answer none, logged, and no function is refused", () => {
  const broken: ContentTypePart = {
    ...typeNamed("brokenRows"),
    searchEntries: () => {
      throw new TypeError("a broken entry reader");
    },
  };
  assertEquals(joinContentType("tables", broken), null);
  const reports: string[] = [];
  const unroute = routeErrorLog((line) => reports.push(line));
  try {
    assertEquals(contentSearchEntries("brokenRows", createContentDocument(broken, 1)), []);
  } finally {
    unroute();
  }
  assertEquals(reports.length, 1);
  const odd = typeNamed("badRows");
  const notAFunction: unknown = "rows";
  Reflect.set(odd, "searchEntries", notAFunction);
  assertEquals(joinContentType("tables", odd), "has search entries of no form");
});
