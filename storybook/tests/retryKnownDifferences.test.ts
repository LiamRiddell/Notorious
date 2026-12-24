/**
 * @module
 * A compare does not take a picture again when the list of known differences already lets it pass
 * (ADR-0634): the verdict is unchanged, only a try that could not change it is saved. A picture
 * that differs unlisted, by more than listed, or of another size is taken again as before, and
 * `--update` takes every difference again. Hostile: prototype names as picture names,
 * a picture of another size, an unreadable baseline.
 */
import { assertEquals } from "@std/assert";
import {
  captureWithRetries,
  judgedByList,
  keepOptionsFor,
  pictureFailed,
  retriesPicture,
  SHOT_RETRIES,
  type ShotReport,
} from "../scripts/screenshots.ts";
import { storyUrl } from "../scripts/storyPages.ts";
import { storyAnswer } from "./storyAnswer.ts";
import type { ComparisonResult } from "../scripts/imageComparison.ts";

const matching: ComparisonResult = {
  matches: true,
  sameSize: true,
  differentPixels: 0,
  differentShare: 0,
  changedTile: undefined,
};
const differing = (pixels: number, sameSize = true): ComparisonResult => ({
  ...matching,
  matches: false,
  sameSize,
  differentPixels: pixels,
  differentShare: pixels / 1_024_000,
});
const report = (name: string, comparison: ShotReport["comparison"]): ShotReport => ({
  name,
  phase: "finished",
  comparison,
});

Deno.test("retry: a picture the list of known differences lets pass is not taken again", () => {
  const known = { "a--one.light.png": 1_000 };
  assertEquals(retriesPicture(report("a--one.light.png", differing(1_000)), known), false);
  assertEquals(retriesPicture(report("a--one.light.png", differing(400)), known), false);
  // Worse than listed, unlisted, or another size: taken again, as before.
  assertEquals(retriesPicture(report("a--one.light.png", differing(1_001)), known), true);
  assertEquals(retriesPicture(report("b--two.light.png", differing(5)), known), true);
  assertEquals(retriesPicture(report("a--one.light.png", differing(10, false)), known), true);
  // No list given (a run with --update): every difference is taken again.
  assertEquals(retriesPicture(report("a--one.light.png", differing(400))), true);
  assertEquals(retriesPicture(report("a--one.light.png", differing(400)), undefined), true);
});

Deno.test("retry: a match, a missing or unreadable baseline and a failed story are never taken again", () => {
  const known = { "a--one.light.png": 1_000 };
  assertEquals(retriesPicture(report("a--one.light.png", matching), known), false);
  assertEquals(retriesPicture(report("a--one.light.png", undefined), known), false);
  assertEquals(retriesPicture(report("a--one.light.png", "unreadable"), known), false);
  assertEquals(
    retriesPicture({ ...report("b--two.light.png", differing(9)), phase: "errored" }, known),
    false,
  );
  assertEquals(SHOT_RETRIES, 2);
});

Deno.test("retry: a picture named like an object property is not found in the list", () => {
  const known = { "a--one.light.png": 1_000 };
  for (const name of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    assertEquals(retriesPicture(report(name, differing(1)), known), true, name);
  }
});

/**
 * A context whose pages record the story each address opens, and whose pictures are one byte.
 */
function recordingContext(opened: string[]) {
  const page = {
    goto: (url: string) => {
      opened.push(new URL(url).searchParams.get("id") ?? "");
      return Promise.resolve();
    },
    waitForFunction: () => Promise.resolve(),
    evaluate: <Result>(script: string) => Promise.resolve<Result>(JSON.parse(storyAnswer(script))),
    screenshot: () => Promise.resolve(new Uint8Array([1])),
    mouse: {
      move: () => Promise.resolve(),
      down: () => Promise.resolve(),
      up: () => Promise.resolve(),
      wheel: () => Promise.resolve(),
    },
    keyboard: { down: () => Promise.resolve(), up: () => Promise.resolve() },
    on: () => {},
    close: () => Promise.resolve(),
  };
  return { newPage: () => Promise.resolve(page) };
}

Deno.test("retry: a listed difference is opened once, an unlisted and a worse one are opened again", async () => {
  const known = { "listed--one.light.png": 800, "worse--two.light.png": 100 };
  const ids = ["listed--one", "worse--two", "unlisted--three"];
  for (const list of [known, undefined]) {
    const opened: string[] = [];
    const reports = await captureWithRetries(
      recordingContext(opened),
      ids,
      (id) => `${id}.light.png`,
      (id) => storyUrl("http://127.0.0.1:1/", id, "light"),
      (name) => Promise.resolve(report(name, differing(500))),
      undefined,
      undefined,
      list,
    );
    const times = (id: string) => opened.filter((each) => each === id).length;
    // Without the list every difference is opened three times; with it, only a listed one is not.
    assertEquals(times("listed--one"), list === undefined ? SHOT_RETRIES + 1 : 1);
    assertEquals(times("worse--two"), SHOT_RETRIES + 1);
    assertEquals(times("unlisted--three"), SHOT_RETRIES + 1);
    assertEquals(reports.length, 3);
  }
});

