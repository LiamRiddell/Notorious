import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { join } from "@std/path";
import { assertFasterThan, PROTOTYPE_WORDS, removeWithRetry } from "#test-kit";
import { countReleases, RELEASES_PAGE, updateCounts } from "../releaseCounts.ts";

/**
 * A small plan page: one cut release, two open ones in a range with a dropped one between them, and
 * one with no number. Its counts are right.
 */
const PAGE = `# Release plan

## Where things stand

| Release | Goals done | In progress | Not started |
| --- | --- | --- | --- |
| 0.1.0, released with one goal NOT HELD, moved to 0.2.0 | 1 | 1 | 0 |
| 0.2.0 to 0.4.0 | 1 | 1 | 2 |
| Tables, 0.3.0, dropped by the owner | 0 | 0 | 0 |
| Right-to-left, not scheduled (no date) | 0 | 0 | 1 |

## The releases

| Version | Name | State |
| --- | --- | --- |
| 0.1.0 | First | Released 2026-10-04 |
| 0.2.0 | Second | In progress |
| 0.3.0 | Third | Dropped by the owner |
| 0.4.0 | Fourth | Planned, not started |
| None | Tables | Dropped by the owner |
| None | Right-to-left | Deferred by the owner |

## Tracking the goals

### 0.1.0 First

| Goal | State | Evidence |
| --- | --- | --- |
| It starts | Done | a test |
| It is fast | NOT HELD | no reading |

### 0.2.0 Second

| Goal | State | Evidence |
| --- | --- | --- |
| A search finds \`a \\| b\` | Done | a test |
| It is found by keyboard | In progress | to come |

| Budget | State | Note |
| --- | --- | --- |
| A table that is not goals | Done | not counted |

#### A lane of its own

| Goal | State | Evidence |
| --- | --- | --- |
| A lane counts too | Not started | to come |

### 0.3.0 Third (dropped)

| Goal | State | Evidence |
| --- | --- | --- |
| It was wanted | Dropped | never |

### 0.4.0 Fourth

| Goal | State | Evidence |
| --- | --- | --- |
| It comes last | Not started | to come |

### Tables (dropped, planned as 0.3.0)

| Goal | State | Evidence |
| --- | --- | --- |
| Cells | Dropped | never |

### Right-to-left (not scheduled)

| Goal | State | Evidence |
| --- | --- | --- |
| It is mirrored | Not started | to come |

## How the plan changed

| Goal | State | Evidence |
| --- | --- | --- |
| A goal of another section | Done | not counted |
`;

/**
 * The page with one text in it changed, which has to be there once.
 */
function changed(from: string, to: string, page = PAGE): string {
  assertEquals(page.split(from).length, 2, from);
  return page.replace(from, () => to);
}

/**
 * The line of the page that `text` starts on.
 */
function lineOf(text: string): number {
  assertEquals(PAGE.split(text).length, 2, text);
  return PAGE.slice(0, PAGE.indexOf(text)).split("\n").length;
}

/**
 * The line of the goal the tests change.
 */
const LAST_GOAL = lineOf("| It comes last");

/**
 * The problems of the page with one text changed, which leave the page as it was.
 */
function problemsOf(from: string, to: string): readonly string[] {
  const page = changed(from, to);
  const { text, changes, problems } = countReleases(page);
  if (problems.length > 0) assertEquals({ text, changes }, { text: page, changes: [] });
  return problems;
}

Deno.test("release counts: a page whose counts are right is left as it is", () => {
  assertEquals(countReleases(PAGE), { text: PAGE, changes: [], problems: [] });
});

