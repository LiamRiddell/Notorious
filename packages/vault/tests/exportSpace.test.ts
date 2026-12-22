/**
 * @module
 * The export's check of the drive's free space (#1381): what an export will write is added up in
 * whole clusters before anything is written, an export that will not fit is refused whole with
 * both sizes, a free space that is not known lets it go on, and a drive that fills while it
 * writes keeps what was written and says so.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { eventually, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { LimitExceededError } from "@notorious/validation/errors";
import {
  checkSpace,
  CLUSTER_BYTES,
  DENO_DISK,
  type ExportDisk,
  exportSize,
  ExportSpaceError,
  readableBytes,
  twoSizes,
  utf8Length,
  writeExport,
} from "../module.ts";
import { handleExportMessage } from "../src/exportWriter.ts";

const KB = 1024;
const MB = 1024 * KB;
const GB = 1024 * MB;

/**
 * Runs `test` with a new empty folder, removed after.
 */
async function inFolder(test: (folder: string) => Promise<void>): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-export-space-" });
  try {
    await test(folder);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

/**
 * The names in `folder`, sorted.
 */
async function namesIn(folder: string): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(folder)) names.push(entry.name);
  return names.sort();
}

Deno.test("export space: text is counted as the UTF-8 the export writes", () => {
  assertEquals(utf8Length(""), 0);
  assertEquals(utf8Length("abc"), 3);
  assertEquals(utf8Length("\u00e9"), 2);
  assertEquals(utf8Length("\u20ac"), 3);
  assertEquals(utf8Length("\u{1F600}"), 4);
  // A broken character is written as U+FFFD, three bytes, alone or at the end.
  assertEquals(utf8Length("\uD800"), 3);
  assertEquals(utf8Length("a\uDC00b"), 5);
  assertEquals(utf8Length("\uD800\uD800\uDC00"), 7);
  for (const text of ["Trip budget", "\u0430dmin", "<script>alert(1)</script>", "\u202Eevil"]) {
    assertEquals(utf8Length(text), new TextEncoder().encode(text).byteLength, text);
  }
});

Deno.test("export space: each file takes whole clusters, an empty one too, and each folder one", async () => {
  await inFolder(async (folder) => {
    assertEquals(await exportSize(folder, [{ name: "a.md", text: "" }]), CLUSTER_BYTES);
    assertEquals(await exportSize(folder, [{ name: "a.md", text: "x" }]), CLUSTER_BYTES);
    assertEquals(
      await exportSize(folder, [{ name: "a.md", text: "x".repeat(CLUSTER_BYTES + 1) }]),
      2 * CLUSTER_BYTES,
    );
    // Two files in one new folder, and one in a folder inside it: three files and two folders.
    const project = [
      { name: "Japan/Plan.canvas", text: "{}" },
      { name: "Japan/Budget.canvas", text: "{}" },
      { name: "Japan/Kyoto/Temples.canvas", text: "{}" },
    ];
    assertEquals(await exportSize(folder, project), 5 * CLUSTER_BYTES);
    const rendered = [{ name: "Trip.png", rendered: new Uint8Array(3 * CLUSTER_BYTES) }];
    assertEquals(await exportSize(folder, rendered), 3 * CLUSTER_BYTES);
  });
});

Deno.test("export space: a picture already beside the board at its size is not counted again", async () => {
  await inFolder(async (folder) => {
    const picture = new Uint8Array(10 * CLUSTER_BYTES).fill(7);
    const files = [{ name: "Trip.canvas", text: "{}" }, { name: "images/abc.png", bytes: picture }];
    assertEquals(await exportSize(folder, files), 12 * CLUSTER_BYTES);
    await Deno.mkdir(join(folder, "images"));
    await Deno.writeFile(join(folder, "images", "abc.png"), picture);
    assertEquals(await exportSize(folder, files), 2 * CLUSTER_BYTES);
    // A file of that name at another size is replaced by nothing and counted: the export refuses
    // it later, never reading it as kept.
    await Deno.writeFile(join(folder, "images", "abc.png"), new Uint8Array(3));
    assertEquals(await exportSize(folder, files), 12 * CLUSTER_BYTES);
    // A collection's pictures go into a fresh folder, so nothing there is kept.
    const collection = [{ name: "Vault/images/abc.png", bytes: picture }];
    assertEquals(await exportSize(folder, collection), 12 * CLUSTER_BYTES);
  });
});

