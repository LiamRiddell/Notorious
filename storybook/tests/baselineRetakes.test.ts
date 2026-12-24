/**
 * @module
 * The log of baseline retakes (baselineRetakes.ts, baselineChanges.ts, ADR-0560): a changed
 * baseline needs a row, new on this branch, that names its whole story id; an empty or hostile
 * log reads as a refusal; and the log in the repository covers every baseline the branch has
 * changed. Hostile: prototype names, a name with no story, look-alike letters, oversized rows, a
 * prefix in place of an id, an old row standing in for a later retake, a base that is missing.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import {
  newRetakes,
  readRetakes,
  type Retake,
  unloggedRetakes,
} from "../scripts/baselineRetakes.ts";
import { baseCommit, baseRetakes, changedBaselineNames } from "../scripts/baselineChanges.ts";

import { removeWithRetry } from "#test-kit";
const ROW = {
  stories: ["app-screens--settings-about"],
  reason: "the Find a setting field",
  issue: 2788,
};

Deno.test("retakes: a changed picture whose story a new row names is logged, and one that is not is named", () => {
  const log = readRetakes(JSON.stringify([ROW]));
  assertEquals(
    unloggedRetakes(
      ["app-screens--settings-about.light.png", "app-screens--home.dark.png"],
      log,
    ),
    ["app-screens--home.dark.png"],
  );
  assertEquals(
    unloggedRetakes(["kit-parts--button.light.png", "kit-parts--button.dark.png"], [{
      ...ROW,
      stories: ["kit-parts--button"],
    }]),
    [],
  );
});

Deno.test("retakes: a prefix, a group name or a short name is refused, never read as covering many stories", () => {
  for (
    const story of [
      "a",
      "app-screens--",
      "app-screens",
      "app-screens--settings-",
      "Kit--Button",
      "",
    ]
  ) {
    assertThrows(
      () => readRetakes(JSON.stringify([{ ...ROW, stories: [story] }])),
      Error,
      "",
      story,
    );
  }
  // The whole id of one story does not cover its neighbor.
  assertEquals(
    unloggedRetakes(["app-screens--settings-about-more.light.png"], [ROW]),
    ["app-screens--settings-about-more.light.png"],
  );
});

Deno.test("retakes: only a row new against the base counts, and an edited old row is new", () => {
  const old: Retake = { ...ROW, stories: ["kit-parts--button"] };
  const fresh: Retake = { ...ROW, stories: ["kit-parts--button"], issue: 3000 };
  assertEquals(newRetakes([old], [old]), []);
  assertEquals(newRetakes([old], [old, fresh]), [fresh]);
  assertEquals(newRetakes([], [old]), [old]);
  // A second retake of the same story is not covered by the first row.
  assertEquals(
    unloggedRetakes(["kit-parts--button.light.png"], newRetakes([old], [old])),
    ["kit-parts--button.light.png"],
  );
});

Deno.test("retakes: a file that is not a baseline is left out, and an empty log names every picture", () => {
  assertEquals(unloggedRetakes(["notes.txt", "README.md"], []), []);
  assertEquals(unloggedRetakes(["a--b.light.png"], []), ["a--b.light.png"]);
});

Deno.test("retakes: a row with no stories, a short reason or a bad issue is refused", () => {
  for (
    const bad of [
      { ...ROW, stories: [] },
      { ...ROW, reason: "short" },
      { ...ROW, issue: 0 },
      { ...ROW, issue: 1.5 },
      { ...ROW, stories: [""] },
      { stories: ROW.stories, reason: ROW.reason },
    ]
  ) assertThrows(() => readRetakes(JSON.stringify([bad])));
  assertThrows(() => readRetakes("{}"));
  assertThrows(() => readRetakes("not json"));
});

Deno.test("retakes: prototype names and look-alike letters name no real story", () => {
  assertThrows(() => readRetakes(JSON.stringify([{ ...ROW, stories: ["__proto__"] }])));
  const log = readRetakes(
    JSON.stringify([{ ...ROW, stories: ["constructor--toString"] }]).toLowerCase(),
  );
  assertEquals(unloggedRetakes(["app-screens--home.light.png"], log), [
    "app-screens--home.light.png",
  ]);
  // A Cyrillic first letter is not the app screens (and is not a story id at all).
  assertThrows(() => readRetakes(JSON.stringify([{ ...ROW, stories: ["аpp-screens--home"] }])));
});

Deno.test("retakes: an oversized log is refused, not read slowly", () => {
  const rows = Array.from({ length: 20_001 }, () => ROW);
  assertThrows(() => readRetakes(JSON.stringify(rows)));
});

Deno.test("retakes: a repository with no base branch is refused by name, not read as unchanged", async () => {
  // A fresh repository has a commit but no origin/develop, as a checkout that never fetched.
  const folder = await Deno.makeTempDir();
  try {
    const run = (...args: string[]) =>
      new Deno.Command("git", { args, cwd: folder, stdout: "null", stderr: "null" }).output();
    await run("init", "-q");
    // The check must name the missing base, not pass for lack of anything to compare.
    await run(
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "x",
    );
    await assertRejects(
      () => baseCommit(new URL(`file:///${folder.replaceAll("\\", "/")}/`)),
      Error,
      "origin/develop",
    );
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("retakes: a repository with only origin/main, as the public one, reads its base from main", async () => {
  const folder = await Deno.makeTempDir();
  try {
    const run = async (...args: string[]): Promise<string> => {
      const output = await new Deno.Command("git", {
        args: ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args],
        cwd: folder,
        stdout: "piped",
        stderr: "null",
      }).output();
      return new TextDecoder().decode(output.stdout).trim();
    };
    await run("init", "-q", "-b", "main");
    await run("commit", "-q", "--allow-empty", "-m", "x");
    const head = await run("rev-parse", "HEAD");
    await run("update-ref", "refs/remotes/origin/main", head);
    // A later commit on the branch keeps the merge base at the commit main points to.
    await run("commit", "-q", "--allow-empty", "-m", "y");
    assertEquals(await baseCommit(new URL(`file:///${folder.replaceAll("\\", "/")}/`)), head);
  } finally {
    await removeWithRetry(folder);
  }
});

Deno.test("retakes: every baseline this branch changed against the base has a new row in storybook/retakes.json", async () => {
  const root = new URL("../../", import.meta.url);
  const base = await baseCommit(root);
  const names = await changedBaselineNames(root, base);
  const current = readRetakes(await Deno.readTextFile(new URL("../retakes.json", import.meta.url)));
  const missing = unloggedRetakes(names, newRetakes(await baseRetakes(root, base), current));
  assert(
    missing.length === 0,
    `${missing.length} changed baselines have no new row in storybook/retakes.json, such as ` +
      `${missing.slice(0, 3).join(", ")}`,
  );
});