Deno.test("release counts: a goal that moves is counted into its row, and only that row changes", () => {
  const moved = changed("| It comes last | Not started |", "| It comes last | Done |");
  const { text, changes, problems } = countReleases(moved);
  assertEquals(problems, []);
  assertEquals(changes, ['8: "0.2.0 to 0.4.0" said 1, 1, 2 and the goal tables say 2, 1, 1']);
  assertEquals(
    text,
    changed("| 0.2.0 to 0.4.0 | 1 | 1 | 2 |", "| 0.2.0 to 0.4.0 | 2 | 1 | 1 |", moved),
  );
  // The page it wrote is right, so a second run has nothing to say.
  assertEquals(countReleases(text), { text, changes: [], problems: [] });
});

Deno.test("release counts: a cut row is kept, whatever it says and whatever its goals read", () => {
  const cut = "| 0.1.0, released with one goal NOT HELD, moved to 0.2.0 | ";
  assertEquals(countReleases(changed(`${cut}1 | 1 | 0 |`, `${cut}All | | |`)).changes, []);
  assertEquals(countReleases(changed("| It is fast | NOT HELD |", "| It is fast | |")).changes, []);
  // A release cut later keeps its counts too, once it has a row of its own.
  const own = changed(
    "| 0.2.0 to 0.4.0 | 1 | 1 | 2 |",
    "| 0.2.0, released | 9 | 9 | 9 |\n| 0.2.0 to 0.4.0 | 9 | 9 | 9 |",
  );
  const released = changed("| Second | In progress |", "| Second | Released today |", own);
  assertEquals(countReleases(released).changes, [
    '9: "0.2.0 to 0.4.0" said 9, 9, 9 and the goal tables say 0, 0, 1',
  ]);
});

Deno.test("release counts: anything written in a count is put right, a word or nothing", () => {
  for (const wrong of ["all | | ", "1 | 1 | two", "01 | 1 | 2", "**1** | 1 | 2"]) {
    const page = changed("| 0.2.0 to 0.4.0 | 1 | 1 | 2 |", `| 0.2.0 to 0.4.0 | ${wrong} |`);
    assertEquals(countReleases(page).text, PAGE, wrong);
  }
});

Deno.test("release counts: CRLF line ends stay", () => {
  const windows = changed("| It comes last | Not started |", "| It comes last | Done |")
    .replaceAll("\n", "\r\n");
  const { text, changes } = countReleases(windows);
  assertEquals(changes.length, 1);
  assertStringIncludes(text, "| 0.2.0 to 0.4.0 | 2 | 1 | 1 |\r\n");
  assertEquals(text.replaceAll("\r\n", "").includes("\n"), false);
});

Deno.test("release counts: after a merge that clashed in the counts, either side gives one page", () => {
  const row = "| 0.2.0 to 0.4.0 | 1 | 1 | 2 |";
  // One change finished a goal and the other started one, so the merged goal tables hold both.
  const goals = changed(
    "| It is found by keyboard | In progress |",
    "| It is found by keyboard | Done |",
    changed("| It comes last | Not started |", "| It comes last | In progress |"),
  );
  const sides = ["| 0.2.0 to 0.4.0 | 2 | 0 | 2 |", "| 0.2.0 to 0.4.0 | 1 | 2 | 1 |"];
  const right = changed(row, "| 0.2.0 to 0.4.0 | 2 | 1 | 1 |", goals);
  for (const side of sides) assertEquals(countReleases(changed(row, side, goals)).text, right);
  // With the clash still in the page nothing is counted.
  const clash = ["<<<<<<< HEAD", sides[0], "=======", sides[1], ">>>>>>> develop"].join("\n");
  const { text, problems } = countReleases(changed(row, clash, goals));
  assertEquals(text, changed(row, clash, goals));
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0] ?? "", "<<<<<<< HEAD");
});

Deno.test("release counts: two changes that wrote the same number merge clean and are caught", () => {
  // Each change counted 2 done from 1, so git sees one edit twice and keeps 2 where 3 is right.
  const both = changed(
    "| 0.2.0 to 0.4.0 | 1 | 1 | 2 |",
    "| 0.2.0 to 0.4.0 | 2 | 1 | 1 |",
    changed(
      "| A lane counts too | Not started |",
      "| A lane counts too | Done |",
      changed("| It comes last | Not started |", "| It comes last | Done |"),
    ),
  );
  assertEquals(countReleases(both).changes, [
    '8: "0.2.0 to 0.4.0" said 2, 1, 1 and the goal tables say 3, 1, 0',
  ]);
});