Deno.test("retry: for a picture that looks the same on every try, the verdict is the same with or without the skip", async () => {
  // The proof the skip changes no verdict: a steady picture (every try gives the same comparison) is
  // judged by the list and by pictureFailed exactly as before, over every kind of listing and size.
  const comparisons: ShotReport["comparison"][] = [
    matching,
    differing(1),
    differing(500),
    differing(1_000),
    differing(1_001),
    differing(900_000),
    differing(500, false),
    "unreadable",
    undefined,
  ];
  const lists: Record<string, number>[] = [{}, { "p--one.light.png": 1 }, {
    "p--one.light.png": 500,
  }, {
    "p--one.light.png": 1_000,
  }, { "p--one.light.png": 900_000 }];
  for (const comparison of comparisons) {
    for (const list of lists) {
      const outcome = async (known: Record<string, number> | undefined) => {
        const opened: string[] = [];
        const reports = await captureWithRetries(
          recordingContext(opened),
          ["p--one"],
          (id) => `${id}.light.png`,
          (id) => storyUrl("http://127.0.0.1:1/", id, "light"),
          (name) => Promise.resolve(report(name, comparison)),
          undefined,
          undefined,
          known,
        );
        const judged = judgedByList(reports, list);
        return judged.map((each) => ({ failed: pictureFailed(each), known: each.known }));
      };
      assertEquals(
        await outcome(list),
        await outcome(undefined),
        JSON.stringify([comparison, list]),
      );
    }
  }
});

Deno.test("retry: a listed picture that passes on its first look is a pass by the run's own rule", () => {
  // What is skipped is only a try that could not turn a pass into a better one.
  for (const pixels of [1, 400, 1_000]) {
    const first = report("p--one.light.png", differing(pixels));
    const [judged] = judgedByList([first], { "p--one.light.png": 1_000 });
    assertEquals(judged?.known, "listed");
    assertEquals(pictureFailed(judged ?? first), false);
    assertEquals(retriesPicture(first, { "p--one.light.png": 1_000 }), false);
  }
});

/**
 * Runs one picture through captureWithRetries where try number n gives `tries[n - 1]` (the last
 * one repeats), and answers the judged report. `known` is what the retry rule is given.
 */
async function judgedAfterTries(
  tries: readonly { readonly phase: string; readonly comparison: ShotReport["comparison"] }[],
  list: Record<string, number>,
  known: Record<string, number> | undefined,
) {
  const opened: string[] = [];
  // The keep function is called once per try, so a counter says which try it is.
  let tryNumber = 0;
  const reports = await captureWithRetries(
    recordingContext(opened),
    ["p--one"],
    (id) => `${id}.light.png`,
    (id) => storyUrl("http://127.0.0.1:1/", id, "light"),
    (name) => {
      const each = tries[Math.min(tryNumber, tries.length - 1)];
      tryNumber++;
      return Promise.resolve(
        { name, phase: each?.phase ?? "finished", comparison: each?.comparison },
      );
    },
    undefined,
    undefined,
    known,
  );
  const [judged] = judgedByList(reports, list);
  return {
    opened: opened.length,
    judged,
    failed: judged === undefined ? false : pictureFailed(judged),
  };
}

Deno.test("retry: the one verdict that changes is a listed picture whose later look differs, and its first look now decides", async () => {
  // The only behavior change of ADR-0634, pinned: a picture that is "listed" on its first look and
  // something else on a later one (worse, matching, or a crashed story). Before, the last try
  // decided and the run failed; now the first look decides and it passes. It cannot add a failure.
  const list = { "p--one.light.png": 1_000 };
  const listedFirst = { phase: "finished", comparison: differing(500) } as const;
  const laterLooks = [
    { name: "worse", look: { phase: "finished", comparison: differing(1_500) } },
    { name: "matching", look: { phase: "finished", comparison: matching } },
    { name: "crashed", look: { phase: "errored", comparison: undefined } },
  ] as const;
  for (const { name, look } of laterLooks) {
    const before = await judgedAfterTries([listedFirst, look], list, undefined);
    const after = await judgedAfterTries([listedFirst, look], list, list);
    // Before: the last try decided. A crash ends the retries, so it is the second look.
    assertEquals(before.failed, true, `${name}: the last try decided, and failed`);
    // After: opened once, judged by its first look, passes.
    assertEquals(after.opened, 1, name);
    assertEquals(after.judged?.known, "listed", name);
    assertEquals(after.failed, false, name);
  }
  // The other way round (worse first, listed later): the first look is not "listed", so it is taken
  // again, and stops at the look that is. The verdict is the same as before, where the last try decided.
  const worseThenListed = await judgedAfterTries(
    [{ phase: "finished", comparison: differing(1_500) }, listedFirst],
    list,
    list,
  );
  assertEquals(worseThenListed.opened, 2);
  assertEquals(worseThenListed.judged?.known, "listed");
});

Deno.test("retry: --update is never given the list, so a first try cannot be written as the baseline", async () => {
  const known = { "p--one.light.png": 1_000 };
  const unsteady = new Set<string>();
  const forUpdate = keepOptionsFor(true, false, unsteady, known);
  assertEquals(forUpdate.update, true);
  assertEquals("known" in forUpdate, false);
  const forCompare = keepOptionsFor(false, false, unsteady, known);
  assertEquals(forCompare.update, false);
  assertEquals(forCompare.known, known);
  // With the options of --update the picture is opened on every try, and only the last is written.
  const lastTries: boolean[] = [];
  await captureWithRetries(
    recordingContext([]),
    ["p--one"],
    (id) => `${id}.light.png`,
    (id) => storyUrl("http://127.0.0.1:1/", id, "light"),
    (name, _picture, _phase, lastTry) => {
      lastTries.push(lastTry);
      return Promise.resolve(report(name, differing(500)));
    },
    undefined,
    undefined,
    forUpdate.known,
  );
  assertEquals(lastTries, [false, false, true]);
});
