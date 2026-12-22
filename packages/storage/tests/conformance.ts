/**
 * @module
 * `@notorious/storage/conformance`: the suite every storage adapter passes (#1422, ADR-0333),
 * so the vault reads and writes the same through any of them. An adapter's own test file calls
 * `storageConformance` with a way to open a fresh, empty storage, and every case runs against it:
 * the ordinary operations, the boundaries (an empty file, the size limit, the deepest path), and
 * hostile and unlucky inputs (paths escaping the vault, look-alike and script-shaped names,
 * prototype names, oversized files, values that are not bytes, a create racing another, a full
 * disk, and storage taken away while open). An adapter's own quirks (links, a folder moved on
 * disk, a server's answers) are tested beside the suite, in its own package.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import { expectPrototypeUntouched, PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  createText,
  hasFile,
  MAX_PATH_DEPTH,
  readText,
  StorageExistsError,
  StorageFailedError,
  StorageMissingError,
  StorageTooLargeError,
  VaultFenceError,
  VaultPathError,
  type VaultStorage,
} from "../module.ts";

/**
 * How the suite opens an adapter: the size limit it is opened with, kept small so the oversized
 * case needs only a few bytes.
 */
export interface ConformanceOptions {
  /**
   * The largest file the storage may take or give, in bytes.
   */
  readonly maxFileBytes: number;
}

/**
 * One fresh, empty storage the suite runs a case against, and the faults it can stand in for.
 */
export interface ConformanceSubject {
  readonly storage: VaultStorage;
  /**
   * Fills the backend up, as a disk does: the next create fails as a full disk does, partway
   * through its bytes where the backend writes them in parts.
   */
  readonly fillUp: () => void;
  /**
   * Takes the storage away while it is open, as a vault folder moved or a server gone is.
   */
  readonly takeAway: () => Promise<void>;
  /**
   * Removes everything the subject made.
   */
  readonly close: () => Promise<void>;
}

/**
 * Opens a fresh, empty subject with the given options.
 */
export type OpenSubject = (options: ConformanceOptions) => Promise<ConformanceSubject>;

/**
 * The size limit every case opens its storage with.
 */
export const CONFORMANCE_LIMIT = 4096;

/**
 * Names a vault never takes, each refused as a path: look-alike, invisible, script-shaped and
 * reserved ones, beside the path escapes of the test kit.
 */
export const HOSTILE_NAMES: readonly string[] = [
  ...PATH_ESCAPES,
  ...TEXT_EDGES,
  "cаfe.bin",
  "café.bin",
  "a/./b",
  "a//b",
  "a/",
  "/",
  "trailing.",
  ".hidden",
  "a b",
  "CON",
  "nul.txt",
  "COM1.json",
  "__proto__",
  "a/__proto__/b",
  "x".repeat(600),
  Array.from({ length: MAX_PATH_DEPTH + 1 }, () => "d").join("/"),
];

const ENCODER = new TextEncoder();

/**
 * Bytes `0, 1, 2, ...` of length `length`, so a part out of place shows in a comparison.
 */
function counting(length: number, start = 0): Uint8Array {
  return Uint8Array.from({ length }, (_, i) => (start + i) % 256);
}

/**
 * Runs `run` against a fresh subject and closes it afterwards, whatever happens.
 */
async function withSubject(
  open: OpenSubject,
  run: (subject: ConformanceSubject) => Promise<void>,
): Promise<void> {
  const subject = await open({ maxFileBytes: CONFORMANCE_LIMIT });
  try {
    await run(subject);
  } finally {
    await subject.close();
  }
}

/**
 * The names a listing shows, in its order.
 */
async function names(storage: VaultStorage, folder: string): Promise<string[]> {
  return (await storage.list(folder)).map((entry) => entry.name);
}

async function createsOnceAndReadsBack({ storage }: ConformanceSubject): Promise<void> {
  const bytes = counting(300);
  await storage.create("docs/A1/changes/R1/000001.chg", bytes);
  assertEquals(await storage.read("docs/A1/changes/R1/000001.chg"), bytes);
  await assertRejects(
    () => storage.create("docs/A1/changes/R1/000001.chg", counting(10, 7)),
    StorageExistsError,
  );
  assertEquals(await storage.read("docs/A1/changes/R1/000001.chg"), bytes, "never replaced");
  await createText(storage, "notorious.json", "{}\n");
  assertEquals(await readText(storage, "notorious.json"), "{}\n");
  await storage.create("empty.bin", new Uint8Array());
  assertEquals((await storage.read("empty.bin")).byteLength, 0);
}

