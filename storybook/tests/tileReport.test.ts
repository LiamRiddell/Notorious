/**
 * @module
 * A picture inside the share with a tile over the limit, as one changed word gives (#3054): the
 * compare names it and counts it and does not fail for the tile, `--fail-on-tiles` counts it as a
 * difference, and `--update` gives it a new baseline. The list of known differences and a failed
 * story still decide as before, and the lines at the end are true for them too. Real PNG files are
 * compared, and the run's result is the one its exit code is read from. Hostile: noise under the
 * limit, unreadable files, other sizes, a failed story, prototype names.
 */
import { assert, assertEquals } from "@std/assert";
import { present, PROTOTYPE_WORDS } from "#test-kit";
import { ink, pictureFile, plainPicture, withFolder } from "./pictureFiles.ts";
import { runOptions } from "../scripts/screenshotFiles.ts";
import {
  judgedByList,
  keepOptionsFor,
  keepPicture,
  reportLine,
  retriesPicture,
  runFailed,
  type RunResult,
  type ShotReport,
  summaryLines,
} from "../scripts/screenshots.ts";
import { differenceWords, tileLine, tileOverLimit } from "../scripts/tileReport.ts";
import type { ComparisonResult } from "../scripts/imageComparison.ts";

const NAME = "app-homeboards--list.light.png";
const STEADY = new Set<string>();

const WORD: ComparisonResult = {
  matches: true,
  sameSize: true,
  differentPixels: 480,
  differentShare: 480 / 1_024_000,
  changedTile: { left: 96, top: 288, pixels: 336 },
};

/**
 * What the report says of a picture whose one changed word is drawn by `changedWord`.
 */
const WORD_LINE =
  `${NAME}: inside the share with a TILE OVER THE LIMIT: 480 pixels (0.05%), 336 of them in the 32 by 32 tile at 96, 288`;

/**
 * The line at the end of a run that named one picture for its tile.
 */
const ONE_TILE_LINE =
  "pictures inside the share with a tile over the limit of 24 pixels, as a changed word gives: 1 (named above; the tile fails nothing by itself, and --fail-on-tiles counts it as a difference)";

/**
 * The line that counts what a run of one picture showed.
 */
function countOfOne(match: number, failed: number): string {
  return `1 pictures in storybook/screenshots/: ${match} match, 0 written as their baseline, ` +
    `0 not compared, 0 have no baseline, ${failed} failed or differ`;
}

/**
 * The PNG of a white page, and the same page with a block the size of a five letter word on it.
 */
async function changedWord(): Promise<{ baseline: Uint8Array; picture: Uint8Array }> {
  const page = plainPicture(1280, 800, 255);
  const baseline = await pictureFile(page);
  ink(page, 100, 300, 40, 12);
  return { baseline, picture: await pictureFile(page) };
}

/**
 * Runs `use` with folders that hold `baseline` as the picture's baseline.
 */
async function withBaseline(
  baseline: Uint8Array,
  use: (folders: { screenshots: URL; baselines: URL }) => Promise<void>,
): Promise<void> {
  await withFolder(async (root) => {
    const folders = {
      screenshots: new URL("shots/", root),
      baselines: new URL("baselines/", root),
    };
    await Deno.mkdir(folders.screenshots);
    await Deno.mkdir(folders.baselines);
    await Deno.writeFile(new URL(NAME, folders.baselines), baseline);
    await use(folders);
  });
}

/**
 * A limited run's result with these reports.
 */
function result(reports: readonly ShotReport[], update = false): RunResult {
  return { reports, screenshots: undefined, baselines: undefined, update };
}

/**
 * The options a compare keeps its pictures with, with or without `--fail-on-tiles`.
 */
function compareOptions(failOnTiles: boolean) {
  return keepOptionsFor(false, true, STEADY, {}, false, failOnTiles);
}

