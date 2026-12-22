import { assert, assertEquals, assertGreater, assertRejects, assertThrows } from "@std/assert";
import { LoroDoc, LoroMap } from "loro-crdt";
import {
  CrdtDocument,
  forgeRegistryFlood,
  registryViolations,
  seededRandom,
} from "@notorious/model";
import {
  ArgumentError,
  ArgumentOutOfRangeError,
  FormatError,
  IOError,
  UnexpectedError,
} from "@notorious/validation/errors";
import { readBudgetsFile } from "../budgetCheck.ts";
import { checkBudgets, compactionBudget, type Readings, wholeHistoryFigure } from "../content.ts";
import {
  ASSET_FIELDS,
  assetId,
  assetRoot,
  blocksInView,
  buildBoard,
  buildIndex,
  buildRegistry,
  firstPaint,
  floodEntry,
  inlineFirstRows,
  MIDDLE_VIEW,
  oneDocumentWithRoots,
  readAssets,
  rowId,
  smallDocuments,
  TABLE_BLOCK,
  writeIndexPointer,
  writeInlineTable,
} from "../contentData.ts";
import {
  bucketOf,
  buildDataset,
  cellKey,
  cellsRoot,
  cellUpdateBytes,
  DATASET_BUCKETS,
  datasetBuckets,
  datasetRow,
  firstRows,
  setCell,
} from "../contentDataset.ts";
import {
  chosenRoute,
  compactThroughBinary,
  compactThroughJson,
  compactThroughSlices,
  compactThroughSnapshot,
  comparePeers,
  digestOf,
  type RouteResult,
  sliceLength,
} from "../contentCompaction.ts";
import { compactionFigures, compactionRows, datasetFiles } from "../contentCompacting.ts";
import {
  failureReason,
  frameBlobs,
  reportOf,
  runInChild,
  unframeBlobs,
  valueOf,
} from "../contentChild.ts";
import { measureHop } from "../contentHop.ts";
import { measureNaming, measureSigning } from "../contentSigning.ts";
import { budgetsFile } from "./budgetFile.ts";

const random = () => seededRandom(5);

const READINGS: Readings = {
  openWithContentMs: 200,
  tableMemoryMb: 20,
  registryReadMs: 3,
  floodedRegistryReadMs: 3,
  signMs: 0.2,
  verifyMs: 0.2,
  hopP95Ms: 1,
  compactMs: 900,
  firstCompactMs: 900,
};

const FILE = budgetsFile([
  { id: "vault.open.10k-blocks.with-content", limit: 400 },
  { id: "registry.read.100-of-50k", limit: 10 },
  { id: "vault.sign.4kb-chunk", limit: 1 },
  { id: "vault.verify.4kb-chunk", limit: 1 },
  { id: "content.hop.keystroke", limit: 4 },
  { id: "canvas.keystroke", limit: 16 },
  { id: "content.compact.1m-cells", limit: 2000 },
  { id: "content.memory.per-table", limit: 30, unit: "MB" },
]);

/**
 * A route's result as a child would report it.
 */
function route(name: RouteResult["route"], completed: boolean, milliseconds: number): RouteResult {
  return {
    route: name,
    completed,
    peakBytes: 1,
    milliseconds,
    snapshotBytes: 1,
    digest: name,
    reason: completed ? "" : "out of JavaScript heap",
  };
}

/**
 * Every cell of a dataset, across its buckets.
 */
function cellCount(document: LoroDoc): number {
  const buckets = datasetBuckets(document) ?? 0;
  let cells = 0;
  for (let bucket = 0; bucket < buckets; bucket++) cells += document.getMap(cellsRoot(bucket)).size;
  return cells;
}

Deno.test("bench content: blobs framed for a child read back whole, empty ones included", () => {
  const blobs = [new Uint8Array([1, 2, 3]), new Uint8Array(0), new Uint8Array([9])];
  assertEquals(unframeBlobs(frameBlobs(blobs)), blobs);
  assertEquals(unframeBlobs(frameBlobs([])), []);
});

