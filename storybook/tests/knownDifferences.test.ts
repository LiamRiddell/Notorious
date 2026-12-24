/**
 * @module
 * The ratchet on known picture differences (knownDifferences.ts, ADR-0597): the file reads or is
 * refused by name, a compare is judged clean, listed, worse, unlisted or stale, the file may not
 * grow once seeding is over, and every entry names a picture with a baseline. Hostile: prototype
 * names, look-alike letters, a count that is not a pixel count, an oversized list, a picture of
 * another size standing in for a listed one.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { fallbackWhenExpected } from "../../packages/validation/errors.ts";
import {
  grownEntries,
  judgeDifference,
  loadKnownDifferences,
  MAX_KNOWN_DIFFERENCES,
  readKnownDifferences,
} from "../scripts/knownDifferences.ts";
import { baseCommit, baseKnownDifferences } from "../scripts/baselineChanges.ts";
import { countLine, pictureFailed, reportLine } from "../scripts/screenshots.ts";

import { removeWithRetry } from "#test-kit";
const NAME = "app-screens--home.light.png";

const differs = (differentPixels: number) => ({
  matches: false,
  sameSize: true,
  differentPixels,
  differentShare: differentPixels / 1_024_000,
  changedTile: undefined,
});

const MATCH = {
  matches: true,
  sameSize: true,
  differentPixels: 0,
  differentShare: 0,
  changedTile: undefined,
};

/**
 * Whether `location` is a file; a missing one is not, any other failure is thrown on.
 */
async function isFile(location: URL): Promise<boolean> {
  try {
    return (await Deno.stat(location)).isFile;
  } catch (error) {
    return fallbackWhenExpected(error, false, Deno.errors.NotFound);
  }
}

Deno.test("known differences: a well formed file reads, a malformed one is refused with its place", () => {
  const read = readKnownDifferences(
    JSON.stringify({ seeding: false, pictures: { [NAME]: 120 } }),
  );
  assertEquals(read.pictures[NAME], 120);
  assertThrows(() => readKnownDifferences("not json"));
  assertThrows(() => readKnownDifferences(JSON.stringify({ seeding: false })));
  assertThrows(() =>
    readKnownDifferences(
      JSON.stringify({ seeding: false, pictures: { [NAME]: 0 } }),
    )
  );
  assertThrows(() =>
    readKnownDifferences(
      JSON.stringify({ seeding: false, pictures: { [NAME]: 1.5 } }),
    )
  );
  assertThrows(() =>
    readKnownDifferences(
      JSON.stringify({ seeding: false, pictures: { [NAME]: "9" } }),
    )
  );
});

Deno.test("known differences: a key that is not a picture's file name is refused", () => {
  const read = (name: string) =>
    readKnownDifferences(
      JSON.stringify({ seeding: true, pictures: { [name]: 5 } }),
    );
  assertThrows(() => read("app-screens--home"));
  assertThrows(() => read("app-screens--home.sepia.png"));
  assertThrows(() => read("аpp-screens--home.light.png"));
  assertThrows(() => read("__proto__.light.png"));
});

Deno.test("known differences: an oversized list is refused, not read slowly", () => {
  const pictures: Record<string, number> = {};
  for (let at = 0; at <= MAX_KNOWN_DIFFERENCES; at++) {
    pictures[`a--s${at}.light.png`] = 1;
  }
  assertThrows(() => readKnownDifferences(JSON.stringify({ seeding: true, pictures })));
});

Deno.test("known differences: a picture is clean, listed, worse, unlisted or stale", () => {
  const known = { [NAME]: 100 };
  assertEquals(judgeDifference("x--y.dark.png", MATCH, known), "clean");
  assertEquals(judgeDifference(NAME, differs(100), known), "listed");
  assertEquals(judgeDifference(NAME, differs(40), known), "listed");
  assertEquals(judgeDifference(NAME, differs(101), known), "worse");
  assertEquals(judgeDifference("x--y.dark.png", differs(1), known), "unlisted");
  assertEquals(judgeDifference(NAME, MATCH, known), "stale");
  assertEquals(judgeDifference("x--y.dark.png", undefined, known), "clean");
});