Deno.test("export space: sizes read as a person reads them, past 4 GB too", () => {
  assertEquals(readableBytes(0), "0 bytes");
  assertEquals(readableBytes(1), "1 byte");
  assertEquals(readableBytes(1023), "1023 bytes");
  assertEquals(readableBytes(KB), "1 KB");
  assertEquals(readableBytes(240 * MB), "240 MB");
  assertEquals(readableBytes(240 * MB + 1), "241 MB");
  assertEquals(readableBytes(240 * MB + 1, false), "240 MB");
  assertEquals(readableBytes(4.5 * GB), "4.5 GB");
  assertEquals(readableBytes(6 * GB + 1), "6.1 GB");
  assertEquals(readableBytes(6 * GB + 1, false), "6.0 GB");
  assertEquals(readableBytes(5 * 1024 * GB), "5.0 TB");
  assertEquals(twoSizes(240 * MB, 120 * MB), ["240 MB", "120 MB"]);
  assertEquals(twoSizes(6 * GB, 5.5 * GB), ["6.0 GB", "5.5 GB"]);
  // Close sizes never read the same: what is needed rounds up and what is free rounds down.
  const [need, have] = twoSizes(240 * MB + 1, 240 * MB - 1);
  assert(need !== have, `${need} and ${have}`);
  assertEquals(twoSizes(10, -5), ["10 bytes", "0 bytes"]);
});

Deno.test("export space: an export that will not fit is refused whole, with both sizes, before anything is written", async () => {
  await inFolder(async (folder) => {
    const files = [
      { name: "Plan.md", text: "x".repeat(2 * MB) },
      { name: "Budget.md", text: "y".repeat(MB) },
    ];
    const refused = await assertRejects(
      () => writeExport(folder, files, () => {}, { free: 2 * MB }),
      ExportSpaceError,
      "The export needs 3 MB; the drive has 2 MB free",
    );
    assert(refused instanceof LimitExceededError);
    assertEquals(refused.code, "export.no-space");
    assertEquals(refused.needed, 3 * MB);
    assertEquals(refused.free, 2 * MB);
    assertEquals(await namesIn(folder), [], "nothing was written");
    // Exactly enough is enough.
    const needed = await exportSize(folder, files);
    assertEquals(await writeExport(folder, files, () => {}, { free: needed }), [
      "Plan.md",
      "Budget.md",
    ]);
  });
});

Deno.test("export space: a free space that is not known lets the export go on", async () => {
  await inFolder(async (folder) => {
    for (const free of [null, undefined]) {
      const written = await writeExport(folder, [{ name: "a.md", text: "x" }], () => {}, { free });
      assert(written.length === 1, String(free));
    }
    await checkSpace(folder, [{ name: "b.md", text: "x" }], null);
  });
});

Deno.test("export space: sizes past 4 GB are compared whole, never wrapped", async () => {
  await inFolder(async (folder) => {
    const files = [{ name: "a.md", text: "x" }];
    // 2^32 + 1 bytes free holds a small export; a 32-bit read of it would say 1 byte.
    await checkSpace(folder, files, 2 ** 32 + 1);
    await checkSpace(folder, files, Number.MAX_SAFE_INTEGER);
    const refused = await assertRejects(() => checkSpace(folder, files, 0), ExportSpaceError);
    assertEquals(
      refused.message.startsWith("The export needs 4 KB; the drive has 0 bytes free"),
      true,
    );
  });
});