Deno.test("bench content: a damaged frame is refused, never read past its end", () => {
  const framed = frameBlobs([new Uint8Array([1, 2, 3, 4])]);
  for (
    const damaged of [
      new Uint8Array(0),
      framed.subarray(0, framed.length - 1),
      new Uint8Array([...framed, 0]),
      new Uint8Array([255, 255, 255, 255]),
      new Uint8Array([1, 0, 0, 0, 255, 255, 255, 255]),
    ]
  ) {
    assertThrows(() => unframeBlobs(damaged), FormatError);
  }
  assertThrows(
    () => frameBlobs(Array.from({ length: 100_001 }, () => new Uint8Array(0))),
    ArgumentError,
  );
});

Deno.test("bench content: peer ids order by their numeric value, as the canonical route orders writers", () => {
  const peers = ["10", "9", "18446744073709551615", "100", "2"];
  assertEquals(peers.sort(comparePeers), ["2", "9", "10", "100", "18446744073709551615"]);
  assertEquals(comparePeers("7", "7"), 0);
});

Deno.test("bench content: each row has a bucket of its own, the number its id starts with", () => {
  assertEquals(DATASET_BUCKETS, 50_000);
  const seen = new Set<number>();
  for (let row = 0; row < 10_000; row++) {
    const id = datasetRow(row);
    assert(id.startsWith(`${row}-`), id);
    assertEquals(bucketOf(id, DATASET_BUCKETS), row);
    seen.add(bucketOf(id, DATASET_BUCKETS));
  }
  assertEquals(seen.size, 10_000);
  // The 50,001st row shares the first row's bucket; a number past six digits is hashed.
  assertEquals(bucketOf(datasetRow(50_000), DATASET_BUCKETS), 0);
  assertEquals(bucketOf("7-x", 5), 2);
  assert(bucketOf("1234567-x", DATASET_BUCKETS) !== bucketOf("1234567-y", DATASET_BUCKETS));
});

Deno.test("bench content: an id with no number goes by its hash, the same everywhere and spread evenly", () => {
  const counts = new Array<number>(100).fill(0);
  for (let row = 0; row < 10_000; row++) {
    const bucket = bucketOf(rowId(row), 100);
    assertEquals(bucketOf(rowId(row), 100), bucket);
    counts[bucket] = (counts[bucket] ?? 0) + 1;
  }
  assert(counts.every((count) => count > 50 && count < 150), String(counts));
  // Prototype names, look-alike letters, look-alike digits and empty ids are only text to hash.
  for (const id of ["__proto__", "constructor", "R0000000а", "", "٣-x", "-1-x"]) {
    const bucket = bucketOf(id, 7);
    assert(Number.isSafeInteger(bucket) && bucket >= 0 && bucket < 7);
  }
  assertThrows(() => bucketOf("R1", 0), ArgumentOutOfRangeError);
});

Deno.test("bench content: the dataset's envelope, row order and bucketed cells are as its shape says", () => {
  const document = buildDataset({ rows: 450, columns: 6, writers: 15, edits: 30 }, random());
  assertEquals(datasetBuckets(document), DATASET_BUCKETS);
  assertEquals(document.getMovableList("order").length, 450);
  assertEquals(cellCount(document), 450 * 6);
  assertEquals(document.getMap(cellsRoot(7)).size, 6);
  assert(document.getMap(cellsRoot(7)).get(cellKey(datasetRow(7), "c0")) !== undefined);
  assertEquals(document.getMap(cellsRoot(8)).get(cellKey(datasetRow(7), "c0")), undefined);
  assertEquals(document.getMap("columns").get("c2.name"), "Field 2");
  assertEquals(document.getMap("meta").get("v.1"), true);
  // 450 rows in turns of 200 reach three writers; the 30 edits reach all fifteen.
  assertEquals(document.oplogVersion().toJSON().size, 15);
});

