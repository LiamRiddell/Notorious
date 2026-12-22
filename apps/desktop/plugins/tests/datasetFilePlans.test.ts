/**
 * The row file commands of a table that shows a dataset (#1668, ADR-0477 §3, ADR-0486): attach,
 * set whole, move, remove and cover run as plans in the dataset's actor, each reading the row's
 * files as they are when it runs, so two writers attaching to one row both keep their files. A
 * row's cover is its first picture. Every input is read again (it comes from an agent): a row
 * that is not there, an asset of the older blob form, a file named twice, more than 20 files, a
 * file the row does not hold, a cover that is not a picture and prototype names refuse the whole
 * command by name with nothing applied.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  applyContentEdits,
  ContentPlanRefusal,
  type CrdtDocument,
  createContentDocument,
  planDocumentOf,
} from "@notorious/model";
import { DATASET } from "@notorious/plugin-tables/model";

const DATASET_PLANS = DATASET.plans ?? {};

const FIRST = "01JB8Q6Z3V4K5M6N7P8Q9R0S1A";
const SECOND = "01JB8Q6Z3V4K5M6N7P8Q9R0S1B";
const THIRD = "01JB8Q6Z3V4K5M6N7P8Q9R0S1C";

/**
 * A file as a command names it, with the name and size an older command carried.
 */
function file(id: string, extension = "png") {
  return { asset: `${id}.${extension}`, name: `file.${extension}`, bytes: 10 };
}

/**
 * A dataset of two rows.
 */
function dataset(): CrdtDocument {
  const document = createContentDocument(DATASET, 1, "01JB8Q000000000000000000AA");
  applyContentEdits(document, DATASET, [
    { operation: "set", root: "rows", key: "0-a", value: {} },
    { operation: "set", root: "rows", key: "1-b", value: {} },
  ]);
  document.commit("test.seed");
  return document;
}

/**
 * Runs plan `name` with `input` against `document` and applies what it answers.
 */
function run(document: CrdtDocument, name: string, input: unknown): void {
  const plan = DATASET_PLANS[name];
  assert(plan !== undefined, name);
  applyContentEdits(document, DATASET, plan(planDocumentOf(document, DATASET), input));
  document.commit(`test.${name}`);
}

/**
 * The asset ids row `row` holds, in the order the row shows them.
 */
function filesOf(document: CrdtDocument, row: string): string[] {
  const view = planDocumentOf(document, DATASET);
  const held = view.page("files", 0, 1_000).filter((entry) => entry.key.startsWith(`${row}.`));
  return held
    .map((entry) => ({
      id: entry.key.slice(row.length + 1),
      place: Number(view.get("fileOrder", entry.key)),
    }))
    .toSorted((left, right) => left.place - right.place)
    .map((each) => each.id);
}

Deno.test("dataset file plans: files attach in order, each once, and a second attach adds to the end", () => {
  const document = dataset();
  run(document, "row.attach", { row: "0-a", files: [file(FIRST), file(SECOND, "pdf")] });
  assertEquals(filesOf(document, "0-a"), [FIRST, SECOND]);
  // A file the row holds is left where it is; a new one goes last.
  run(document, "row.attach", { row: "0-a", files: [file(FIRST), file(THIRD, "csv")] });
  assertEquals(filesOf(document, "0-a"), [FIRST, SECOND, THIRD]);
  assertEquals(filesOf(document, "1-b"), []);
  const view = planDocumentOf(document, DATASET);
  assertEquals(view.get("files", `0-a.${FIRST}`), { asset: FIRST });
});

Deno.test("dataset file plans: two writers attaching to one row both keep their files", () => {
  const first = dataset();
  const second = createContentDocument(DATASET, 1, "01JB8Q000000000000000000AA");
  second.import(first.exportSince(null));
  run(first, "row.attach", { row: "0-a", files: [file(FIRST)] });
  run(second, "row.attach", { row: "0-a", files: [file(SECOND)] });
  first.import(second.exportSince(null));
  second.import(first.exportSince(null));
  for (const document of [first, second]) {
    assertEquals(filesOf(document, "0-a").toSorted(), [FIRST, SECOND]);
  }
});

