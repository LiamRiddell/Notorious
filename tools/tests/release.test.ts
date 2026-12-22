import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  changelogSection,
  compareVersions,
  parseChangeset,
  prependSection,
  release,
  releaseNotes,
} from "../release.ts";

Deno.test("parseChangeset reads the type and joins the description into one line", () => {
  assertEquals(parseChangeset("a.md", "---\ntype: added\n---\nA new\n  thing.\n"), {
    file: "a.md",
    type: "added",
    text: "A new thing.",
  });
  assertEquals(
    parseChangeset("b.md", "---\r\ntype: fixed\r\n---\r\nCRLF works.\r\n").text,
    "CRLF works.",
  );
});

Deno.test("parseChangeset refuses a missing fence, an unknown type and an empty body", () => {
  assertThrows(() => parseChangeset("a.md", "type: added\nText"), Error, "starts with a --- block");
  assertThrows(
    () => parseChangeset("a.md", "---\ntype: constructor\n---\nText"),
    Error,
    "type must be",
  );
  assertThrows(() => parseChangeset("a.md", "---\ntype: added\n---\n   \n"), Error, "empty");
});

Deno.test("compareVersions orders numerically, not as text", () => {
  assert(compareVersions("0.10.0", "0.9.0") > 0);
  assert(compareVersions("1.0.0", "0.99.99") > 0);
  assertEquals(compareVersions("0.1.0", "0.1.0"), 0);
  for (const bad of ["1.0", "01.0.0", "1.0.0-beta", "v1.0.0", "", "9999999.0.0"]) {
    assertThrows(() => compareVersions(bad, "0.0.0"), Error, "not a version");
  }
});

Deno.test("releaseNotes groups changes in a fixed order and skips empty groups", () => {
  const notes = releaseNotes("0.1.0", "2026-10-04", [
    { file: "b.md", type: "fixed", text: "B." },
    { file: "a.md", type: "added", text: "A." },
  ]);
  assertEquals(notes, "## 0.1.0 (2026-10-04)\n\n### Added\n\n- A.\n\n### Fixed\n\n- B.\n");
});

Deno.test("prependSection keeps the title and puts the newest release first", () => {
  const once = prependSection("# Changelog\n", "## 0.1.0\n");
  assertEquals(once, "# Changelog\n\n## 0.1.0\n");
  assertEquals(prependSection(once, "## 0.2.0\n"), "# Changelog\n\n## 0.2.0\n\n## 0.1.0\n");
});

async function workspace(version: string): Promise<string> {
  const root = await Deno.makeTempDir();
  await Deno.writeTextFile(join(root, "deno.json"), JSON.stringify({ workspace: ["./a", "./b"] }));
  for (const member of ["a", "b"]) {
    await Deno.mkdir(join(root, member));
    await Deno.writeTextFile(
      join(root, member, "deno.json"),
      JSON.stringify({ name: `@x/${member}`, version }),
    );
  }
  await Deno.mkdir(join(root, ".changeset"));
  await Deno.writeTextFile(join(root, ".changeset", "README.md"), "Not a changeset.");
  return root;
}