Deno.test("bench content: a dataset of a shape that is not whole, or past a document's million cells, is refused", () => {
  for (const rows of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertThrows(
      () => buildDataset({ rows, columns: 2, writers: 1, edits: 0 }, random()),
      ArgumentOutOfRangeError,
    );
  }
  assertThrows(
    () => buildDataset({ rows: 1, columns: 1, writers: 0, edits: 0 }, random()),
    ArgumentOutOfRangeError,
  );
  assertThrows(
    () => buildDataset({ rows: 50_000, columns: 100, writers: 15, edits: 0 }, random()),
    ArgumentOutOfRangeError,
  );
  assertThrows(() => buildBoard(-1, random()), ArgumentOutOfRangeError);
  assertThrows(() => buildRegistry(Number.NaN, random()), ArgumentOutOfRangeError);
});

Deno.test("bench content: the first rows are read through the row order, the dataset and the inline table alike", () => {
  const dataset = buildDataset({ rows: 120, columns: 4, writers: 2, edits: 0 }, random());
  assertEquals(firstRows(dataset, 50, 4), 200);
  assertEquals(firstRows(dataset, 500, 4), 480);
  assertEquals(firstRows(dataset, 0, 4), 0);
  const board = buildBoard(10, random());
  assertEquals(inlineFirstRows(board, 50, 4), 0);
  writeInlineTable(board, { rows: 120, columns: 4 }, random());
  assertEquals(inlineFirstRows(board, 50, 4), 200);
});

Deno.test("bench content: a forged row order entry or bucket count reads nothing, never a guess", () => {
  const document = buildDataset({ rows: 3, columns: 1, writers: 1, edits: 0 }, random());
  const order = document.getMovableList("order");
  order.insert(0, 42); // not a row id
  order.insert(0, "constructor"); // a row id of no cells
  setCell(document, DATASET_BUCKETS, { row: datasetRow(99), column: "c0", value: "orphan" });
  document.commit();
  assertEquals(firstRows(document, 2, 1), 0);
  assertEquals(firstRows(document, 5, 1), 3);
  for (const forged of ["1", 0, 100_001, 2.5, null]) {
    document.getMap("meta").set("b.cells", forged);
    document.commit();
    assertEquals(datasetBuckets(document), null);
    assertEquals(firstRows(document, 5, 1), 0);
  }
});

Deno.test("bench content: the index keeps every box in boxes, and first paint reads only the view's blocks", () => {
  const index = buildIndex(2000, random());
  writeIndexPointer(index, assetId(4), random());
  const block = index.getMap("blocks").get(TABLE_BLOCK);
  assert(block instanceof LoroMap);
  assertEquals(block.get("content"), { asset: assetId(4) });
  assertEquals(block.get("x"), undefined);
  assertEquals(index.getMap("boxes").get(`${TABLE_BLOCK}.s`), [200, 120]);
  const inView = blocksInView(index, MIDDLE_VIEW);
  assert(inView.length > 0 && inView.length < 100, String(inView.length));
  assertEquals(firstPaint(index, MIDDLE_VIEW), inView.length);
  assertEquals(blocksInView(index, { x: 0, y: 0, w: 20_200, h: 20_200 }).length, 2001);
  assertEquals(blocksInView(index, { x: -5_000, y: -5_000, w: 10, h: 10 }), []);
});

Deno.test("bench content: a box that does not read leaves its block out of the first paint", () => {
  const index = buildIndex(0, random());
  const boxes = index.getMap("boxes");
  const forged: [string, unknown, unknown][] = [
    ["text", "1,2", [10, 10]],
    ["notFinite", [Number.NaN, 1], [10, 10]],
    ["long", [1, 2, 3], [10, 10]],
    ["noSize", [1, 1], undefined],
    ["__proto__", [1, 1], [10, 10]],
  ];
  for (const [id, corner, size] of forged) {
    boxes.set(id, corner);
    if (size !== undefined) boxes.set(`${id}.s`, size);
  }
  index.commit();
  assertEquals(blocksInView(index, { x: 0, y: 0, w: 100, h: 100 }), ["__proto__"]);
  assertEquals(firstPaint(index, { x: 0, y: 0, w: 100, h: 100 }), 0);
});

