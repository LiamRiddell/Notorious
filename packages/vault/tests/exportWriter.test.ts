import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  isExportPath,
  isPlainFileName,
  MAX_EXPORT_DEPTH,
  MAX_EXPORT_FILES,
  MAX_EXPORT_TEXT,
  numberedName,
  readExportFiles,
  writeExport,
} from "../module.ts";
import { ExportPlaceError, handleExportMessage } from "../src/exportWriter.ts";

const SLASH = String.fromCodePoint(0x5c);

Deno.test("export writer: only plain file names are written", () => {
  for (const name of ["Trip budget.md", "Planning.canvas", "a (2).md", "__proto__.md"]) {
    assert(isPlainFileName(name), name);
  }
  const refused = [
    "",
    ".",
    "..",
    "../x.md",
    `..${SLASH}x.md`,
    "a/b.md",
    "C:x.md",
    "x.md.",
    "x.md ",
    "CON",
    "con.md",
    "LPT1.txt",
    "x".repeat(201),
    `bell${String.fromCodePoint(7)}.md`,
    'a"b.md',
    42,
    null,
  ];
  for (const name of refused) assert(!isPlainFileName(name), String(name));
});

Deno.test("export writer: a message's files are read defensively, naming the file at fault", () => {
  assertEquals(readExportFiles([{ name: "a.md", text: "x" }]), [{ name: "a.md", text: "x" }]);
  const refusals: [unknown, string][] = [
    [[], "files: must hold at least 1 item"],
    ["files", "files: must be a list"],
    [[{ name: "../a.md", text: "x" }], "files[0].name: must be plain file names joined by /"],
    [[{ name: "a.md" }], "files[0]: must hold its text or a picture's bytes"],
    [[{ name: "a.md", text: "x", extra: 1 }], 'files[0]: unexpected field "extra"'],
    [[null], "files[0]: must be an object"],
    [[{ name: "a.md", text: "x" }, { name: "b.md", text: 7 }], "files[1].text: must be text"],
  ];
  for (const [value, refusal] of refusals) {
    const read = readExportFiles(value);
    assert(typeof read === "string" && read.startsWith(refusal), `${read}`);
  }
});

Deno.test("export writer: edge: the file count and the text in all are capped", () => {
  const many = Array.from(
    { length: MAX_EXPORT_FILES + 1 },
    (_, index) => ({ name: `${index}.md`, text: "" }),
  );
  assertEquals(readExportFiles(many), `files: must hold at most ${MAX_EXPORT_FILES} items`);
  assert(Array.isArray(readExportFiles(many.slice(1))));
  // Two halves that each fit, but not together.
  const half = "x".repeat(MAX_EXPORT_TEXT / 2);
  const two = [{ name: "a.md", text: half }, { name: "b.md", text: `${half}x` }];
  assertEquals(
    readExportFiles(two),
    "files: must hold no more text or pictures than one export may",
  );
  assert(Array.isArray(readExportFiles([two[0], { name: "b.md", text: half }])));
});

/**
 * What the export worker answers `data` with right away: false when it is not an export
 * message, the refusal when it is refused, or true when the files are being written.
 */
function offer(data: unknown): unknown {
  const replies: unknown[] = [];
  if (!handleExportMessage(data, (reply) => replies.push(reply))) return false;
  return replies[0] ?? true;
}

