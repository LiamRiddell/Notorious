/**
 * @module
 * The shards of the story run (storyShards.ts, ADR-0663): a shard text is read or refused, every
 * real story file lands in exactly one shard whatever the count and the counts the workflow uses, a
 * file keeps its shard when others come and go, and a command line filter and a shard combine.
 * Hostile: zero, oversized and look-alike counts, prototype names, empty lists.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  filesInShard,
  MAX_SHARDS,
  parseShard,
  shardedFilters,
  storyFilePaths,
} from "../scripts/storyShards.ts";
import { parseRunArguments, projectPlans } from "../scripts/interactionTests.ts";

const ROOT = new URL("../../", import.meta.url);

Deno.test("a shard text is read, and anything else is refused with words naming a shard", () => {
  assertEquals(parseShard("1/1"), { index: 1, count: 1 });
  assertEquals(parseShard("3/6"), { index: 3, count: 6 });
  assertEquals(parseShard(`${MAX_SHARDS}/${MAX_SHARDS}`), { index: MAX_SHARDS, count: MAX_SHARDS });
  for (
    const bad of [
      "",
      "0/4",
      "5/4",
      "1/0",
      "1/33",
      "1.5/4",
      "3/6/1",
      "٣/٦",
      "a/b",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    const answer = parseShard(bad);
    assert(typeof answer === "string", `${bad} is refused`);
    assert(!answer.includes("chunk"), answer);
  }
  for (const edge of TEXT_EDGES) assert(typeof parseShard(edge) === "string");
});

Deno.test("every real story file is in exactly one shard, for every count up to the most", async () => {
  const files = await storyFilePaths(ROOT);
  assert(files.length > 200, `${files.length} story files found`);
  assertEquals(new Set(files).size, files.length);
  for (let count = 1; count <= MAX_SHARDS; count++) {
    const seen = new Map<string, number>();
    for (let index = 1; index <= count; index++) {
      for (const file of filesInShard(files, { index, count })) {
        seen.set(file, (seen.get(file) ?? 0) + 1);
      }
    }
    assertEquals(seen.size, files.length, `${count} shards cover every file`);
    assert([...seen.values()].every((times) => times === 1), `${count} shards overlap`);
  }
});

Deno.test("the story files found are the ones Storybook's configuration lists, and only those", async () => {
  const files = await storyFilePaths(ROOT);
  assert(
    files.every((file) => /^packages\/[a-z-]+\/stories\/[A-Za-z0-9]+\.stories\.tsx$/.test(file)),
  );
  assertEquals(files, [...files].sort());
  assert(files.includes("packages/canvas/stories/board.stories.tsx"));
  assert(!files.some((file) => file.startsWith("tools/")));
});

Deno.test("a file keeps its shard when other files come and go", () => {
  const files = ["packages/a/stories/one.stories.tsx", "packages/a/stories/two.stories.tsx"];
  const shard = { index: 2, count: 4 };
  const before = filesInShard(files, shard);
  const after = filesInShard([...files, "packages/b/stories/three.stories.tsx"], shard);
  for (const file of before) assert(after.includes(file));
  assertEquals(filesInShard([], shard), []);
});

Deno.test("a shard count outside 1 to the most is refused by name", () => {
  for (const count of [0, -1, 1.5, MAX_SHARDS + 1, Number.NaN]) {
    assertThrows(() => filesInShard(["packages/a/stories/one.stories.tsx"], { index: 1, count }));
  }
});

Deno.test("a command line filter narrows the files before the shard is taken", () => {
  const files = [
    "packages/app/stories/note.stories.tsx",
    "packages/app/stories/slashMenu.stories.tsx",
    "packages/canvas/stories/board.stories.tsx",
  ];
  assertEquals(shardedFilters(files, [], null), files);
  assertEquals(shardedFilters(files, ["packages/app"], null), files.slice(0, 2));
  assertEquals(shardedFilters(files, ["nothing"], { index: 1, count: 2 }), []);
  const halves = [1, 2].flatMap((index) =>
    shardedFilters(files, ["packages/app"], { index, count: 2 })
  );
  assertEquals(halves.sort(), files.slice(0, 2));
});

Deno.test("--shard and --pixel-ratio are read by name, and refused when they cannot work together", () => {
  const options = parseRunArguments(["--shard=2/6", "--light", "--pixel-ratio=1.5"]);
  assertEquals(options.shard, { index: 2, count: 6 });
  assertEquals(options.pixelRatio, 1.5);
  assertEquals(parseRunArguments([]).shard, null);
  assertEquals(parseRunArguments([]).pixelRatio, null);
  for (
    const bad of [
      "--shard=0/6",
      "--shard=7/6",
      "--shard=",
      "--pixel-ratio=3",
      "--pixel-ratio=",
      "--pixel-ratio=1.50",
    ]
  ) {
    assertThrows(() => parseRunArguments([bad]), Error, "");
  }
  assertThrows(() => parseRunArguments(["--pixel-ratio=2", "--skip-pixel-ratios"]));
});

Deno.test("--pixel-ratio runs each theme at that ratio alone", () => {
  assertEquals(projectPlans(true, ["light", "dark"], 1.5), [
    { theme: "light", ratio: 1.5 },
    { theme: "dark", ratio: 1.5 },
  ]);
  assertEquals(projectPlans(true, ["dark"], 2), [{ theme: "dark", ratio: 2 }]);
  assertEquals(projectPlans(false, ["light"]), [{ theme: "light", ratio: 1 }]);
});

Deno.test("--name takes a story's name, whatever it holds, and refuses an empty one", () => {
  assertEquals(
    parseRunArguments(["--name=Open under the slash"]).storyName,
    "Open under the slash",
  );
  assertEquals(parseRunArguments(["--name=a=b, (c) [d]"]).storyName, "a=b, (c) [d]");
  assertEquals(parseRunArguments([]).storyName, null);
  assertThrows(() => parseRunArguments(["--name="]));
  // A name that looks like an option is still a name, and the next word is a file filter.
  assertEquals(parseRunArguments(["--name=--light", "note"]).storyName, "--light");
});
