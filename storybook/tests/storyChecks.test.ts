/// <reference lib="dom" />
import { assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { StoryCheckError } from "../harness/assertions.ts";
import {
  collectedFindings,
  ENFORCED_STORIES,
  isStoryCheckName,
  judge,
  modeOf,
  runCheck,
  STORY_CHECK_NAMES,
} from "../harness/storyChecks.ts";

Deno.test("story checks: a story outside a check's list only reports", () => {
  assertEquals(modeOf("live-region", "app-anything--story", {}), "report");
  assertEquals(modeOf("live-region", "", undefined), "report");
});

Deno.test("story checks: a story a check's list names is enforced, and a story may only turn it off", () => {
  const listed = ENFORCED_STORIES["live-region"];
  const prefix = listed[0];
  if (prefix !== undefined) {
    assertEquals(modeOf("live-region", `${prefix}--x`, {}), "enforce");
  }
  assertEquals(
    modeOf("live-region", "x", { storyChecks: { "live-region": "off" } }),
    "off",
  );
  // No word in a story's parameters switches a check on or makes it laxer than off.
  for (const word of ["enforce", "report", "warn", "", "OFF"]) {
    assertEquals(
      modeOf("live-region", "x", { storyChecks: { "live-region": word } }),
      "report",
    );
  }
  for (
    const parameters of [null, 4, "off", [], { storyChecks: null }, {
      storyChecks: 3,
    }]
  ) {
    assertEquals(modeOf("live-region", "x", parameters), "report");
  }
});

Deno.test("story checks: prototype names in the parameters change nothing", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(
      modeOf("live-region", "x", { storyChecks: { [word]: "off" } }),
      "report",
    );
    assertEquals(
      modeOf("live-region", "x", { [word]: { "live-region": "off" } }),
      "report",
    );
  }
  assertEquals(isStoryCheckName("__proto__"), false);
  assertEquals(isStoryCheckName("toString"), false);
  assertEquals(isStoryCheckName(7), false);
  for (const name of STORY_CHECK_NAMES) {
    assertEquals(isStoryCheckName(name), true);
  }
});

Deno.test("story checks: no problem is no finding, a reported one is kept, an enforced one throws", () => {
  // Quiet story, then a reported finding, a story turned off, and an enforced prefix.
  const before = collectedFindings().length;
  judge("live-region", "app-quiet--story", {}, []);
  assertEquals(collectedFindings().length, before);
  const printed: string[] = [];
  const print = (line: string) => void printed.push(line);
  judge(
    "live-region",
    "app-loud--story",
    {},
    ["a region arrived with text"],
    undefined,
    print,
  );
  judge(
    "live-region",
    "app-loud--story",
    {
      storyChecks: { "live-region": "off" },
    },
    ["x"],
    undefined,
    print,
  );
  assertEquals(collectedFindings().length, before + 1);
  assertEquals(collectedFindings().at(-1)?.story, "app-loud--story");
  assertStringIncludes(
    printed[0] ?? "",
    "[story check live-region] app-loud--story",
  );
  assertEquals(printed.length, 1);
  const listed = { ...ENFORCED_STORIES, "live-region": ["enforced-here"] };
  assertThrows(
    () =>
      judge(
        "live-region",
        "enforced-here--story",
        {},
        ["first", "second"],
        listed,
      ),
    StoryCheckError,
    "first; second",
  );
  assertEquals(modeOf("live-region", "elsewhere--story", {}, listed), "report");
});

Deno.test("story checks: a check that cannot read the page is a finding in report mode and an error in enforce mode", () => {
  // Broken reader: a finding in report mode, an error when enforced, nothing when off.
  const printed: string[] = [];
  const print = (line: string) => void printed.push(line);
  const broken = (): string[] => {
    throw new TypeError("the page was not there");
  };
  runCheck("live-region", "app-a--b", {}, broken, undefined, print);
  assertStringIncludes(
    printed[0] ?? "",
    "the check could not read the page: the page was not there",
  );
  const listed = { ...ENFORCED_STORIES, "live-region": ["app-a"] };
  assertThrows(
    () => runCheck("live-region", "app-a--b", {}, broken, listed, print),
    TypeError,
  );
  const quiet: string[] = [];
  runCheck(
    "live-region",
    "app-a--b",
    { storyChecks: { "live-region": "off" } },
    broken,
    undefined,
    (line) => void quiet.push(line),
  );
  assertEquals(quiet, []);
  runCheck("live-region", "app-a--b", {}, () => [], undefined, print);
  assertEquals(printed.length, 1);
});

Deno.test("story checks: the chrome overlap check fails every story, and only the story's own off silences it (#3135)", () => {
  // Every story is enforced, whatever its id looks like, including ones built to confuse a prefix.
  for (
    const id of [
      "app-agent-chat--docked",
      "",
      "x",
      ...PROTOTYPE_WORDS.map((word) => `${word}--a`),
    ]
  ) {
    assertEquals(modeOf("chrome-overlap", id, {}), "enforce", id);
    assertThrows(
      () =>
        judge(
          "chrome-overlap",
          id,
          {},
          ["<div> overlaps <div>"],
          undefined,
          () => {},
        ),
      StoryCheckError,
      "chrome-overlap",
    );
  }
  // A quiet story passes, and a story that planted an overlap on purpose says `off`.
  judge("chrome-overlap", "app-quiet--story", {}, []);
  assertEquals(
    modeOf("chrome-overlap", "app-planted--story", {
      storyChecks: { "chrome-overlap": "off" },
    }),
    "off",
  );
  // A word other than `off` never makes the check laxer, and the other checks stay as they were.
  assertEquals(
    modeOf("chrome-overlap", "app-x--y", {
      storyChecks: { "chrome-overlap": "report" },
    }),
    "enforce",
  );
  assertEquals(modeOf("hit-target", "app-x--y", {}), "report");
});