Deno.test("export space: the worker refuses an export that will not fit with its typed error, nothing written", async () => {
  await inFolder(async (folder) => {
    const replies: unknown[] = [];
    const message = {
      type: "export.write",
      id: 9,
      folder,
      files: [{ name: "Plan.md", text: "x".repeat(300 * KB) }],
      free: 120 * KB,
    };
    assertEquals(handleExportMessage(message, (reply) => replies.push(reply)), true);
    await eventually(() => replies.length > 0, "the worker's answer");
    const [reply] = replies;
    assertEquals(Reflect.get(Object(reply), "type"), "error");
    assertEquals(Reflect.get(Object(reply), "id"), 9);
    const text = String(Reflect.get(Object(reply), "message"));
    assert(text.startsWith("The export needs 300 KB; the drive has 120 KB free"), text);
    const wire = Reflect.get(Object(reply), "error");
    assertEquals(Reflect.get(Object(wire), "code"), "export.no-space");
    assertEquals(await namesIn(folder), []);
  });
});

Deno.test("export space: hostile: a free space that is not a whole count of bytes is refused by its field", () => {
  const values: unknown[] = [
    ...NUMERIC_EDGES.filter((value) => !Number.isSafeInteger(value) || value < 0),
    "1000",
    true,
    {},
    [],
    ...PROTOTYPE_WORDS,
  ];
  for (const free of values) {
    // Each odd value goes in the one field it could smuggle through.
    const replies: unknown[] = [];
    const message = {
      type: "export.write",
      id: 2,
      folder: "C:/x",
      files: [{ name: "a.md", text: "x" }],
      free,
    };
    handleExportMessage(message, (reply) => replies.push(reply));
    const [reply] = replies;
    assertEquals(Reflect.get(Object(reply), "code"), "invalid_message", String(free));
    assert(
      String(Reflect.get(Object(reply), "message")).startsWith("export.write.free"),
      String(free),
    );
  }
});

Deno.test("export space: hostile: a name that climbs out or that Windows keeps is refused before the drive is measured", () => {
  for (
    const name of [
      "../escape.md",
      "a/../../b.md",
      "CON",
      "nul.md",
      "LPT1.txt",
      "x.md.",
      "x.md ",
      "Plan\u2215x.md/../y",
    ]
  ) {
    // No free space at all: a refusal for space would mean the name was never read first.
    const replies: unknown[] = [];
    const message = {
      type: "export.write",
      id: 3,
      folder: "C:/x",
      files: [{ name, text: "x" }],
      free: 0,
    };
    handleExportMessage(message, (reply) => replies.push(reply));
    const [reply] = replies;
    assertEquals(Reflect.get(Object(reply), "code"), "invalid_message", name);
    assert(String(Reflect.get(Object(reply), "message")).includes("files[0].name"), name);
  }
});

/**
 * A disk that fills after `room` writes: every later write fails as Windows says a full drive.
 */
function fillingDisk(room: number): ExportDisk {
  let writes = 0;
  const full = () => {
    writes += 1;
    return writes > room
      ? Promise.reject(new Error("There is not enough space on the disk. (os error 112)"))
      : undefined;
  };
  return {
    writeText: (path, text, options) => full() ?? DENO_DISK.writeText(path, text, options),
    writeFile: (path, data, options) => full() ?? DENO_DISK.writeFile(path, data, options),
    markZone: (path) => full() ?? DENO_DISK.markZone(path),
  };
}

Deno.test("export space: a drive that fills during the export keeps what was written and says why", async () => {
  await inFolder(async (folder) => {
    const files = [
      { name: "One.md", text: "first" },
      { name: "Two.md", text: "second" },
      { name: "Trip.png", rendered: new Uint8Array([1, 2, 3]) },
    ];
    // The drive said there was room; another program filled it while the export wrote.
    await assertRejects(
      () => writeExport(folder, files, () => {}, { free: GB, disk: fillingDisk(1) }),
      Error,
      "not enough space",
    );
    assertEquals(await namesIn(folder), ["One.md"], "the first file is kept, nothing half written");
    assertEquals(await Deno.readTextFile(join(folder, "One.md")), "first");
  });
});

Deno.test("export space: a rendered picture on a drive that fills leaves no part and no claim behind", async () => {
  await inFolder(async (folder) => {
    const files = [{ name: "Trip.png", rendered: new Uint8Array(10) }];
    await assertRejects(
      () => writeExport(folder, files, () => {}, { free: GB, disk: fillingDisk(0) }),
      Error,
      "not enough space",
    );
    assertEquals(await namesIn(folder), []);
  });
});
