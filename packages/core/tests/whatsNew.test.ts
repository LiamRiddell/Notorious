/**
 * What's new and the update states (#250): the release notes come from the changelog's newest
 * section, show once after a new version first runs, and an update source's states reach the
 * window.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { WHATS_NEW_SETTING } from "../src/appCoreTypes.ts";
import {
  latestNotes,
  MAX_ITEMS,
  MAX_SECTIONS,
  NO_UPDATES,
  plainText,
  type ReleaseNotes,
  shippedNotes,
  type UpdateSource,
  type UpdateStatus,
} from "../src/whatsNew.ts";

Deno.test("notes: the newest section of a changelog, in plain words", () => {
  // Two versions; only the newest is read, its Markdown marks taken out.
  const changelog = [
    "# Changelog",
    "",
    "## 0.4.0 (2026-10-10)",
    "",
    "### Added",
    "",
    "- `Show in File Explorer` opens **Explorer** ([ADR-0030](docs/adr/0030.md)).",
    "- Boards keep a *crash journal*.",
    "",
    "### Fixed",
    "",
    "- Nothing is lost.",
    "",
    "## 0.3.0 (2026-10-04)",
    "",
    "### Added",
    "",
    "- Older.",
  ].join("\n");
  assertEquals(latestNotes(changelog), {
    version: "0.4.0",
    sections: [
      {
        title: "Added",
        items: ["Show in File Explorer opens Explorer (ADR-0030).", "Boards keep a crash journal."],
      },
      { title: "Fixed", items: ["Nothing is lost."] },
    ],
  });
});

Deno.test("notes: no version, items before a section, and too many items are handled", () => {
  assertEquals(latestNotes("# Changelog\n\nNothing yet."), null);
  assertEquals(latestNotes(""), null);
  const many = ["## 1.0.0", "- stray item before a section", "### Added"]
    .concat(Array.from({ length: 200 }, (_, index) => `- item ${index}`)).join("\n");
  const notes = present(latestNotes(many), "the notes");
  assertEquals(notes.sections[0]?.items.length, MAX_ITEMS);
  assertEquals(plainText("<script>alert(1)</script>"), "<script>alert(1)</script>");
});

Deno.test("notes: the shipped changelog reads, and a missing one gives no notes", async () => {
  const shipped = await shippedNotes();
  assert(shipped !== null && /^\d+\.\d+\.\d+$/.test(shipped.version));
  assertEquals(await shippedNotes(new URL("file:///no/such/CHANGELOG.md")), null);
});

/**
 * An update source whose state the test sets, recording what it was asked.
 */
function standIn(status: UpdateStatus) {
  const asked: string[] = [];
  const source: UpdateSource = {
    status: () => status,
    install: () => {
      asked.push("install");
      return Promise.resolve();
    },
    retry: () => {
      asked.push("retry");
      return Promise.resolve();
    },
  };
  return { source, asked };
}

const NOTES: ReleaseNotes = { version: "0.12.0", sections: [{ title: "Added", items: ["Tray"] }] };

Deno.test("what's new: seen on a first run, shown once after a new version, then marked seen", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-whats-new-" });
  const appState = new MemoryAppState();
  const options = { appState, person: "Sam", defaultLocation: join(root, "Documents") };
  try {
    const first = await AppCore.start({ ...options, notes: NOTES }, () => newId());
    assertEquals((await first.snapshot()).whatsNew?.unseen, false);
    await first.close();
    // The next version's notes are new to this device.
    const next = { ...NOTES, version: "0.13.0" };
    const later = await AppCore.start({ ...options, notes: next }, () => newId());
    try {
      assertEquals((await later.snapshot()).whatsNew?.unseen, true);
      await later.runCommand("app.whatsnew.seen", {});
      assertEquals((await later.snapshot()).whatsNew?.unseen, false);
      assertEquals(await appState.getSetting(WHATS_NEW_SETTING), "0.13.0");
    } finally {
      await later.close();
    }
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("updates: a source's state reaches the window, and its commands reach the source", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-updates-" });
  const ready = standIn({ state: "ready", version: "0.12.0" });
  // A core with the stand-in source, then one with none at all.
  const options = {
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    notes: null,
    updates: ready.source,
  };
  try {
    const core = await AppCore.start(options, () => newId());
    try {
      assertEquals((await core.snapshot()).update, { state: "ready", version: "0.12.0" });
      assertEquals((await core.snapshot()).whatsNew, null);
      await core.runCommand("app.update.install", {});
      await core.runCommand("app.update.retry", {});
      assertEquals(ready.asked, ["install", "retry"]);
      await assertRejects(() => core.runCommand("app.update.install", { version: "9.9.9" }));
    } finally {
      await core.close();
    }
    const { updates: _ready, ...withoutUpdates } = options;
    const none = await AppCore.start(withoutUpdates, () => newId());
    try {
      assertEquals((await none.snapshot()).update, { state: "none" });
      await assertRejects(() => none.runCommand("app.update.install", {}), Error, "no update");
    } finally {
      await none.close();
    }
    await assertRejects(() => NO_UPDATES.install());
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("notes: a version heading with nothing under it, and sections past the limit", () => {
  assertEquals(latestNotes("## 2.0.0 (2026-10-07)"), { version: "2.0.0", sections: [] });
  const many = ["## 1.0.0"].concat(Array.from({ length: 30 }, (_, index) => `### Part ${index}`));
  assertEquals(present(latestNotes(many.join("\r\n"))).sections.length, MAX_SECTIONS);
  // A heading that only looks like a version is not one.
  assertEquals(latestNotes("## v1.0\n### Added\n- x"), null);
});

Deno.test("notes: the part for developers is left out, and only that part", () => {
  const changelog = "## 1.2.3\n\n### New\n\n- A thing.\n\n### For developers\n\n- A tool.\n";
  assertEquals(latestNotes(changelog), {
    version: "1.2.3",
    sections: [{ title: "New", items: ["A thing."] }],
  });
  assertEquals(latestNotes("## 1.2.3\n\n### For developers\n\n- A tool.\n"), {
    version: "1.2.3",
    sections: [],
  });
});

/**
 * Checks a release note is one a person can read in the sheet: about using Notorious, and short.
 */
function assertReadable(item: string): void {
  assertEquals(
    /deno task|design mode|dev feedback|dev loop|storybook|test suite|public tree|repository/i
      .test(item),
    false,
    item,
  );
  assert(item.length <= 320, `too long to read in the sheet: ${item}`);
}

Deno.test("notes: what this release shows people is about using Notorious, never about building it", async () => {
  const notes = await shippedNotes();
  assert(notes !== null && notes.sections.length > 0);
  const shown = notes.sections.flatMap((section) => section.items);
  assert(shown.length > 0 && shown.length <= 20, "a sheet a person can read");
  shown.forEach(assertReadable);
});

Deno.test("notes: a note waiting for its release is held to the same words, so none stops a release", async () => {
  const waiting = new URL("../../../.changeset/", import.meta.url);
  for await (const entry of Deno.readDir(waiting)) {
    if (!entry.isFile || !entry.name.endsWith(".md") || entry.name === "README.md") continue;
    const text = await Deno.readTextFile(new URL(encodeURIComponent(entry.name), waiting));
    // What follows the block that names the type, on one line as the changelog writes it.
    const said = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "");
    assertReadable(plainText(said.replace(/\s+/g, " ").trim()));
  }
});