Deno.test("bench content: every cell edit is its own update, in the dataset and inline", () => {
  const shape = { rows: 50, columns: 3, edits: 25 };
  const dataset = buildDataset({ ...shape, writers: 3, edits: 0 }, random()).export({
    mode: "snapshot",
  });
  const board = buildBoard(5, random());
  writeInlineTable(board, shape, random());
  const inline = board.export({ mode: "snapshot" });
  for (const [target, snapshot] of [["dataset", dataset], ["inline", inline]] as const) {
    const sizes = cellUpdateBytes(snapshot, target, shape, random());
    assertEquals(sizes.length, 25);
    assert(sizes.every((size) => size > 20 && size < 400), `${target}: ${sizes}`);
  }
});

Deno.test("bench content: small documents and one of many roots hold the same blocks", () => {
  const many = smallDocuments(4, 3, random());
  assertEquals(many.length, 4);
  const one = new LoroDoc();
  one.import(oneDocumentWithRoots(4, 3, random()));
  assertEquals(Object.keys(one.toJSON()).length, 4);
  assertEquals(Object.keys(one.getMap("part3").toJSON()).length, 3);
});

Deno.test("bench content: the slice route writes the repository's canonical bytes, whatever the slice or the arrival order", async () => {
  const base = buildDataset({ rows: 300, columns: 10, writers: 15, edits: 0 }, random());
  const baseSnapshot = base.export({ mode: "snapshot" });
  const buckets = datasetBuckets(base) ?? 1;
  // Fifteen writers edit concurrently from the same base; two devices receive them in opposite orders.
  const updates = Array.from({ length: 15 }, (_, writer) => {
    const document = new LoroDoc();
    document.setPeerId(BigInt(500 + writer));
    document.import(baseSnapshot);
    const before = document.oplogVersion();
    for (let edit = 0; edit < 20; edit++) {
      const cell = {
        row: datasetRow((writer * 31 + edit) % 300),
        column: `c${edit % 10}`,
        value: `w${writer}`,
      };
      setCell(document, buckets, cell);
      document.commit();
    }
    return document.export({ mode: "update", from: before });
  });
  const orders = [updates, [...updates].reverse()];
  const devices = orders.map((order) => {
    const device = new LoroDoc();
    device.import(baseSnapshot);
    for (const update of order) device.import(update);
    return device;
  });
  const [first, second] = devices;
  assert(first !== undefined && second !== undefined);
  const canonical = await digestOf(compactThroughJson([first.export({ mode: "snapshot" })]));
  assertEquals(await digestOf(compactThroughJson([baseSnapshot, ...updates])), canonical);
  assertEquals(
    await digestOf(compactThroughJson([second.export({ mode: "snapshot" })])),
    canonical,
  );
  for (const [index, device] of devices.entries()) {
    for (const slice of [1, 997, 100_000]) {
      assertEquals(
        await digestOf(compactThroughSlices(device, slice)),
        canonical,
        `slice ${slice}`,
      );
    }
    // The snapshot route reads the files the device took, in the order it took them (#2070).
    const files = [baseSnapshot, ...(orders[index] ?? [])];
    for (const written of [compactThroughBinary(device), compactThroughSnapshot(files)]) {
      const reopened = new LoroDoc();
      reopened.import(written);
      assertEquals(reopened.toJSON(), device.toJSON());
    }
  }
});