Deno.test("export writer: a bad message is refused by the field at fault, with its id", () => {
  const files = [{ name: "a.md", text: "x" }];
  const refusals: [Record<string, unknown>, number | null, string][] = [
    [{ type: "export.write", id: 4, folder: "", files }, 4, "export.write.folder"],
    [{ type: "export.write", id: 4, folder: 7, files }, 4, "export.write.folder: must be text"],
    [{ type: "export.write", id: 4, files }, 4, 'export.write: missing field "folder"'],
    [{ type: "export.write", id: -1, folder: "/x", files }, null, "export.write.id"],
    [{ type: "export.write", id: 4, folder: "/x", files: [] }, 4, "export.write.files"],
    [
      { type: "export.write", id: 4, folder: "/x", files, extra: 1 },
      4,
      'export.write: unexpected field "extra"',
    ],
  ];
  for (const [message, id, refusal] of refusals) {
    const reply = offer(message);
    assert(reply !== null && typeof reply === "object", JSON.stringify(message));
    assertEquals(Reflect.get(reply, "code"), "invalid_message");
    assertEquals(Reflect.get(reply, "id"), id);
    const text = String(Reflect.get(reply, "message"));
    assert(text.startsWith(refusal), text);
  }
});

Deno.test("export writer: hostile: a message that is not an export is left alone, and nothing inherited is read", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of [...VALUE_EDGES, { type: "ping", id: 1 }, { type: "Export.write" }]) {
      assertEquals(offer(value), false);
    }
    for (const word of PROTOTYPE_WORDS) assertEquals(offer({ type: word, id: 1 }), false, word);
    assertEquals(
      offer(Object.create({ type: "export.write", id: 1, folder: "/", files: [] })),
      false,
    );
    const smuggled = JSON.parse(
      '{"type":"export.write","id":1,"folder":"/x","files":[{"name":"a.md","text":"x"}],"__proto__":{"folder":"/"}}',
    );
    assertEquals(
      Reflect.get(Object(offer(smuggled)), "message"),
      'export.write: unexpected field "__proto__"',
    );
  });
});

Deno.test("export writer: numbered names keep the extension", () => {
  assertEquals(numberedName("Trip budget.md", 2), "Trip budget (2).md");
  assertEquals(numberedName("README", 3), "README (3)");
  assertEquals(numberedName(".hidden", 2), ".hidden (2)");
});