Deno.test("release folds changesets, bumps every member and deletes what it used", async () => {
  const root = await workspace("0.0.0");
  try {
    await Deno.writeTextFile(
      join(root, ".changeset", "one.md"),
      "---\ntype: added\n---\nThe first thing.\n",
    );
    const notes = await release(root, "0.1.0", "2026-10-04");
    assert(notes.includes("- The first thing."));
    assert(
      (await Deno.readTextFile(join(root, "CHANGELOG.md"))).startsWith(
        "# Changelog\n\n## 0.1.0 (2026-10-04)",
      ),
    );
    for (const member of ["a", "b"]) {
      assertEquals(
        JSON.parse(await Deno.readTextFile(join(root, member, "deno.json"))).version,
        "0.1.0",
      );
    }
    // The used changeset is deleted, and the folder's README stays.
    const left = [...Deno.readDirSync(join(root, ".changeset"))].map((entry) => entry.name);
    assertEquals(left, ["README.md"]);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("release sets a plugin model entry's release to the version, and leaves other lines alone", async () => {
  const root = await workspace("0.0.0");
  try {
    await Deno.mkdir(join(root, "a", "src"));
    const model = 'export const A = {\n  plugin: "a",\n  release: "0.0.0",\n  version: 1,\n};\n';
    await Deno.writeTextFile(join(root, "a", "model.ts"), model);
    await Deno.writeTextFile(join(root, "a", "src", "aModel.ts"), model);
    // A file that is no model entry, and a model with no release line, are not touched.
    const other = 'export const B = {\n  release: "0.0.0",\n};\n';
    await Deno.writeTextFile(join(root, "a", "src", "other.ts"), other);
    await Deno.writeTextFile(join(root, "a", "src", "bModel.ts"), "export const C = 1;\n");
    await Deno.writeTextFile(join(root, ".changeset", "one.md"), "---\ntype: added\n---\nX.\n");
    await release(root, "0.1.0", "2026-10-04");
    const bumped = model.replace('"0.0.0"', '"0.1.0"');
    assertEquals(await Deno.readTextFile(join(root, "a", "model.ts")), bumped);
    assertEquals(await Deno.readTextFile(join(root, "a", "src", "aModel.ts")), bumped);
    assertEquals(await Deno.readTextFile(join(root, "a", "src", "other.ts")), other);
    const untouched = await Deno.readTextFile(join(root, "a", "src", "bModel.ts"));
    assertEquals(untouched, "export const C = 1;\n");
    // A member with no src folder and no model entry is fine.
    const config = JSON.parse(await Deno.readTextFile(join(root, "b", "deno.json")));
    assertEquals(config.version, "0.1.0");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("release refuses an older version, no changesets, a bad date and disagreeing members", async () => {
  const root = await workspace("0.2.0");
  try {
    await Deno.writeTextFile(join(root, ".changeset", "one.md"), "---\ntype: added\n---\nX.\n");
    await assertRejects(() => release(root, "0.1.0", "2026-10-04"), Error, "must be newer");
    await assertRejects(() => release(root, "0.3.0", "04/10/2026"), Error, "not a date");
    await Deno.remove(join(root, ".changeset", "one.md"));
    await assertRejects(() => release(root, "0.3.0", "2026-10-04"), Error, "no changesets");
    await Deno.writeTextFile(join(root, "b", "deno.json"), JSON.stringify({ version: "0.1.0" }));
    await assertRejects(() => release(root, "0.3.0", "2026-10-04"), Error, "disagree");
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("changelogSection returns one release, stopping at the next heading", () => {
  const log = "# Changelog\n\n## 0.2.0 (2026-11-01)\n\n- B.\n\n## 0.1.0 (2026-10-04)\n\n- A.\n";
  assertEquals(changelogSection(log, "0.2.0"), "## 0.2.0 (2026-11-01)\n\n- B.\n");
  assertEquals(changelogSection(log, "0.1.0"), "## 0.1.0 (2026-10-04)\n\n- A.\n");
  assertEquals(changelogSection(log, "0.1"), undefined);
  assertEquals(changelogSection(log, "0.3.0"), undefined);
  assertEquals(changelogSection("", "0.1.0"), undefined);
});

Deno.test("parseChangeset: hostile: a type naming an inherited field is refused", () => {
  for (const word of [...PROTOTYPE_WORDS, "Added", "add"]) {
    assertThrows(
      () => parseChangeset("a.md", `---\ntype: ${word}\n---\nText`),
      Error,
      "type must be one of",
    );
  }
});

Deno.test("release keeps every other field of a member's deno.json, in its order", async () => {
  const root = await workspace("0.0.0");
  try {
    const path = join(root, "a", "deno.json");
    await Deno.writeTextFile(
      path,
      JSON.stringify({ name: "@x/a", version: "0.0.0", exports: "./m.ts" }),
    );
    await Deno.writeTextFile(join(root, ".changeset", "one.md"), "---\ntype: added\n---\nX.\n");
    await release(root, "0.1.0", "2026-10-04");
    assertEquals(
      await Deno.readTextFile(path),
      JSON.stringify({ name: "@x/a", version: "0.1.0", exports: "./m.ts" }, null, 2) + "\n",
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("release refuses a workspace list or a version that is not text", async () => {
  const root = await workspace("0.0.0");
  try {
    await Deno.writeTextFile(join(root, ".changeset", "one.md"), "---\ntype: added\n---\nX.\n");
    await Deno.writeTextFile(join(root, "a", "deno.json"), JSON.stringify({ version: 1 }));
    await assertRejects(
      () => release(root, "0.1.0", "2026-10-04"),
      Error,
      "a/deno.json has no version",
    );
    for (const workspaceList of [["./a", 7], "./a", null]) {
      await Deno.writeTextFile(
        join(root, "deno.json"),
        JSON.stringify({ workspace: workspaceList }),
      );
      await assertRejects(() => release(root, "0.1.0", "2026-10-04"), Error, "no workspace list");
    }
    // Nothing was written: the changeset is still there and no changelog was made.
    await Deno.stat(join(root, ".changeset", "one.md"));
    await assertRejects(() => Deno.stat(join(root, "CHANGELOG.md")), Deno.errors.NotFound);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("release: hostile: a member's deno.json with a __proto__ field is refused unwritten", async () => {
  const root = await workspace("0.0.0");
  try {
    const path = join(root, "b", "deno.json");
    const hostile = '{"version":"0.0.0","__proto__":{"admin":true}}';
    await Deno.writeTextFile(path, hostile);
    await Deno.writeTextFile(join(root, ".changeset", "one.md"), "---\ntype: added\n---\nX.\n");
    await assertRejects(() => release(root, "0.1.0", "2026-10-04"), Error, "__proto__");
    // Nothing was written: not the hostile file, the other member, or the changelog.
    assertEquals(await Deno.readTextFile(path), hostile);
    const other = JSON.parse(await Deno.readTextFile(join(root, "a", "deno.json")));
    assertEquals(other.version, "0.0.0");
    await assertRejects(() => Deno.stat(join(root, "CHANGELOG.md")), Deno.errors.NotFound);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