Deno.test("tiles: a changed word is named with its worst tile, counted at the end, and does not fail the run", async () => {
  const { baseline, picture } = await changedWord();
  await withBaseline(baseline, async (folders) => {
    const kept = await keepPicture(NAME, picture, "finished", compareOptions(false), folders);
    const reports = judgedByList([kept], {});
    assertEquals(reportLine(present(reports[0], "the report")), WORD_LINE);
    assertEquals(summaryLines(result(reports)), [countOfOne(1, 0), ONE_TILE_LINE]);
    // The exit code is as it was before the tiles were read, and the picture is opened once.
    assertEquals(runFailed(result(reports)), false);
    assertEquals(retriesPicture(kept, {}), false);
    assertEquals(kept.written, undefined);
    assertEquals(await Deno.readFile(new URL(NAME, folders.baselines)), baseline);
  });
});

Deno.test("tiles: --fail-on-tiles fails the same picture, after the retries every difference gets", async () => {
  const { baseline, picture } = await changedWord();
  await withBaseline(baseline, async (folders) => {
    const kept = await keepPicture(NAME, picture, "finished", compareOptions(true), folders);
    const reports = judgedByList([kept], {});
    assertEquals(runFailed(result(reports)), true);
    assertEquals(retriesPicture(kept, {}), true);
    assertEquals(
      reportLine(present(reports[0], "the report")),
      `${NAME}: DIFFERS from its baseline: 480 pixels (0.05%), 336 of them in the 32 by 32 tile at 96, 288`,
    );
    // It is counted as a difference, so the line for the ones that are only named is not printed.
    assertEquals(summaryLines(result(reports)), [countOfOne(0, 1)]);
    // A hosted runner's differences are the machine's, with the flag too (ADR-0663).
    assertEquals(runFailed(result([kept]), true), false);
    assertEquals(await Deno.readFile(new URL(NAME, folders.baselines)), baseline);
  });
});

Deno.test("tiles: --update writes a changed word as the new baseline, on its last try, and it matches from then on", async () => {
  const { baseline, picture } = await changedWord();
  await withBaseline(baseline, async (folders) => {
    const update = keepOptionsFor(true, false, STEADY, {});
    const location = new URL(NAME, folders.baselines);
    // A first try is never written: it is taken again like every other difference.
    const first = await keepPicture(NAME, picture, "finished", {
      ...update,
      lastTry: false,
    }, folders);
    assertEquals(first.written, undefined);
    assertEquals(retriesPicture(first), true);
    assertEquals(await Deno.readFile(location), baseline);
    // A story whose play failed never gives a baseline.
    const failed = await keepPicture(NAME, picture, "play failed", update, folders);
    assertEquals(failed.written, undefined);
    assertEquals(await Deno.readFile(location), baseline);
    const last = await keepPicture(NAME, picture, "finished", update, folders);
    assertEquals(last.written, true);
    assertEquals(runFailed(result([last], true)), false);
    assert(reportLine(last).endsWith("at 96, 288, written as its baseline"));
    assertEquals(await Deno.readFile(location), picture);
    const after = await keepPicture(NAME, picture, "finished", compareOptions(true), folders);
    assertEquals(reportLine(after), `${NAME}: matches its baseline`);
  });
});

Deno.test("tiles: noise under the limit is neither named nor rewritten", async () => {
  const page = plainPicture(1280, 800, 255);
  const baseline = await pictureFile(page);
  // A block of 24 pixels in one tile is the most the limit allows.
  ink(page, 64, 64, 6, 4);
  const picture = await pictureFile(page);
  await withBaseline(baseline, async (folders) => {
    for (const options of [compareOptions(false), keepOptionsFor(true, true, STEADY, {})]) {
      const kept = await keepPicture(NAME, picture, "finished", options, folders);
      assertEquals(reportLine(kept), `${NAME}: matches its baseline`);
      assertEquals(tileLine([kept]), undefined);
      assertEquals(await Deno.readFile(new URL(NAME, folders.baselines)), baseline);
    }
  });
});