async function listsSortedAndImpliesFolders({ storage }: ConformanceSubject): Promise<void> {
  assertEquals(await storage.list(""), [], "a new storage holds nothing");
  // No two names differ only in case, since Windows keeps them as one file.
  for (const name of ["b.bin", "a.bin", "c/x.bin", "a-z.bin", "a.z.bin"]) {
    await storage.create(`f/${name}`, counting(3));
  }
  assertEquals(await storage.list(""), [{ name: "f", isFolder: true }]);
  assertEquals(await storage.list("f"), [
    { name: "a-z.bin", isFolder: false },
    { name: "a.bin", isFolder: false },
    { name: "a.z.bin", isFolder: false },
    { name: "b.bin", isFolder: false },
    { name: "c", isFolder: true },
  ]);
  assertEquals(await storage.list("nothing"), [], "a folder not there lists as empty");
  assertEquals(await storage.list("f/a.bin"), [], "a file lists as empty");
  assert(await hasFile(storage, "f/c/x.bin"));
  assert(!(await hasFile(storage, "f/c")), "a folder is not a file");
  assert(!(await hasFile(storage, "f/none.bin")));
}

async function refusesMissingAndFolders({ storage }: ConformanceSubject): Promise<void> {
  await assertRejects(() => storage.read("none.bin"), StorageMissingError);
  await assertRejects(() => storage.read("none/inside.bin"), StorageMissingError);
  await storage.create("folder/inside.bin", counting(4));
  const read = await assertRejects(() => storage.read("folder"), VaultFenceError);
  assertEquals(read.problem, "not_a_file");
  const removed = await assertRejects(() => storage.remove("folder"), VaultFenceError);
  assertEquals(removed.problem, "not_a_file");
  await assertRejects(() => storage.create("folder", counting(1)), StorageExistsError);
  const under = await assertRejects(
    () => storage.create("folder/inside.bin/deeper.bin", counting(1)),
    VaultFenceError,
  );
  assertEquals(under.problem, "not_a_folder", "a file stands where a folder is needed");
  assertEquals(await storage.read("folder/inside.bin"), counting(4), "left as it was");
}

async function removesOwnFiles({ storage }: ConformanceSubject): Promise<void> {
  await storage.create("docs/A1/changes/R1/000001.chg", counting(5));
  await storage.create("docs/A1/changes/R1/000002.chg", counting(6));
  assertEquals(await storage.remove("docs/A1/changes/R1/000001.chg"), true);
  assertEquals(await storage.remove("docs/A1/changes/R1/000001.chg"), false, "already gone");
  assertEquals(await storage.remove("never/there.bin"), false);
  await assertRejects(() => storage.read("docs/A1/changes/R1/000001.chg"), StorageMissingError);
  assertEquals(await names(storage, "docs/A1/changes/R1"), ["000002.chg"]);
  // A removed name is free again, as compaction leaves it.
  await storage.create("docs/A1/changes/R1/000001.chg", counting(2));
  assertEquals(await storage.read("docs/A1/changes/R1/000001.chg"), counting(2));
}

async function refusesHostilePaths({ storage }: ConformanceSubject): Promise<void> {
  for (const path of HOSTILE_NAMES) {
    const shown = JSON.stringify(path.slice(0, 40));
    await assertRejects(() => storage.read(path), VaultPathError, undefined, shown);
    await assertRejects(() => storage.create(path, counting(1)), VaultPathError, undefined, shown);
    await assertRejects(() => storage.remove(path), VaultPathError, undefined, shown);
    if (path !== "") {
      await assertRejects(() => storage.list(path), VaultPathError, undefined, shown);
    }
  }
  for (const path of [42, null, undefined, {}, ["a"], Symbol("a")]) {
    await assertRejects(() => Reflect.apply(storage.read, storage, [path]), VaultPathError);
    await assertRejects(() => Reflect.apply(storage.list, storage, [path]), VaultPathError);
  }
  assertEquals(await storage.list(""), [], "nothing was made");
}

async function keepsPrototypeNames({ storage }: ConformanceSubject): Promise<void> {
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS.filter((word) => !word.startsWith("_"))) {
      await createText(storage, `files/${word}`, word);
      await createText(storage, `folders/${word}/${word}`, word);
      assertEquals(await readText(storage, `files/${word}`), word);
      assertEquals(await readText(storage, `folders/${word}/${word}`), word);
      await assertRejects(() => createText(storage, `files/${word}`, "again"), StorageExistsError);
    }
    assertEquals(await names(storage, "folders/constructor"), ["constructor"]);
    assert(await hasFile(storage, "files/toString"));
    assert(!(await hasFile(storage, "folders/valueOf/missing")));
  });
}

async function refusesOversizedFiles({ storage }: ConformanceSubject): Promise<void> {
  const refused = await assertRejects(
    () => storage.create("big.bin", counting(CONFORMANCE_LIMIT + 1)),
    StorageTooLargeError,
  );
  assertEquals(refused.context["limit"], CONFORMANCE_LIMIT);
  assertEquals(await storage.list(""), [], "nothing written");
  await storage.create("edge.bin", counting(CONFORMANCE_LIMIT));
  assertEquals(await storage.read("edge.bin"), counting(CONFORMANCE_LIMIT), "the limit fits");
  const deepest = Array.from({ length: MAX_PATH_DEPTH }, (_, i) => `d${i}`).join("/");
  await storage.create(deepest, counting(1));
  assertEquals(await storage.read(deepest), counting(1), "the deepest path fits");
}