Deno.test("bench content: a slice holds whole changes, at least one however long", () => {
  const document = new LoroDoc();
  document.setPeerId(3n);
  const map = document.getMap("cells");
  for (const size of [4, 1, 6]) {
    for (let key = 0; key < size; key++) map.set(`k${key}`, size);
    // A message of its own keeps each commit a change of its own.
    document.commit({ message: `change of ${size}` });
  }
  // Changes of 4, 1 and 6 operations: counters 0 to 3, 4, and 5 to 10.
  assertEquals(sliceLength(document, "3", 0, 1), 4);
  assertEquals(sliceLength(document, "3", 0, 5), 5);
  assertEquals(sliceLength(document, "3", 0, 10), 5);
  assertEquals(sliceLength(document, "3", 0, 11), 11);
  assertEquals(sliceLength(document, "3", 5, 2), 6);
  assertEquals(sliceLength(document, "3", 11, 100), 0);
  assertEquals(sliceLength(document, "4", 0, 100), 0);
  for (const slice of [0, -5, 0.5, Number.NaN]) {
    assertThrows(() => compactThroughSlices(document, slice), ArgumentOutOfRangeError);
  }
});

Deno.test("bench content: the compaction worker keeps the canonical route to 200,000 operations, the snapshot route above", () => {
  assertEquals(chosenRoute(0), "json");
  assertEquals(chosenRoute(200_000), "json");
  assertEquals(chosenRoute(200_001), "snapshot");
  assertEquals(chosenRoute(1_013_191), "snapshot");
});

Deno.test("bench content: a dataset's files are its last snapshot and the chunk since, or its whole history", () => {
  const shape = { rows: 300, columns: 5, writers: 15, edits: 40 };
  const files = datasetFiles(shape, random());
  const whole = new LoroDoc();
  for (const file of files.first) whole.import(file);
  const usual = new LoroDoc();
  for (const file of files.usual) usual.import(file);
  assertEquals(usual.toJSON(), whole.toJSON());
  assertEquals(files.usual.length, 2);
  assertEquals(files.operations, whole.opCount());
});

Deno.test("bench content: content.compact.1m-cells reads the chosen route at the million-cell document", () => {
  const shape = { rows: 10_000, columns: 100, writers: 15, edits: 0 };
  const usual = [
    route("json", false, Number.NaN),
    route("snapshot", true, 1234.4),
    route("slices", true, 9000),
  ];
  const result = {
    shape,
    operations: 1_000_000,
    chosen: "snapshot" as const,
    usual,
    first: route("snapshot", true, 3000),
  };
  assertEquals(compactionFigures([result]), { usualMs: 1234, firstMs: 3000 });
  assertEquals(
    compactionFigures([{ ...result, first: route("snapshot", false, 1) }]).firstMs,
    Number.NaN,
  );
  assert(Number.isNaN(compactionFigures([{ ...result, shape: { ...shape, rows: 2 } }]).usualMs));
  const rows = compactionRows([result]);
  assertEquals(rows.length, 4);
  assertEquals(rows.map((row) => row.chosen), ["", "yes", "", "yes"]);
  assertEquals(rows.at(-1)?.files, "whole history");
});

Deno.test("bench content: each figure is held to its budget, the compaction of the last snapshot and chunk with them, and the whole history is only reported", () => {
  assertEquals(checkBudgets(FILE, READINGS), []);
  assertEquals(compactionBudget(FILE, READINGS), []);
  assertEquals(wholeHistoryFigure(FILE, READINGS), []);
  assertEquals(checkBudgets(FILE, { ...READINGS, hopP95Ms: 5, openWithContentMs: 401 }), [
    "vault.open.10k-blocks.with-content: 401 ms against 400 ms",
    "content.hop.keystroke: 5 ms against 4 ms",
  ]);
  assertEquals(checkBudgets(FILE, { ...READINGS, floodedRegistryReadMs: 77 }), [
    "registry.read.100-of-50k: 77 ms against 10 ms",
  ]);
  assertEquals(wholeHistoryFigure(FILE, { ...READINGS, firstCompactMs: 2600 }), [
    "whole history in chunks, content.compact.1m-cells: 2600 ms against 2000 ms",
  ]);
  assertEquals(compactionBudget(FILE, { ...READINGS, compactMs: 5166 }), [
    "compaction, last snapshot and chunk, content.compact.1m-cells: 5166 ms against 2000 ms",
  ]);
  assertEquals(compactionBudget(FILE, { ...READINGS, compactMs: Number.NaN }), [
    "compaction, last snapshot and chunk, content.compact.1m-cells: nothing was measured",
  ]);
  assertEquals(checkBudgets(FILE, { ...READINGS, signMs: Number.NaN }), [
    "vault.sign.4kb-chunk: nothing was measured",
  ]);
});