Deno.test("tiles: a listed picture that came inside the share fails as a stale entry, and the last line does not say it passed", () => {
  const word: ShotReport = { name: NAME, phase: "finished", comparison: WORD };
  const stale = judgedByList([word], { [NAME]: 9_000 });
  assertEquals(runFailed(result(stale)), true);
  assertEquals(
    reportLine(present(stale[0], "the report")),
    `${WORD_LINE}, STALE entry in knownDifferences.json: it matches now, remove it`,
  );
  assertEquals(summaryLines(result(stale)), [countOfOne(0, 1), ONE_TILE_LINE]);
});

Deno.test("tiles: with --fail-on-tiles the list judges a tile as it judges every difference", () => {
  const differs: ShotReport = {
    name: NAME,
    phase: "finished",
    comparison: { ...WORD, matches: false },
  };
  // At its listed count it is a known difference, so it is not opened again and does not fail.
  const listed = { [NAME]: WORD.differentPixels };
  const known = judgedByList([differs], listed);
  assertEquals(known[0]?.known, "listed");
  assertEquals(retriesPicture(differs, listed), false);
  assertEquals(runFailed(result(known)), false);
  assertEquals(summaryLines(result(known)), [
    `${countOfOne(0, 0)}, 1 known differences listed`,
  ]);
  // One pixel over the count is worse than listed, so it is opened again and fails.
  const fewer = { [NAME]: WORD.differentPixels - 1 };
  const worse = judgedByList([differs], fewer);
  assertEquals(worse[0]?.known, "worse");
  assertEquals(retriesPicture(differs, fewer), true);
  assertEquals(runFailed(result(worse)), true);
});

Deno.test("tiles: a picture whose story failed fails the run, and the last line does not say it passed", () => {
  for (const phase of ["errored", "play failed"]) {
    const failed: ShotReport = { name: NAME, phase, comparison: WORD };
    assertEquals(runFailed(result([failed])), true);
    // A failed story fails on a hosted runner too, which forgives only a difference (ADR-0663).
    assertEquals(runFailed(result([failed]), true), true);
    assertEquals(reportLine(failed), `${WORD_LINE}, story ${phase.toUpperCase()}`);
    assertEquals(summaryLines(result([failed])), [countOfOne(0, 1), ONE_TILE_LINE]);
  }
});

Deno.test("tiles: only a readable picture of the same size inside the share is named, and names never matter", () => {
  assertEquals(tileOverLimit(WORD), true);
  assertEquals(tileOverLimit({ ...WORD, changedTile: undefined }), false);
  // Over the share it differs already, and needs no second word for it.
  assertEquals(tileOverLimit({ ...WORD, matches: false }), false);
  assertEquals(tileOverLimit("unreadable"), false);
  assertEquals(tileOverLimit(undefined), false);
  assertEquals(tileLine([]), undefined);
  const reports = [...PROTOTYPE_WORDS].map((name): ShotReport => ({
    name,
    phase: "finished",
    comparison: WORD,
  }));
  const others: ShotReport[] = [
    { name: "a", phase: "finished", comparison: "unreadable" },
    { name: "b", phase: "finished", comparison: undefined },
    { name: "c", phase: "finished", comparison: { ...WORD, matches: false } },
  ];
  assert(tileLine([...others, ...reports])?.includes(`gives: ${reports.length} (named above`));
});

Deno.test("tiles: the words name the pixels and the share, and a tile only when one is over the limit", () => {
  assertEquals(
    differenceWords(WORD),
    "480 pixels (0.05%), 336 of them in the 32 by 32 tile at 96, 288",
  );
  assertEquals(differenceWords({ ...WORD, changedTile: undefined }), "480 pixels (0.05%)");
});

Deno.test("tiles: the flag is read from the command line whole, and a mistyped one is refused", () => {
  const flagged = runOptions(["--fail-on-tiles", "--chunk=1/8"]);
  assert(typeof flagged !== "string");
  assertEquals(flagged.failOnTiles, true);
  const plain = runOptions(["app-"]);
  assert(typeof plain !== "string");
  assertEquals(plain.failOnTiles, false);
  for (const typed of ["--fail-on-tile", "--fail-on-tiles=1", "--FAIL-ON-TILES", "--tiles"]) {
    assertEquals(typeof runOptions([typed]), "string", typed);
  }
});