async function refusesWhatIsNotBytes({ storage }: ConformanceSubject): Promise<void> {
  for (
    const data of [
      "text",
      null,
      undefined,
      7,
      [1, 2],
      new ArrayBuffer(4),
      new DataView(new ArrayBuffer(2)),
    ]
  ) {
    await assertRejects(
      () => Reflect.apply(storage.create, storage, ["data.bin", data]),
      ArgumentError,
    );
  }
  assertEquals(await storage.list(""), [], "nothing written");
}

async function neverChangedByCallers({ storage }: ConformanceSubject): Promise<void> {
  const given = ENCODER.encode("written once");
  await storage.create("once.txt", given);
  given.fill(0);
  const first = await storage.read("once.txt");
  first.fill(1);
  assertEquals(await readText(storage, "once.txt"), "written once");
}

async function oneOfRacingCreatesWins({ storage }: ConformanceSubject): Promise<void> {
  const writers = Array.from({ length: 12 }, (_, i) => counting(64, i));
  const outcomes = await Promise.allSettled(
    writers.map((bytes) => storage.create("blobs/same.bin", bytes)),
  );
  const won = outcomes.flatMap((outcome, i) => outcome.status === "fulfilled" ? [i] : []);
  assertEquals(won.length, 1, "exactly one create wins");
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") assert(outcome.reason instanceof StorageExistsError);
  }
  assertEquals(await storage.read("blobs/same.bin"), writers[won[0] ?? 0]);
  // Creates of different files in one new folder all succeed, each whole.
  await Promise.all(writers.map((bytes, i) => storage.create(`fresh/sub/${i}.bin`, bytes)));
  for (const [i, bytes] of writers.entries()) {
    assertEquals(await storage.read(`fresh/sub/${i}.bin`), bytes);
  }
  assertEquals(await names(storage, "blobs"), ["same.bin"], "no half-written file is listed");
}

async function fullDiskLeavesNoFile(subject: ConformanceSubject): Promise<void> {
  const { storage } = subject;
  await storage.create("kept.bin", counting(100));
  subject.fillUp();
  const refused = await assertRejects(
    () => storage.create("docs/A1/new.bin", counting(CONFORMANCE_LIMIT)),
    StorageFailedError,
  );
  assertEquals(refused.problem, "full");
  await assertRejects(() => storage.read("docs/A1/new.bin"), StorageMissingError);
  assertEquals(await names(storage, "docs/A1"), [], "no part of the file under its name");
  assertEquals(await storage.read("kept.bin"), counting(100), "what was there stays");
}

async function stopsOnceTakenAway(subject: ConformanceSubject): Promise<void> {
  const { storage } = subject;
  await storage.create("a.bin", counting(1));
  await subject.takeAway();
  for (
    const run of [
      () => storage.read("a.bin"),
      () => storage.create("b.bin", counting(1)),
      () => storage.remove("a.bin"),
      () => storage.list(""),
      () => storage.list("docs"),
    ]
  ) {
    assertEquals((await assertRejects(run, VaultFenceError)).problem, "vault_moved");
  }
}

/**
 * Every case of the suite, by what it holds the adapter to.
 */
const CASES: readonly [string, (subject: ConformanceSubject) => Promise<void>][] = [
  ["creates a file once, whole, reads it back and never replaces it", createsOnceAndReadsBack],
  [
    "lists a folder sorted, with folders implied by the files in them",
    listsSortedAndImpliesFolders,
  ],
  [
    "refuses a missing file, a folder read as a file and a file used as a folder",
    refusesMissingAndFolders,
  ],
  ["removes a file once and frees its name", removesOwnFiles],
  [
    "refuses paths escaping the vault and names no vault takes, touching nothing",
    refusesHostilePaths,
  ],
  ["keeps prototype names as plain names and leaves Object.prototype alone", keepsPrototypeNames],
  ["refuses a file past its limit and takes one at it", refusesOversizedFiles],
  ["refuses content that is not bytes", refusesWhatIsNotBytes],
  ["is never changed by a caller holding the bytes it gave or got", neverChangedByCallers],
  ["lets exactly one of racing creates of a path win", oneOfRacingCreatesWins],
  ["leaves no file when the disk fills up partway", fullDiskLeavesNoFile],
  ["stops every operation once taken away", stopsOnceTakenAway],
];

/**
 * Registers the conformance suite for one adapter: a test for every case, each against a fresh
 * subject that `open` makes.
 */
export function storageConformance(adapter: string, open: OpenSubject): void {
  for (const [name, run] of CASES) {
    Deno.test(`${adapter} conformance: ${name}`, () => withSubject(open, run));
  }
}
