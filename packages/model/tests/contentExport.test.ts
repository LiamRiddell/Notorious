/**
 * @module
 * The export runner follows pointers (#1676): a dataset shown on two boards is written once and
 * linked from both, its writers run with its plugin off, every file is written under a safe name
 * with the mark of the internet unless it was added here, a pointer to nothing writes nothing,
 * and two devices export one vault to the same bytes.
 */
import { assert, assertEquals } from "@std/assert";
import { PluginHost } from "@notorious/plugins";
import {
  applyContentEdits,
  type ContentTypePart,
  type CrdtDocument,
  createContentDocument,
  type ExportAsset,
  exportAssetOf,
  exportContent,
  type ExportVault,
  INTERNET_ZONE,
  joinContentType,
  linkKey,
  readAssetList,
} from "../module.ts";

const BOARD_A = "01JB8Q00000000000000000BEN";
const BOARD_B = "01JB8Q00000000000000000XYZ";
const DATASET = "01JB8Q0000000000000000DATA";
const PAGE = "01JB8Q0000000000000000PAGE";
const SVG_LOGO = "01JB8Q0000000000000000SVGG";
const PHOTO = "01JB8Q0000000000000000PHTT";

const ROWS: ContentTypePart = {
  type: "exportRows",
  roots: { body: { kind: "text", maxLength: 10_000 } },
  limits: { maxEdits: 10, maxValueLength: 100 },
  create: () => [],
  summary: (document) => document.text("body"),
  searchText: (document) => document.text("body"),
  writers: {
    markdown: (document) => `| row |\n| --- |\n| ${document.text("body")} |\n`,
    csv: (document) => `row\n${document.text("body")}\n`,
  },
  steps: [],
};
joinContentType("tables", ROWS);

/**
 * A vault holding a dataset, an HTML page, an SVG logo added on another device, and a photo
 * added here.
 */
function vaultOf(): ExportVault {
  const dataset: CrdtDocument = createContentDocument(ROWS, 1);
  applyContentEdits(dataset, ROWS, [{
    operation: "text",
    root: "body",
    changes: [{ insert: "harbor" }],
  }]);
  const assets = new Map<string, ExportAsset>([
    [DATASET, { kind: "document", type: "exportRows", label: "Budget", addedHere: false }],
    [PAGE, { kind: "file", type: "text/html", label: "CON", addedHere: false }],
    [SVG_LOGO, { kind: "file", type: "image/svg+xml", label: "logo.svg", addedHere: false }],
    [PHOTO, { kind: "file", type: "image/png", label: "a:b.png", addedHere: true }],
  ]);
  const bytes = new Uint8Array([1, 2, 3]);
  return {
    asset: (id) => assets.get(id),
    document: (id) => (id === DATASET ? dataset : undefined),
    bytes: (id) => (assets.get(id)?.kind === "file" ? bytes : undefined),
  };
}

const POINTERS = [
  { board: BOARD_A, block: "t1", asset: DATASET },
  { board: BOARD_B, block: "t2", asset: DATASET },
  { board: BOARD_A, block: "p1", asset: PAGE },
  { board: BOARD_A, block: "l1", asset: SVG_LOGO },
  { board: BOARD_B, block: "i1", asset: PHOTO },
];

Deno.test("content export: a dataset on two boards is written once and linked from both", () => {
  assert(!new PluginHost().isEnabled("tables"));
  const exported = exportContent(POINTERS, vaultOf());
  const paths = exported.files.map((file) => file.path);
  assertEquals(paths.filter((path) => path.startsWith("content/")), [
    "content/Budget.md",
    "content/Budget.csv",
  ]);
  assertEquals(exported.links.get(linkKey(BOARD_A, "t1")), "content/Budget.md");
  assertEquals(exported.links.get(linkKey(BOARD_B, "t2")), "content/Budget.md");
  const csv = exported.files.find((file) => file.path === "content/Budget.csv");
  assertEquals(csv?.contents, "row\nharbor\n");
  assertEquals(exported.missing, 0);
});