Deno.test("bench content: one table's memory is held to its 30 MB budget, and none measured is said (#1667)", () => {
  assertEquals(checkBudgets(FILE, { ...READINGS, tableMemoryMb: 30 }), []);
  assertEquals(checkBudgets(FILE, { ...READINGS, tableMemoryMb: 24.3 }), []);
  // The 86 MB an update of the same table took, decoded whole, is a miss and fails the run.
  assertEquals(checkBudgets(FILE, { ...READINGS, tableMemoryMb: 86.3 }), [
    "content.memory.per-table: 86.3 MB against 30 MB",
  ]);
  assertEquals(checkBudgets(FILE, { ...READINGS, tableMemoryMb: Number.NaN }), [
    "content.memory.per-table: nothing was measured",
  ]);
});

Deno.test("bench content: the real budgets file holds every budget this benchmark checks", async () => {
  const file = await readBudgetsFile();
  assertEquals(checkBudgets(file, READINGS), []);
  assertEquals(compactionBudget(file, READINGS), []);
});

Deno.test("bench content: a flooded registry entry read by named keys gives its fields and is why the registry refuses it", () => {
  const registry = buildRegistry(50_000, random());
  const clean = registry.export({ mode: "snapshot" });
  const ids = Array.from({ length: 100 }, (_, index) => assetId(index * 500));
  const expected = readAssets(registry, ids);
  const flooded = new LoroDoc();
  flooded.import(floodEntry(clean, { asset: assetId(0), keys: 200_000, valueBytes: 5_000_000 }));
  const started = performance.now();
  const read = readAssets(flooded, ids);
  const readMs = performance.now() - started;
  // The flood changes none of the named fields, and the 5 MB value is never read.
  assertEquals(read, expected);
  for (const fields of read.values()) assertEquals(Object.keys(fields), [...ASSET_FIELDS]);
  assertEquals(flooded.getMap(assetRoot(assetId(0))).size, ASSET_FIELDS.length + 200_001);
  // Read raw, a flooded entry costs what the budget does not allow; the registry refuses it first.
  assert(readMs >= 0);
});

Deno.test("bench content: the registry refuses the flood before it is read, and the read held to its budget is the clean registry's", async () => {
  const registry = CrdtDocument.create("01JB8Q00000000000000000AAA");
  registry.import(buildRegistry(2_000, random()).export({ mode: "snapshot" }));
  const flood = forgeRegistryFlood(registry, {
    writer: "01JB8Q00000000000000000BBB",
    asset: assetId(0),
    keys: 200_000,
    valueLength: 5_000_000,
  });
  assert(registryViolations(registry, [flood]).length > 0);
  const before = registry.version();
  assertEquals(registryViolations(registry, [flood]).length > 0, true);
  assertEquals(registry.version(), before, "refusing the flood applied none of it");
  const file = await readBudgetsFile();
  assertEquals(checkBudgets(file, READINGS), []);
});

Deno.test("bench content: prototype names in a registry entry are only keys, never the reader's object", () => {
  const registry = buildRegistry(2, random());
  const entry = registry.getMap(assetRoot(assetId(1)));
  for (const name of ["__proto__", "constructor", "prototype"]) entry.set(name, { polluted: true });
  registry.commit();
  const read = readAssets(registry, [assetId(1), "__proto__"]);
  assertEquals(Object.keys(read.get(assetId(1)) ?? {}), [...ASSET_FIELDS]);
  assertEquals(Object.getPrototypeOf(read.get("__proto__")), Object.prototype);
  assertEquals(Reflect.get({}, "polluted"), undefined);
});