Deno.test("export writer: nothing already in the folder is replaced", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-export-" });
  try {
    await Deno.writeTextFile(join(folder, "Budget.md"), "keep me");
    const written = await writeExport(folder, [
      { name: "Budget.md", text: "new" },
      { name: "Plan.canvas", text: "{}" },
    ]);
    assertEquals(written, ["Budget (2).md", "Plan.canvas"]);
    assertEquals(await Deno.readTextFile(join(folder, "Budget.md")), "keep me");
    assertEquals(await Deno.readTextFile(join(folder, "Budget (2).md")), "new");
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("export writer: a folder that went away is an honest failure", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-export-" });
  await Deno.remove(folder);
  await assertRejects(() => writeExport(folder, [{ name: "a.md", text: "x" }]));
});

Deno.test("export writer: a place in folders is plain names joined by slashes, never climbing out", () => {
  assert(isExportPath("My vault/Japan/Planning.canvas"));
  assert(isExportPath("Planning.canvas"));
  for (
    const name of [
      "../x.md",
      "a/../b.md",
      "a//b.md",
      "/a.md",
      "a/",
      `a${SLASH}b.md`,
      "con/a.md",
      "a/b. /c.md",
      Array.from({ length: MAX_EXPORT_DEPTH + 2 }, () => "a").join("/"),
      7,
      null,
    ]
  ) {
    assertEquals(isExportPath(name), false, String(name));
  }
});

Deno.test("export writer: a project goes into a new folder, numbered when the name is taken", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-export-folders-" });
  try {
    await Deno.mkdir(join(folder, "Japan"));
    await Deno.writeTextFile(join(folder, "Japan", "keep.txt"), "mine");
    const written = await writeExport(folder, [
      { name: "Japan/Planning.canvas", text: "{}" },
      { name: "Japan/Kyoto/Temples.canvas", text: "{}" },
    ]);
    assertEquals(written, ["Japan (2)/Planning.canvas", "Japan (2)/Kyoto/Temples.canvas"]);
    assertEquals(await Deno.readTextFile(join(folder, "Japan", "keep.txt")), "mine");
    assertEquals(
      await Deno.readTextFile(join(folder, "Japan (2)", "Kyoto", "Temples.canvas")),
      "{}",
    );
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("export writer: progress every few files and at the end, posted with no id", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-export-" });
  try {
    const files = Array.from({ length: 60 }, (_, index) => ({ name: `n${index}.md`, text: "x" }));
    const heard: [number, number][] = [];
    await writeExport(folder, files, (written, total) => heard.push([written, total]));
    assertEquals(heard, [[25, 60], [50, 60], [60, 60]]);
    // Through the worker's message, each report is an export.progress without an id.
    const posted: unknown[] = [];
    const done = new Promise<void>((resolve) => {
      handleExportMessage(
        { type: "export.write", id: 1, folder, files: files.slice(0, 2) },
        (reply: unknown) => {
          posted.push(reply);
          if (JSON.stringify(reply).includes("export.reply")) resolve();
        },
      );
    });
    await done;
    assertEquals(posted[0], { type: "export.progress", written: 2, total: 2 });
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("export writer: a picture's original goes beside a lone board, once, never numbered", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-export-pictures-" });
  try {
    const picture = `images/${"ab".repeat(32)}.png`;
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const files = [{ name: "Trip.canvas", text: "{}" }, { name: picture, bytes }];
    assertEquals(await writeExport(folder, files), ["Trip.canvas", picture]);
    assertEquals(await Deno.readFile(join(folder, "images", `${"ab".repeat(32)}.png`)), bytes);
    // Exported again into the same folder: the board file is numbered, the picture is the same
    // picture by its name and is kept, so the new file's link still finds it.
    assertEquals(await writeExport(folder, files), ["Trip (2).canvas", picture]);
    assertEquals([...Deno.readDirSync(join(folder, "images"))].length, 1);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("export writer: a collection's pictures go in its own fresh folder", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-export-pictures-" });
  try {
    await Deno.mkdir(join(folder, "Trip"));
    const picture = `Trip/images/${"cd".repeat(32)}.jpg`;
    const written = await writeExport(folder, [
      { name: "Trip/Plan.canvas", text: "{}" },
      { name: picture, bytes: new Uint8Array([0xff, 0xd8, 0xff]) },
    ]);
    assertEquals(written, ["Trip (2)/Plan.canvas", `Trip (2)/images/${"cd".repeat(32)}.jpg`]);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("export writer: hostile: a picture over 30 MB, not bytes, or climbing out is refused", () => {
  const name = `images/${"ab".repeat(32)}.png`;
  const refusals: unknown[] = [
    [{ name, bytes: new Uint8Array(30 * 1024 * 1024 + 1) }],
    [{ name, bytes: [1, 2, 3] }],
    [{ name, bytes: new ArrayBuffer(3) }],
    [{ name: "../images/x.png", bytes: new Uint8Array(1) }],
    [{ name, bytes: new Uint8Array(1), text: "" }],
  ];
  for (const files of refusals) assert(typeof readExportFiles(files) === "string");
  assert(Array.isArray(readExportFiles([{ name, bytes: new Uint8Array(1) }])));
});

/**
 * A chosen folder and, beside it, a folder outside it, both made empty for one test, removed
 * after it.
 */
async function withOutside(run: (folder: string, outside: string) => Promise<void>): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-export-fence-" });
  const folder = join(root, "chosen");
  const outside = join(root, "outside");
  await Deno.mkdir(folder);
  await Deno.mkdir(outside);
  try {
    await run(folder, outside);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The names in `folder`, sorted.
 */
function namesIn(folder: string): string[] {
  return [...Deno.readDirSync(folder)].map((entry) => entry.name).sort();
}

const PICTURE = `${"ab".repeat(32)}.png`;
const PICTURE_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 4, 5, 6, 7]);

Deno.test("export writer: hostile: an images folder that links outside is refused, nothing written there (#791)", async () => {
  await withOutside(async (folder, outside) => {
    await Deno.symlink(outside, join(folder, "images"));
    const files = [
      { name: "Note.md", text: "x" },
      { name: `images/${PICTURE}`, bytes: PICTURE_BYTES },
    ];
    const refused = await assertRejects(() => writeExport(folder, files), ExportPlaceError);
    assertEquals(refused.message, "images in the chosen folder is not a folder the export can use");
    assert(!refused.message.includes(folder), "no path on the disk in the refusal");
    assertEquals(namesIn(outside), []);
  });
});

Deno.test("export writer: hostile: a top folder that links outside is never written through (#791)", async () => {
  await withOutside(async (folder, outside) => {
    await Deno.symlink(outside, join(folder, "My vault"));
    const written = await writeExport(folder, [
      { name: `My vault/Board/images/${PICTURE}`, bytes: PICTURE_BYTES },
      { name: "My vault/Board/Note.md", text: "x" },
    ]);
    // A collection's top folder is always new, whatever comes first, so the link is passed by.
    assertEquals(written, [`My vault (2)/Board/images/${PICTURE}`, "My vault (2)/Board/Note.md"]);
    assertEquals(namesIn(outside), []);
  });
});

Deno.test("export writer: hostile: a link or a file deeper on the way is refused, naming its place", async () => {
  await withOutside(async (folder, outside) => {
    // The top folder is new, so a link can only be met beside a lone board's file.
    await Deno.mkdir(join(folder, "images"));
    await Deno.writeTextFile(join(outside, "keep.txt"), "mine");
    await Deno.symlink(join(outside, "keep.txt"), join(folder, "images", PICTURE));
    // A link where the picture goes: it is not the same picture, so the export ends.
    await assertRejects(
      () => writeExport(folder, [{ name: `images/${PICTURE}`, bytes: PICTURE_BYTES }]),
      ExportPlaceError,
      `images/${PICTURE} is already in the chosen folder with other content`,
    );
    assertEquals(await Deno.readTextFile(join(outside, "keep.txt")), "mine");
  });
  await withOutside(async (folder) => {
    await Deno.writeTextFile(join(folder, "images"), "a file, not a folder");
    await assertRejects(
      () => writeExport(folder, [{ name: `images/${PICTURE}`, bytes: PICTURE_BYTES }]),
      ExportPlaceError,
      "images in the chosen folder is not a folder the export can use",
    );
  });
});

Deno.test("export writer: a picture cut short by an earlier export is not kept as the picture", async () => {
  await withOutside(async (folder) => {
    await Deno.mkdir(join(folder, "images"));
    await Deno.writeFile(join(folder, "images", PICTURE), PICTURE_BYTES.slice(0, 3));
    await assertRejects(
      () => writeExport(folder, [{ name: `images/${PICTURE}`, bytes: PICTURE_BYTES }]),
      ExportPlaceError,
      "already in the chosen folder with other content",
    );
    // The same bytes already there are the same picture: kept, and nothing else is left behind.
    await Deno.writeFile(join(folder, "images", PICTURE), PICTURE_BYTES);
    const written = await writeExport(folder, [{
      name: `images/${PICTURE}`,
      bytes: PICTURE_BYTES,
    }]);
    assertEquals(written, [`images/${PICTURE}`]);
    assertEquals(namesIn(join(folder, "images")), [PICTURE]);
  });
});

Deno.test("export writer: a picture is written whole, with no part file left beside it", async () => {
  await withOutside(async (folder) => {
    const big = new Uint8Array(3 * 1024 * 1024).map((_, index) => index % 251);
    const files = [{ name: "Trip.md", text: "x" }, { name: `images/${PICTURE}`, bytes: big }];
    assertEquals(await writeExport(folder, files), ["Trip.md", `images/${PICTURE}`]);
    assertEquals(await Deno.readFile(join(folder, "images", PICTURE)), big);
    assertEquals(namesIn(join(folder, "images")), [PICTURE]);
  });
});

Deno.test("export writer: boundary: only a lone board's images folder is used as it is", async () => {
  await withOutside(async (folder) => {
    await Deno.mkdir(join(folder, "Trip"));
    await Deno.mkdir(join(folder, "images"));
    // A picture two deep under a folder that is not `images` gets a new top folder.
    const written = await writeExport(folder, [
      { name: `Trip/${PICTURE}`, bytes: PICTURE_BYTES },
      { name: `images/${PICTURE}`, bytes: PICTURE_BYTES },
    ]);
    assertEquals(written, [`Trip (2)/${PICTURE}`, `images/${PICTURE}`]);
  });
});

Deno.test("export writer: hostile: prototype words as folder names make plain folders", async () => {
  await withOutside(async (folder) => {
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS.filter(isPlainFileName)) {
        const written = await writeExport(folder, [{ name: `${word}/${word}.md`, text: word }]);
        assertEquals(written.length, 1, word);
      }
    });
  });
});

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

Deno.test("export writer: a rendered picture is written whole, and a taken name is numbered, never replaced (#563)", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-rendered-" });
  try {
    await Deno.writeTextFile(join(folder, "Board.png"), "not a picture of mine");
    const first = await writeExport(folder, [{ name: "Board.png", rendered: PNG }]);
    assertEquals(first, ["Board (2).png"]);
    assertEquals(await Deno.readFile(join(folder, "Board (2).png")), PNG);
    assertEquals(await Deno.readTextFile(join(folder, "Board.png")), "not a picture of mine");
    const again = await writeExport(folder, [{ name: "Board.png", rendered: PNG }]);
    assertEquals(again, ["Board (3).png"]);
    // No part file or empty claim is left beside the pictures.
    const names = [];
    for await (const entry of Deno.readDir(folder)) names.push(entry.name);
    assertEquals(names.toSorted(), ["Board (2).png", "Board (3).png", "Board.png"]);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("export writer: a rendered picture that cannot be written leaves nothing under its name (full disk, vanished folder)", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-rendered-" });
  await Deno.remove(folder, { recursive: true });
  await assertRejects(() => writeExport(folder, [{ name: "Board.png", rendered: PNG }]));
  const here = await Deno.makeTempDir({ prefix: "notorious-rendered-" });
  try {
    // A name that is a folder is taken, so the picture takes the next number.
    await Deno.mkdir(join(here, "Board.png"));
    assertEquals(await writeExport(here, [{ name: "Board.png", rendered: PNG }]), [
      "Board (2).png",
    ]);
  } finally {
    await Deno.remove(here, { recursive: true });
  }
});

Deno.test("export writer: hostile: a rendered picture is one of text, bytes or rendered, plain named, and capped (#563)", () => {
  const bad: unknown[] = [
    [{ name: "a.png", rendered: PNG, text: "x" }],
    [{ name: "a.png", rendered: PNG, bytes: PNG }],
    [{ name: "a.png" }],
    [{ name: "../a.png", rendered: PNG }],
    [{ name: `..${SLASH}a.png`, rendered: PNG }],
    [{ name: "CON.png", rendered: PNG }],
    [{ name: "a.png", rendered: "iVBORw==" }],
    [{ name: "a.png", rendered: new Uint8Array(12 * 1024 * 1024 + 1) }],
    [{ name: "__proto__.png", rendered: PNG, constructor: "x" }],
  ];
  for (const files of bad) {
    assert(typeof readExportFiles(files) === "string", JSON.stringify(files));
  }
  assert(Array.isArray(readExportFiles([{ name: "a.png", rendered: PNG }])));
  assert(
    Array.isArray(readExportFiles([{ name: "a.png", rendered: new Uint8Array(12 * 1024 * 1024) }])),
  );
});