Deno.test("release counts: a goal with no state, or one nobody knows, fails by line and name", () => {
  const goal = "| It comes last | Not started |";
  assertEquals(problemsOf(goal, "| It comes last | |"), [
    `${LAST_GOAL}: the goal "It comes last" has no state: write one of Done, In progress, ` +
    "Not started, Dropped, with nothing around it",
  ]);
  const odd = [
    "**Done**",
    "done",
    "Done.",
    "Finished",
    "Done, mostly",
    "NOT HELD",
    // A Cyrillic letter in place of the o.
    "D\u043Ene",
    "<script>alert(1)</script>",
    ...PROTOTYPE_WORDS,
  ];
  for (const state of odd) {
    const problems = problemsOf(goal, `| It comes last | ${state} |`);
    assertEquals(problems.length, 1, state);
    assertStringIncludes(
      problems[0] ?? "",
      `${LAST_GOAL}: the goal "It comes last" has a state nobody knows, "${state}"`,
    );
  }
});

Deno.test("release counts: a goal table with no State column has no states", () => {
  const problems = problemsOf(
    "### 0.4.0 Fourth\n\n| Goal | State | Evidence |",
    "### 0.4.0 Fourth\n\n| Goal | Status | Evidence |",
  );
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0] ?? "", `${LAST_GOAL}: the goal "It comes last" has no state`);
});

Deno.test("release counts: a bar inside a cell is refused before it moves a state", () => {
  const problems = problemsOf(
    "| It comes last | Not started |",
    "| Keys `a | Done | b` | Dropped |",
  );
  assertEquals(problems, [
    `${LAST_GOAL}: a row of 5 cell(s) in a table of 3 (a bar inside a cell is written \\|, ` +
    "and a merge marker has to go): Keys `a",
  ]);
});

Deno.test("release counts: a release in no row, or in two, fails by name", () => {
  assertEquals(problemsOf("| 0.2.0 to 0.4.0 |", "| 0.2.0 to 0.3.0 |"), [
    '19: the release "0.4.0" is in no row of "Where things stand"',
  ]);
  assertEquals(problemsOf("| 0.2.0 to 0.4.0 |", "| 0.2.0 and 0.4.0 |").length, 0);
  assertEquals(
    problemsOf(
      "| 0.2.0 to 0.4.0 | 1 | 1 | 2 |",
      "| 0.2.0 to 0.4.0 | 1 | 1 | 2 |\n| 0.4.0 to 0.4.0 | 1 | 1 | 2 |",
    ),
    ['20: the release "0.4.0" is in more than one row (lines 8, 9) of "Where things stand"'],
  );
  // A release the label only talks about, after its first words, is in no row for it.
  assertEquals(problemsOf("| Right-to-left, not scheduled", "| Later, Right-to-left"), [
    '21: the release "Right-to-left" is in no row of "Where things stand"',
    '10: the row "Later, Right-to-left (no date)" counts no release',
  ]);
});

Deno.test("release counts: a release with goals that the plan does not list fails by name", () => {
  assertEquals(problemsOf("### 0.4.0 Fourth", "### 0.40.0 Fourth"), [
    `${LAST_GOAL - 2}: the release "0.40.0 Fourth" is not in "The releases"`,
    '19: the release "0.4.0" has no goals to count',
  ]);
  assertEquals(problemsOf("| 0.4.0 | Fourth | Planned", "| 0.2.0 | Fourth | Planned").slice(0, 1), [
    '19: the release "0.2.0" is listed twice',
  ]);
  for (const word of PROTOTYPE_WORDS) {
    const problems = problemsOf("### 0.4.0 Fourth", `### ${word}`);
    assertStringIncludes(problems[0] ?? "", `the release "${word}" is not in "The releases"`);
  }
});