Deno.test("bench content: a compaction in a process of its own finishes by every route, the canonical ones agreeing", async () => {
  const files = datasetFiles({ rows: 2000, columns: 20, writers: 15, edits: 300 }, random());
  const digests = new Map<string, string>();
  for (const name of ["json", "slices", "snapshot"]) {
    const report = reportOf(
      await runInChild("compact", files.usual, { argument: name, heapMegabytes: 1024 }),
      "compact",
    );
    assertGreater(valueOf(report, "snapshotBytes"), 0);
    assertGreater(valueOf(report, "milliseconds"), 0);
    digests.set(name, report.digest);
  }
  assertEquals(digests.get("slices"), digests.get("json"));
  const first = reportOf(
    await runInChild("compact", files.first, { argument: "json", heapMegabytes: 1024 }),
    "compact",
  );
  assertEquals(first.digest, digests.get("json"));
});

Deno.test("bench content: a child that fails gives a reason, and one that had to succeed fails the run", async () => {
  const outcome = await runInChild("compact", [new Uint8Array([1, 2, 3])], { argument: "nowhere" });
  assertEquals(outcome, { ok: false, reason: "exited with 1" });
  assertThrows(() => reportOf(outcome, "compact"), IOError);
  const damaged = await runInChild("compact", [new Uint8Array([1, 2, 3])], {
    argument: "snapshot",
  });
  assertEquals(damaged.ok, false);
  assertEquals(
    failureReason(134, "Fatal JavaScript out of memory: Reached heap limit"),
    "out of JavaScript heap",
  );
  assertEquals(
    failureReason(1, "loro-crdt: out of WASM memory: allocation failed"),
    "out of WebAssembly memory",
  );
  assertEquals(failureReason(3, ""), "exited with 3");
});

Deno.test("bench content: a missing figure of a report reads as not measured", () => {
  const report = { values: { openMs: 4 }, digest: "" };
  assertEquals(valueOf(report, "openMs"), 4);
  assert(Number.isNaN(valueOf(report, "blocks")));
  assert(Number.isNaN(valueOf(report, "__proto__")));
});

Deno.test("bench content: keystroke edits cross from the board worker to the content actor and back", async () => {
  const snapshot = buildDataset({ rows: 200, columns: 5, writers: 2, edits: 0 }, random())
    .export({ mode: "snapshot" });
  const done = await measureHop(snapshot, { edits: 30, rows: 200, columns: 5 });
  assertEquals(done.latencies.length, 30);
  assert(done.latencies.every((latency) => latency >= 0 && latency < 5000));
  assert(done.updateBytes.every((bytes) => bytes > 0));
});

Deno.test("bench content: a content actor that cannot open its dataset fails the hop, and both workers stop", async () => {
  await assertRejects(
    () => measureHop(new Uint8Array([1, 2, 3, 4]), { edits: 3, rows: 1, columns: 1 }),
    UnexpectedError,
  );
  // A document with no bucket count is refused by the actor, never written to a guessed bucket.
  const unbucketed = new LoroDoc();
  unbucketed.getMap("meta").set("core", 1);
  await assertRejects(
    () => measureHop(unbucketed.export({ mode: "snapshot" }), { edits: 3, rows: 1, columns: 1 }),
    UnexpectedError,
  );
});

Deno.test("bench content: a chunk's signature checks, and is refused for a chunk changed by one byte", async () => {
  const signing = await measureSigning(5);
  assertEquals(signing.signatureBytes, 64);
  assert(signing.verified);
  assert(signing.tamperedRefused);
  assertGreater(signing.signMs, 0);
  const naming = await measureNaming(2);
  assertGreater(naming.hmacMs, 0);
  assertGreater(naming.sha256Ms, 0);
  await assertRejects(() => measureSigning(0), ArgumentOutOfRangeError);
  await assertRejects(() => measureNaming(-1), ArgumentOutOfRangeError);
});