Deno.test("known differences: a size change or an unreadable baseline is never listed, and inherited names are not entries", () => {
  const known = { [NAME]: 1_000_000 };
  const resized = {
    matches: false,
    sameSize: false,
    differentPixels: 0,
    differentShare: 1,
    changedTile: undefined,
  };
  assertEquals(judgeDifference(NAME, resized, known), "unlisted");
  assertEquals(judgeDifference(NAME, "unreadable", known), "unlisted");
  assertEquals(judgeDifference("constructor", differs(1), {}), "unlisted");
  assertEquals(judgeDifference("toString", MATCH, {}), "clean");
});

Deno.test("known differences: an entry added or raised is named, one removed or lowered is not", () => {
  const base = { [NAME]: 100, "a--b.dark.png": 50 };
  assertEquals(grownEntries(base, { [NAME]: 100 }), []);
  assertEquals(grownEntries(base, { [NAME]: 60, "a--b.dark.png": 50 }), []);
  assertEquals(grownEntries(base, { ...base, "c--d.light.png": 7 }), [
    "c--d.light.png added at 7",
  ]);
  assertEquals(grownEntries(base, { ...base, [NAME]: 130 }), [
    `${NAME} raised from 100 to 130`,
  ]);
});

Deno.test("known differences: the report fails a worse, unlisted or stale picture and passes a listed one", () => {
  // One report of the same picture for each verdict the list can give it.
  const report = (
    comparison: typeof MATCH,
    known: "listed" | "worse" | "stale" | "unlisted",
  ) => ({
    name: NAME,
    phase: "finished",
    comparison,
    known,
  });
  assert(!pictureFailed(report(differs(5), "listed")));
  assert(pictureFailed(report(differs(5), "worse")));
  assert(pictureFailed(report(differs(5), "unlisted")));
  assert(pictureFailed(report(MATCH, "stale")));
  assert(
    reportLine(report(differs(5), "listed")).includes(
      "listed in knownDifferences.json",
    ),
  );
  assert(reportLine(report(MATCH, "stale")).includes("remove it"));
  assert(
    countLine([report(differs(5), "listed")]).endsWith(
      "1 known differences listed",
    ),
  );
});

Deno.test("known differences: once seeding is over the file grows no entry against the base, and each entry has a baseline", async () => {
  // Every listed picture must still have its baseline file, whatever the seeding says.
  const root = new URL("../../", import.meta.url);
  const current = readKnownDifferences(
    await Deno.readTextFile(
      new URL("../knownDifferences.json", import.meta.url),
    ),
  );
  for (const name of Object.keys(current.pictures)) {
    const baseline = new URL(`../baselines/${name}`, import.meta.url);
    assert(await isFile(baseline), `${name} lists a picture with no baseline`);
  }
  const base = await baseKnownDifferences(root, await baseCommit(root));
  if (base === undefined || base.seeding) return;
  const grown = grownEntries(base.pictures, current.pictures);
  assert(
    current.seeding === false,
    "seeding cannot start again once it has ended",
  );
  assert(
    grown.length === 0,
    `the list may only shrink: ${grown.slice(0, 3).join("; ")}`,
  );
});

Deno.test("known differences: a missing or malformed list stops the run with a typed error before any picture", async () => {
  const folder = await Deno.makeTempDir();
  try {
    const place = (name: string) => new URL(`file:///${folder.replaceAll("\\", "/")}/${name}`);
    await assertRejects(() => loadKnownDifferences(place("absent.json")), Error, "missing");
    await Deno.writeTextFile(new URL(place("bad.json")), "{ not json");
    await assertRejects(() => loadKnownDifferences(place("bad.json")), Error, "not readable");
    await Deno.writeTextFile(
      new URL(place("good.json")),
      JSON.stringify({ seeding: false, pictures: { [NAME]: 3 } }),
    );
    assertEquals((await loadKnownDifferences(place("good.json"))).pictures[NAME], 3);
  } finally {
    await removeWithRetry(folder);
  }
});