Deno.test("content export: files are written safely and inert, marked unless added here", () => {
  const exported = exportContent(POINTERS, vaultOf());
  const byPath = new Map(exported.files.map((file) => [file.path, file]));
  assertEquals(byPath.get("files/_CON.html.txt")?.zone, INTERNET_ZONE);
  assertEquals(byPath.get("files/logo.svg.txt")?.zone, INTERNET_ZONE);
  assertEquals(byPath.get("files/a b.png")?.zone, null);
  for (const path of byPath.keys()) {
    assert(/^(files|content)\/[^/\\:]+$|^assets\.json$/.test(path), path);
    assert(!path.includes(".."), path);
  }
});

Deno.test("content export: a pointer to nothing, or of no form, writes nothing and escapes nowhere", () => {
  const hostile = [
    ...POINTERS,
    { board: BOARD_A, block: "x1", asset: "01JB8Q0000000000000000NONE" },
    { board: BOARD_A, block: "x2", asset: "../../../../etc/passwd" },
    { board: BOARD_A, block: "x3", asset: "__proto__" },
  ];
  const exported = exportContent(hostile, vaultOf());
  assertEquals(exported.missing, 3);
  assertEquals(exported.files.length, 6);
  for (const file of exported.files) {
    assert(!file.path.includes("passwd") && !file.path.includes(".."));
  }
});

Deno.test("content export: two devices export one vault to the same bytes", () => {
  const first = exportContent(POINTERS, vaultOf());
  const second = exportContent([...POINTERS].reverse(), vaultOf());
  assertEquals(first.files, second.files);
  const list = first.files.find((file) => file.path === "assets.json")?.contents;
  assert(typeof list === "string");
  assert(list.startsWith('{"assets":[{"files":["content/Budget.md","content/Budget.csv"],"id":"'));
});

Deno.test("content export: the import reads the asset list back, and refuses one that escapes", () => {
  const exported = exportContent(POINTERS, vaultOf());
  const list = exported.files.find((file) => file.path === "assets.json")?.contents;
  assert(typeof list === "string");
  // The list written reads back, naming exactly the files written.
  const read = readAssetList(list);
  assertEquals(read?.map((asset) => asset.id), [DATASET, SVG_LOGO, PAGE, PHOTO].sort());
  const paths = new Set(exported.files.map((file) => file.path));
  for (const asset of read ?? []) for (const path of asset.files) assert(paths.has(path), path);
  // Each change makes a list the runner never writes, which the import refuses whole.
  const entry = { id: DATASET, kind: "document", type: "exportRows", files: ["content/Budget.md"] };
  const hostile = [
    { ...entry, files: ["../outside.md"] },
    { ...entry, files: ["files/../../outside.md"] },
    { ...entry, files: ["files/a/b.md"] },
    { ...entry, files: ["files/.hidden"] },
    { ...entry, files: [`files/a${String.fromCharCode(1)}b.md`] },
    { ...entry, files: ["C:\\Windows\\x.md"] },
    { ...entry, files: ["files/a:Zone.Identifier"] },
    { ...entry, id: "__proto__" },
    { ...entry, extra: true },
  ];
  for (const asset of hostile) {
    assertEquals(
      readAssetList(JSON.stringify({ format: 1, assets: [asset] })),
      null,
      JSON.stringify(asset),
    );
  }
  assertEquals(readAssetList(JSON.stringify({ format: 1, assets: [entry, entry] })), null);
  assertEquals(readAssetList("not json"), null);
  assertEquals(readAssetList(JSON.stringify({ format: 2, assets: [] })), null);
});

Deno.test("content export: a registry entry reads as an export's asset, and a trashed one as none", () => {
  const entry = {
    id: PHOTO,
    kind: "file" as const,
    type: "image/png",
    blob: "a".repeat(64),
    bytes: 3,
    label: null,
    addedBy: "device-1",
    added: 0,
    project: null,
    trashed: false,
  };
  const here = (addedBy: string) => addedBy === "device-1";
  assertEquals(exportAssetOf(entry, "Photo", here), {
    kind: "file",
    type: "image/png",
    label: "Photo",
    addedHere: true,
  });
  assertEquals(exportAssetOf({ ...entry, addedBy: "device-2" }, "Photo", here)?.addedHere, false);
  assertEquals(exportAssetOf({ ...entry, trashed: true }, "Photo", here), undefined);
});