Deno.test("dataset file plans: a file moves, is removed, and the cover is the first picture", () => {
  const document = dataset();
  run(document, "row.attach", {
    row: "0-a",
    files: [file(FIRST), file(SECOND, "pdf"), file(THIRD)],
  });
  run(document, "row.file.move", { row: "0-a", asset: `${THIRD}.png`, to: 0 });
  assertEquals(filesOf(document, "0-a"), [THIRD, FIRST, SECOND]);
  run(document, "row.file.move", { row: "0-a", asset: `${THIRD}.png`, to: 19 });
  assertEquals(filesOf(document, "0-a"), [FIRST, SECOND, THIRD]);
  run(document, "row.cover", { row: "0-a", asset: `${THIRD}.png` });
  assertEquals(filesOf(document, "0-a"), [THIRD, FIRST, SECOND]);
  run(document, "row.file.remove", { row: "0-a", asset: `${FIRST}.png` });
  assertEquals(filesOf(document, "0-a"), [THIRD, SECOND]);
  const view = planDocumentOf(document, DATASET);
  assertEquals(view.get("files", `0-a.${FIRST}`), undefined);
  assertEquals(view.get("fileOrder", `0-a.${FIRST}`), undefined);
});

Deno.test("dataset file plans: a row's files are set whole, taking away those left out, a cover first", () => {
  const document = dataset();
  run(document, "row.attach", { row: "0-a", files: [file(FIRST), file(SECOND)] });
  run(document, "row.files", {
    row: "0-a",
    files: [file(THIRD, "csv"), { ...file(SECOND), cover: true }],
  });
  assertEquals(filesOf(document, "0-a"), [SECOND, THIRD]);
  run(document, "row.files", { row: "0-a", files: [] });
  assertEquals(filesOf(document, "0-a"), []);
});

Deno.test("dataset file plans: a row, an asset or a count that does not fit is refused by name and nothing applies", () => {
  // Two files are held; each input below must be refused and leave them as they are.
  const document = dataset();
  run(document, "row.attach", { row: "0-a", files: [file(FIRST), file(SECOND, "pdf")] });
  const before = JSON.stringify(filesOf(document, "0-a"));
  const plans = (name: string, input: unknown) =>
    DATASET_PLANS[name]?.(planDocumentOf(document, DATASET), input);
  const sha = `${"ab".repeat(32)}.png`;
  const many = Array.from({ length: 21 }, (_, at) => file(`01JB8Q6Z3V4K5M6N7P8Q9R0S${at + 10}`));
  const refused: [string, unknown][] = [
    ["row.attach", { row: "9-z", files: [file(THIRD)] }],
    ["row.attach", { row: "0-a", files: [{ asset: sha }] }],
    ["row.attach", { row: "0-a", files: [file(THIRD), file(THIRD)] }],
    ["row.attach", { row: "0-a", files: many.slice(0, 19) }],
    ["row.files", { row: "0-a", files: many }],
    ["row.file.move", { row: "0-a", asset: `${THIRD}.png`, to: 0 }],
    ["row.file.remove", { row: "0-a", asset: `${THIRD}.png` }],
    ["row.cover", { row: "0-a", asset: `${SECOND}.pdf` }],
    ["row.cover", { row: "0-a", asset: null }],
    ["row.cover", { row: "0-a", asset: `${THIRD}.png` }],
    ["row.attach", { row: "0-a", files: "not a list" }],
    ["row.attach", null],
  ];
  for (const [name, input] of refused) {
    assertThrows(
      () => plans(name, input),
      ContentPlanRefusal,
      "",
      `${name} ${JSON.stringify(input)}`,
    );
  }
  assertEquals(JSON.stringify(filesOf(document, "0-a")), before);
});

Deno.test("dataset file plans: prototype names are no rows, no assets and no keys", () => {
  const document = dataset();
  for (const word of PROTOTYPE_WORDS) {
    for (const name of ["row.attach", "row.file.remove", "row.cover", "row.file.move"]) {
      const input = { row: word, asset: word, to: 0, files: [{ asset: word }] };
      assertThrows(
        () => DATASET_PLANS[name]?.(planDocumentOf(document, DATASET), input),
        ContentPlanRefusal,
      );
    }
  }
  assertEquals(filesOf(document, "0-a"), []);
});

Deno.test("dataset file plans: a removed row takes its files' places with it and leaves another row's", () => {
  const document = dataset();
  run(document, "row.attach", { row: "0-a", files: [file(FIRST), file(SECOND)] });
  run(document, "row.attach", { row: "1-b", files: [file(THIRD)] });
  run(document, "row.remove", { rows: ["0-a"] });
  const view = planDocumentOf(document, DATASET);
  assertEquals(view.size("files"), 1);
  assertEquals(view.size("fileOrder"), 1);
  assertEquals(filesOf(document, "1-b"), [THIRD]);
});