Deno.test("release counts: a release in a state nobody knows, or cut inside an open row, fails", () => {
  const unknown = problemsOf("| Fourth | Planned, not started |", "| Fourth | Shipped |");
  assertEquals(unknown.length, 1);
  assertStringIncludes(
    unknown[0] ?? "",
    '19: the release "0.4.0" has a state nobody knows, "Shipped"',
  );
  assertEquals(problemsOf("| Second | In progress |", "| Second | Released today |"), [
    '8: the row "0.2.0 to 0.4.0" holds 0.2.0, which is cut: give a cut release a row of its own',
  ]);
});

Deno.test("release counts: a page without the counts table, or with other columns, is refused", () => {
  const needs = '1: "Where things stand" needs one table of Release, Goals done, In progress, ' +
    "Not started";
  for (
    const [from, to] of [
      ["## Where things stand", "## Where it stands"],
      ["| Goals done | In progress |", "| In progress | Goals done |"],
      ["| Release | Goals done |", "| Row | Goals done |"],
    ] as const
  ) assertEquals(problemsOf(from, to)[0], needs, to);
  assertEquals(countReleases("").problems, [needs]);
});

Deno.test("release counts: every problem is told at once", () => {
  const page = changed(
    "| A lane counts too | Not started |",
    "| A lane counts too | Soon |",
    changed("| It comes last | Not started |", "| It comes last | |"),
  );
  assertEquals(countReleases(page).problems.map((one) => one.split(":")[0]), [
    String(lineOf("| A lane counts too")),
    String(LAST_GOAL),
  ]);
});

Deno.test("release counts: the task writes the page, the check does not, and a problem stops both", async () => {
  const root = await Deno.makeTempDir();
  const path = join(root, RELEASES_PAGE);
  try {
    // The public repository has no plan page, so there is nothing to count there.
    assertEquals(await updateCounts(root, true), null);
    await Deno.mkdir(join(root, "docs"));
    const moved = changed("| It comes last | Not started |", "| It comes last | Done |");
    await Deno.writeTextFile(path, moved);
    assertEquals((await updateCounts(root, true))?.changes.length, 1);
    assertEquals(await Deno.readTextFile(path), moved);
    assertEquals((await updateCounts(root, false))?.changes.length, 1);
    assertEquals(await Deno.readTextFile(path), countReleases(moved).text);
    assertEquals((await updateCounts(root, true))?.changes, []);
    const broken = changed("| It comes last | Done |", "| It comes last | Soon |", moved);
    await Deno.writeTextFile(path, broken);
    assertEquals((await updateCounts(root, false))?.problems.length, 1);
    assertEquals(await Deno.readTextFile(path), broken);
  } finally {
    await removeWithRetry(root);
  }
});

Deno.test("release counts: a plan of 3,000 releases is counted at once", () => {
  const versions = Array.from({ length: 3_000 }, (_, index) => `0.${index + 10}.0`);
  const page = changed(
    "| 0.4.0 | Fourth | Planned, not started |",
    ["| 0.4.0 | Fourth | Planned |", ...versions.map((one) => `| ${one} | Next | Planned |`)]
      .join("\n"),
    changed("| 0.2.0 to 0.4.0 |", "| 0.2.0 to 0.3009.0 |"),
  ) + versions.map((one) =>
    `\n### ${one} Next\n\n| Goal | State |\n| --- | --- |\n| It works | Done |\n`
  ).join("");
  const inside = changed(
    "## How the plan changed",
    "### How the plan changed (not a release)",
    page,
  );
  const started = performance.now();
  const { problems } = countReleases(inside);
  assertFasterThan(performance.now() - started, 5_000, "the time limit");
  assert(problems.every((one) => one.includes("How the plan changed")), problems.join("\n"));
});
