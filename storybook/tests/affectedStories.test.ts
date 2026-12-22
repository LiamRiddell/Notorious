/**
 * @module
 * The affected-stories mode (ADR-0632): which imports the graph reads, how a changed file maps to
 * story files, and when the answer is every story. Everything runs on an in-memory tree. Hostile:
 * paths that leave the repository, renamed and deleted stories, a changed shared helper, an empty
 * change, prototype names as specifiers, a command line that names an option as a revision.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { InvalidOperationError } from "@notorious/validation/errors";
import { expectPrototypeUntouched } from "#test-kit";
import {
  assetSpecifiers,
  closureOf,
  crawlImports,
  entriesReaching,
  hasOpaqueImport,
  importSpecifiers,
  joinWithin,
  withoutCommentLines,
  withoutQuery,
  workerSpecifiers,
} from "../scripts/affectedGraph.ts";
import {
  affectedBy,
  type AffectedContext,
  type Change,
  globalFilesOf,
  graphDoubt,
  idsOfStoryFiles,
  isStoryFile,
  isTailwindScanned,
  pathRefusal,
  readByBuild,
} from "../scripts/affectedStories.ts";
import { classTokens, parseNameStatus, repositoryResolver } from "../scripts/affectedRun.ts";
import { parseAffected } from "../scripts/affectedRequest.ts";
import { runOptions } from "../scripts/screenshotFiles.ts";
import { parseRunArguments } from "../scripts/interactionTests.ts";

const MEMBERS = new Map([
  ["@notorious/app", "packages/app/mod.ts"],
  ["@notorious/ui/kit", "packages/ui/src/kit.ts"],
]);
const IMPORTS = {
  "#test-kit": "./tools/adversarial.ts",
  "react": "npm:react@19",
};

/**
 * A context over an in-memory tree: the files' text by path, the story files, and the global entries.
 */
async function contextOf(
  files: Readonly<Record<string, string>>,
  storyFiles: readonly string[],
  globalEntries: readonly string[] = ["storybook/configuration/preview.tsx"],
  extra: Partial<AffectedContext> = {},
): Promise<AffectedContext> {
  const graph = await crawlImports(
    [...storyFiles, ...globalEntries],
    repositoryResolver(IMPORTS, MEMBERS),
    (path) => Promise.resolve(Object.hasOwn(files, path) ? files[path] : undefined),
  );
  return {
    graph,
    storyFiles,
    globalFiles: globalFilesOf(graph, globalEntries),
    knownDifferenceNames: [],
    styleSheetMayChange: () => false,
    onlyUnreadFieldsChanged: () => false,
    ...extra,
  };
}

const TREE: Record<string, string> = {
  "storybook/configuration/preview.tsx": `import { theme } from "./theme.ts";`,
  "storybook/configuration/theme.ts": `export const theme = 1;`,
  "packages/app/stories/a.stories.tsx":
    `import { a } from "../../../storybook/harness/a.ts";\nimport { Shared } from "@notorious/app";`,
  "packages/app/stories/b.stories.tsx":
    `import { b } from "../../../storybook/harness/b.ts";\nimport { shared } from "../../../storybook/harness/shared.ts";`,
  "packages/app/stories/c.stories.tsx":
    `import { shared } from "../../../storybook/harness/shared.ts";`,
  "storybook/harness/a.ts": `export const a = 1;`,
  "storybook/harness/b.ts": `export const b = 1;`,
  "storybook/harness/shared.ts": `export const shared = 1;`,
  "packages/app/mod.ts": `export { Shared } from "./src/shared.ts";`,
  "packages/app/src/shared.ts": `export const Shared = 1;`,
  "packages/app/tests/shared.test.ts": `import { Shared } from "../src/shared.ts";`,
};
const STORIES = [
  "packages/app/stories/a.stories.tsx",
  "packages/app/stories/b.stories.tsx",
  "packages/app/stories/c.stories.tsx",
];

function change(path: string, status: Change["status"] = "modified"): Change {
  return { path, status };
}

Deno.test("affected graph: imports are read by pattern, comments and type-only imports are left out", () => {
  const source = [
    `import { a } from "./a.ts";`,
    `import type { T } from "./types.ts";`,
    `import "./side.ts";`,
    `export * from "./all.ts";`,
    `export { x } from "@notorious/app";`,
    `const lazy = await import("./lazy.ts");`,
    `const old = require("./old.js");`,
    `// import { gone } from "./comment.ts";`,
    `/**`,
    ` * from "./doc.ts"`,
    ` */`,
    `import {`,
    `  one,`,
    `} from "./multi.ts";`,
    `import { type Kind, kind } from "./mixed.ts";`,
    `import type {`,
    `  Two,`,
    `} from "./two.ts";`,
  ].join("\n");
  assertEquals(importSpecifiers(source).sort(), [
    "./a.ts",
    "./all.ts",
    "./lazy.ts",
    "./mixed.ts",
    "./multi.ts",
    "./old.js",
    "./side.ts",
    "@notorious/app",
  ]);
  // A type-only and a value import of the same file keep the value one.
  assertEquals(
    importSpecifiers(
      `import type { T } from "./x.ts";\nimport { v } from "./x.ts";`,
    ),
    ["./x.ts"],
  );
  assertEquals(withoutCommentLines("a\n// b\n/* d\ne */\nf"), "a\n\n\nf");
});

Deno.test("affected graph: asset URLs, queries and folders", () => {
  assertEquals(
    assetSpecifiers(
      `new URL("./font.woff2", import.meta.url); new URL("../../", import.meta.url)`,
    ),
    ["./font.woff2"],
  );
  assertEquals(withoutQuery("./a.svg?raw"), "./a.svg");
  assertEquals(withoutQuery("#test-kit"), "#test-kit");
  assertEquals(withoutQuery("./a.css#x"), "./a.css");
});

Deno.test("affected graph: an import it cannot follow is opaque, a method called import is not", () => {
  assert(hasOpaqueImport(`const m = import.meta.glob("./*.ts");`));
  assert(hasOpaqueImport(`await import(name);`));
  assert(hasOpaqueImport("await import(`./x/${name}.ts`);"));
  assert(hasOpaqueImport(`await import("./a" + b);`));
  assert(!hasOpaqueImport(`await import("./a.ts");`));
  assert(
    !hasOpaqueImport(
      `class Doc { import(bytes: Uint8Array): void {} }\ndoc.import(bytes);`,
    ),
  );
  assert(!hasOpaqueImport(`// await import(name) in a comment\nconst a = 1;`));
});

Deno.test("affected graph: paths are joined inside the repository and nowhere else", () => {
  assertEquals(
    joinWithin("packages/app/stories", "../src/a.ts"),
    "packages/app/src/a.ts",
  );
  assertEquals(joinWithin("", "./tools/a.ts"), "tools/a.ts");
  // A folder that is the whole repository is no file.
  assertEquals(joinWithin("", "./"), undefined);
  for (
    const bad of [
      "../../../../x.ts",
      "..\\..\\x.ts",
      "C:/x.ts",
      "a\0b.ts",
    ]
  ) {
    assertEquals(joinWithin("packages", bad), undefined, bad);
  }
});

Deno.test("affected graph: the resolver answers files, libraries and refuses what is not either", async () => {
  const resolve = repositoryResolver(IMPORTS, MEMBERS);
  assertEquals(resolve("./x.ts", "packages/app/src/a.ts"), {
    kind: "file",
    path: "packages/app/src/x.ts",
  });
  assertEquals(resolve("@notorious/app", "x/y.ts"), {
    kind: "file",
    path: "packages/app/mod.ts",
  });
  assertEquals(resolve("@notorious/ui/kit", "x/y.ts"), {
    kind: "file",
    path: "packages/ui/src/kit.ts",
  });
  assertEquals(resolve("@notorious/nothing", "x/y.ts"), { kind: "unresolved" });
  assertEquals(resolve("#test-kit", "x/y.ts"), {
    kind: "file",
    path: "tools/adversarial.ts",
  });
  assertEquals(resolve("#unknown", "x/y.ts"), { kind: "unresolved" });
  assertEquals(resolve("react", "x/y.ts"), { kind: "external" });
  assertEquals(resolve("npm:left-pad", "x/y.ts"), { kind: "external" });
  assertEquals(resolve("/etc/passwd", "x/y.ts"), { kind: "unresolved" });
  assertEquals(resolve("../../../../outside.ts", "a/b.ts"), {
    kind: "unresolved",
  });
  // Names that are properties of every object are libraries, never members or map entries.
  await expectPrototypeUntouched(() => {
    for (
      const name of ["__proto__", "constructor", "toString", "hasOwnProperty"]
    ) {
      assertEquals(resolve(name, "x/y.ts"), { kind: "external" }, name);
    }
  });
});

Deno.test("affected graph: a crawl follows cycles once, leaves assets as leaves and records what it cannot", async () => {
  // a.ts and b.ts import each other; a.ts also names an asset, a missing file and two bad specifiers.
  const graph = await crawlImports(
    ["a.ts"],
    repositoryResolver({}, new Map()),
    (path) =>
      Promise.resolve(
        {
          "a.ts":
            `import "./b.ts"; import "./logo.svg?raw"; import "./gone.ts"; import "./../../../out.ts"; import "@notorious/none";`,
          "b.ts": `import "./a.ts"; await import(computed);`,
        }[path],
      ),
  );
  assertEquals([...closureOf(graph, ["a.ts"])].sort(), [
    "a.ts",
    "b.ts",
    "gone.ts",
    "logo.svg",
  ]);
  assertEquals(graph.dependencies.get("logo.svg"), []);
  assertEquals([...graph.opaque], ["b.ts"]);
  assertEquals(graph.missing, ["gone.ts"]);
  assertEquals(graph.unresolved.length, 2);
  const reaching = entriesReaching(graph, ["a.ts"]);
  assertEquals([...(reaching.get("b.ts") ?? [])], ["a.ts"]);
});

Deno.test("affected: an empty change affects no story", async () => {
  const answer = affectedBy([], await contextOf(TREE, STORIES));
  assertEquals(answer.mode, "stories");
  if (answer.mode === "stories") {
    assertEquals(answer.storyFiles, []);
    assertEquals(answer.pictureStoryIds, []);
  }
});

Deno.test("affected: a changed story file or harness file affects the stories that load it", async () => {
  const context = await contextOf(TREE, STORIES);
  const only = (path: string, status: Change["status"] = "modified") => {
    const answer = affectedBy([change(path, status)], context);
    return answer.mode === "stories" ? answer.storyFiles : answer.reason;
  };
  assertEquals(only("packages/app/stories/a.stories.tsx"), [
    "packages/app/stories/a.stories.tsx",
  ]);
  assertEquals(only("packages/app/stories/new.stories.tsx", "added"), []);
  assertEquals(only("storybook/harness/a.ts"), [
    "packages/app/stories/a.stories.tsx",
  ]);
  assertEquals(only("storybook/harness/b.ts"), [
    "packages/app/stories/b.stories.tsx",
  ]);
  // A shared helper reaches every story that loads it, directly or through another file.
  assertEquals(only("storybook/harness/shared.ts"), [
    "packages/app/stories/b.stories.tsx",
    "packages/app/stories/c.stories.tsx",
  ]);
  assertEquals(only("packages/app/src/shared.ts"), [
    "packages/app/stories/a.stories.tsx",
  ]);
});

Deno.test("affected: a file the preview, the page styles or the compare tool loads affects every story", async () => {
  const context = await contextOf(TREE, STORIES);
  for (
    const path of [
      "storybook/configuration/preview.tsx",
      "storybook/configuration/theme.ts",
    ]
  ) {
    const answer = affectedBy([change(path)], context);
    assertEquals(answer.mode, "full", path);
  }
});

Deno.test("affected: removed and renamed stories, and a removed helper", async () => {
  const context = await contextOf(TREE, STORIES);
  // A story file gone or moved is a full run's to judge: its pictures leave with it.
  assertEquals(
    affectedBy(
      [change("packages/app/stories/a.stories.tsx", "deleted")],
      context,
    ).mode,
    "full",
  );
  const renamed = affectedBy(
    [
      change("packages/app/stories/c.stories.tsx", "added"),
      change("packages/app/stories/d.stories.tsx", "deleted"),
    ],
    context,
  );
  assertEquals(renamed.mode, "full");
  // A removed helper: whoever loaded it changed in the same branch, or the build fails by name.
  const helper = affectedBy(
    [change("storybook/harness/old.ts", "deleted")],
    context,
  );
  assertEquals(helper.mode, "stories");
});

Deno.test("affected: files nothing reads are left alone, files the build reads and no import names are not", async () => {
  const context = await contextOf(TREE, STORIES);
  const mode = (path: string, status: Change["status"] = "modified") =>
    affectedBy([change(path, status)], context).mode;
  assertEquals(mode("docs/plan-changes.md"), "stories");
  assertEquals(mode(".changeset/a.md", "added"), "stories");
  assertEquals(mode("packages/app/tests/shared.test.ts"), "stories");
  assertEquals(mode("tools/devLoop/x.ts"), "stories");
  assertEquals(mode("storybook/retakes.json"), "stories");
  assertEquals(mode("storybook/screenshots/a--b.light.png"), "stories");
  // The build reads these, and no import of a story names them.
  assertEquals(mode("deno.lock"), "full");
  assertEquals(mode("deno.json"), "full");
  // A change to a part of a file the build does not read, as the context reports it, is no change.
  const tasksOnly = await contextOf(TREE, STORIES, undefined, {
    onlyUnreadFieldsChanged: (path) => path === "deno.json",
  });
  assertEquals(affectedBy([change("deno.json")], tasksOnly).mode, "stories");
  assertEquals(affectedBy([change("deno.lock")], tasksOnly).mode, "full");
  assertEquals(mode("packages/model/tests/fixtures/boards/v001.json"), "stories");
  assertEquals(mode("storybook/heldStories.json"), "full");
  assertEquals(mode("packages/ui/kit/tokens.css"), "full");
  assertEquals(mode("apps/desktop/ui/appPage.ts"), "full");
  assertEquals(mode("tools/kitStyles.ts"), "full");
  assertEquals(mode("packages/app/deno.json"), "full");
});

Deno.test("affected: a changed baseline affects its own story, a stray file in the folder is a full run", async () => {
  const context = await contextOf(TREE, STORIES);
  const answer = affectedBy(
    [
      change("storybook/baselines/app-home--list.light.png"),
      change("storybook/baselines/app-home--list.dark.png"),
      change("storybook/baselines/app-home--list.light.forced.png", "added"),
    ],
    context,
  );
  assertEquals(answer.mode, "stories");
  if (answer.mode === "stories") {
    assertEquals(answer.pictureStoryIds, ["app-home--list"]);
  }
  for (
    const bad of [
      "storybook/baselines/notes.txt",
      "storybook/baselines/Upper--Case.light.png",
      "storybook/baselines/sub/a--b.light.png",
      "storybook/baselines/a--b.sepia.png",
    ]
  ) {
    assertEquals(affectedBy([change(bad)], context).mode, "full", bad);
  }
});

Deno.test("affected: the known differences name the pictures whose entry changed", async () => {
  // Three kinds of change to the list: names that read as pictures, an unreadable change, a bad name.
  const named = await contextOf(TREE, STORIES, undefined, {
    knownDifferenceNames: [
      "board-info--several.light.png",
      "blocks-failure--one.dark.png",
    ],
  });
  const answer = affectedBy([change("storybook/knownDifferences.json")], named);
  assertEquals(answer.mode, "stories");
  if (answer.mode === "stories") {
    assertEquals(answer.pictureStoryIds, [
      "blocks-failure--one",
      "board-info--several",
    ]);
  }
  const unreadable = await contextOf(TREE, STORIES, undefined, {
    knownDifferenceNames: undefined,
  });
  assertEquals(
    affectedBy([change("storybook/knownDifferences.json")], unreadable).mode,
    "full",
  );
  const odd = await contextOf(TREE, STORIES, undefined, {
    knownDifferenceNames: ["../x.png"],
  });
  assertEquals(
    affectedBy([change("storybook/knownDifferences.json")], odd).mode,
    "full",
  );
});

Deno.test("affected: a path outside the repository, or one that is not a clean path, is a full run", async () => {
  const context = await contextOf(TREE, STORIES);
  for (
    const bad of [
      "../outside.ts",
      "/etc/passwd",
      "C:/Windows/x.ts",
      "packages\\app\\src\\a.ts",
      "packages/app/../../x.ts",
      "packages//app/x.ts",
      "",
      "a\0b",
      "a\nb.ts",
      "x".repeat(2000),
    ]
  ) {
    const answer = affectedBy([change(bad)], context);
    assertEquals(answer.mode, "full", JSON.stringify(bad.slice(0, 20)));
    assert(pathRefusal(bad) !== undefined);
  }
  assertEquals(pathRefusal("packages/app/src/a.ts"), undefined);
});

Deno.test("affected: a class name that no other file holds sends a scanned file to a full run", async () => {
  const path = "packages/app/src/panel.tsx";
  const files = { ...TREE, [path]: `export const x = "flex gap-2";` };
  const calm = await contextOf(files, STORIES, undefined, {
    styleSheetMayChange: () => false,
  });
  assertEquals(affectedBy([change(path)], calm).mode, "stories");
  const risky = await contextOf(files, STORIES, undefined, {
    styleSheetMayChange: () => true,
  });
  assertEquals(affectedBy([change(path)], risky).mode, "full");
  // A file outside the folders Tailwind scans never asks.
  assertEquals(
    affectedBy([change("packages/app/tests/shared.test.ts")], risky).mode,
    "stories",
  );
  assert(isTailwindScanned("packages/plugin-tables/src/a.tsx"));
  assert(!isTailwindScanned("packages/plugin-tables/stories/a.stories.tsx"));
});

Deno.test("affected: class tokens keep class-like words and drop plain identifiers", () => {
  const tokens = classTokens(
    `const a = "flex gap-2 hover:bg-[var(--x)] w-1/2"; const total = 1;`,
  );
  assert(
    tokens.has("gap-2") && tokens.has("hover:bg-[var(--x)]") &&
      tokens.has("w-1/2"),
  );
  assert(!tokens.has("flex") && !tokens.has("total"));
  assertEquals(classTokens("").size, 0);
  assertEquals(classTokens("-".repeat(500)).size, 0);
});

Deno.test("affected: a graph with an import it cannot follow among the stories is doubted", async () => {
  const doubtful = await contextOf(
    {
      ...TREE,
      "storybook/harness/a.ts": `export const a = await import(name);`,
    },
    STORIES,
  );
  assert(graphDoubt(doubtful)?.includes("storybook/harness/a.ts"));
  const unresolved = await contextOf(
    {
      ...TREE,
      "storybook/harness/b.ts": `import "./missingFolder/typo.ts";\nimport "@notorious/typo";`,
    },
    STORIES,
  );
  assert(graphDoubt(unresolved)?.includes("storybook/harness/b.ts"));
  assertEquals(graphDoubt(await contextOf(TREE, STORIES)), undefined);
  // The same in a file only the tools load is not a doubt about the stories.
  const toolOnly = await contextOf(
    { ...TREE, "tools/other.ts": `await import(name);` },
    STORIES,
    ["storybook/configuration/preview.tsx", "tools/other.ts"],
  );
  assertEquals(graphDoubt(toolOnly), undefined);
});

Deno.test("affected: story ids come from the build's index by the file each entry names", () => {
  // The index holds two stories of a.stories, one of b.stories, a docs entry and two odd entries.
  const index = {
    entries: {
      "a--one": {
        id: "a--one",
        type: "story",
        importPath: "./packages/app/stories/a.stories.tsx",
      },
      "a--two": {
        id: "a--two",
        type: "story",
        importPath: "./packages/app/stories/a.stories.tsx",
      },
      "b--one": {
        id: "b--one",
        type: "story",
        importPath: "../packages/app/stories/b.stories.tsx",
      },
      "a--docs": {
        id: "a--docs",
        type: "docs",
        importPath: "./packages/app/stories/a.stories.tsx",
      },
      "x": { id: "x", type: "story" },
      "__proto__": { id: "p", type: "story", importPath: 7 },
      "c--one": {
        id: "c--one",
        type: "story",
        importPath: "../../packages/app/stories/c.stories.tsx",
      },
    },
  };
  assertEquals(
    idsOfStoryFiles(index, new Set(["packages/app/stories/a.stories.tsx"])),
    ["a--one", "a--two"],
  );
  // Storybook writes the path relative to its configuration folder: `../` once, or more.
  assertEquals(
    idsOfStoryFiles(
      index,
      new Set(["packages/app/stories/b.stories.tsx", "packages/app/stories/c.stories.tsx"]),
    ),
    ["b--one", "c--one"],
  );
  assertEquals(idsOfStoryFiles(index, new Set()), []);
  for (
    const bad of [null, undefined, 3, "x", [], { entries: null }, {
      entries: 4,
    }]
  ) {
    assertEquals(idsOfStoryFiles(bad, new Set(["a"])), []);
  }
});

Deno.test("affected: a story file and a build input are told by path", () => {
  assert(isStoryFile("packages/app/stories/a.stories.tsx"));
  assert(isStoryFile("tools/devFeedback/stories/a.stories.tsx"));
  assert(!isStoryFile("packages/app/stories/helper.tsx"));
  assert(!isStoryFile("packages/app/src/stories/a.stories.tsx"));
  assert(readByBuild("packages/app/src/a.ts"));
  assert(readByBuild("deno.lock"));
  assert(readByBuild("tools/kitStyles.ts"));
  assert(!readByBuild("storybook/baselines/a.png"));
  assert(!readByBuild("storybook/node_modules/x/y.js"));
  assert(!readByBuild("docs/a.md"));
});

Deno.test("affected: git's name-status output is read, a rename is a new path and an old one, an odd kind is refused", () => {
  assertEquals(parseNameStatus(""), []);
  assertEquals(
    parseNameStatus("M\0a.ts\0A\0b.ts\0D\0c.ts\0T\0d.ts\0"),
    [
      change("a.ts"),
      change("b.ts", "added"),
      change("c.ts", "deleted"),
      change("d.ts"),
    ],
  );
  assertEquals(parseNameStatus("R087\0old.ts\0new.ts\0"), [
    change("new.ts", "added"),
    change("old.ts", "deleted"),
  ]);
  assertEquals(parseNameStatus("C100\0from.ts\0copy.ts\0"), [
    change("copy.ts", "added"),
  ]);
  for (const bad of ["U\0a.ts\0", "X\0a.ts\0", "?\0a.ts\0"]) {
    assertThrows(() => parseNameStatus(bad), InvalidOperationError);
  }
});

Deno.test("affected: the option is read whole and a revision cannot be an option", () => {
  assertEquals(parseAffected("--affected"), { base: undefined });
  assertEquals(parseAffected("--affected=origin/develop"), {
    base: "origin/develop",
  });
  assertEquals(parseAffected("--affected=HEAD~3"), { base: "HEAD~3" });
  for (
    const bad of [
      "--affected=",
      "--affected=--output=x",
      "--affected=-x",
      "--affected=a b",
      "--affected=a;rm",
      "--affected=a..b",
      "--affected=$(x)",
      `--affected=${"a".repeat(101)}`,
      "--affectedx",
      "--affected=a\nb",
    ]
  ) {
    assertEquals(typeof parseAffected(bad), "string", bad.slice(0, 30));
  }
});

Deno.test("affected: the two commands take --affected, and the picture compare refuses it with --update", () => {
  const options = runOptions(["--affected", "--chunk=1/3", "--check-build"]);
  assert(typeof options !== "string");
  assertEquals(options.affected, { base: undefined });
  assertEquals(typeof runOptions(["--affected", "--update"]), "string");
  assertEquals(typeof runOptions(["--affected=--bad"]), "string");
  const plain = runOptions([]);
  assert(typeof plain !== "string");
  assertEquals(plain.affected, null);
  assertEquals(parseRunArguments(["--affected=HEAD~2", "x.stories"]).affected, {
    base: "HEAD~2",
  });
  assertEquals(parseRunArguments([]).affected, null);
});

Deno.test("graph reader: an import after a block comment on the same line, or on a line that starts with a star, is read", () => {
  assertEquals(importSpecifiers('/* note */ import a from "./a.ts";'), ["./a.ts"]);
  assertEquals(importSpecifiers('/* one */ /* two */ import a from "./a.ts";'), ["./a.ts"]);
  assertEquals(importSpecifiers('/* open\n still a comment */ import a from "./a.ts";'), [
    "./a.ts",
  ]);
  // `* as ns from` continues an import that began on the line before.
  assertEquals(importSpecifiers('import\n  * as ns from "./ns.ts";'), ["./ns.ts"]);
  // Comments, in words or in code, still hold no import.
  assertEquals(importSpecifiers('// import a from "./no.ts"'), []);
  assertEquals(importSpecifiers('/**\n * import a from "./no.ts"\n */\nimport b from "./b.ts";'), [
    "./b.ts",
  ]);
  // A block comment that never closes is not trusted: the source is read whole.
  assertEquals(importSpecifiers('const glob = "src/*";\nimport a from "./a.ts";'), ["./a.ts"]);
  assertEquals(
    withoutCommentLines('const glob = "/*";\nimport a from "./a.ts";'),
    'const glob = "/*";\nimport a from "./a.ts";',
  );
});

Deno.test("graph reader: a type declaration with no semicolon does not erase the import after it", () => {
  assertEquals(importSpecifiers('export type Size = number\nimport a from "./a.ts"'), ["./a.ts"]);
  assertEquals(
    importSpecifiers('import type { T } from "./t.ts"\nexport type X = T\nimport b from "./b.ts"'),
    ["./b.ts"],
  );
  assertEquals(importSpecifiers('export type X = string\nexport { y } from "./y.ts"'), ["./y.ts"]);
  // The forms that are erased still are.
  assertEquals(importSpecifiers('import type T from "./t.ts"'), []);
  assertEquals(importSpecifiers('import type * as T from "./t.ts"'), []);
  assertEquals(importSpecifiers('import type D, { T } from "./t.ts"'), []);
  assertEquals(importSpecifiers('export type { T } from "./t.ts"'), []);
  assertEquals(importSpecifiers('export type * from "./t.ts"'), []);
  assertEquals(importSpecifiers('export type * as T from "./t.ts"'), []);
});

Deno.test("graph reader: a worker named by a string is a file the page loads", () => {
  assertEquals(workerSpecifiers('new Worker("./w.ts", { type: "module" })'), ["./w.ts"]);
  assertEquals(workerSpecifiers("new SharedWorker('./s.ts')"), ["./s.ts"]);
  assertEquals(importSpecifiers('const w = new Worker("./w.ts");'), ["./w.ts"]);
  // A worker named by a URL is read as an asset already, one named by a variable is not followed.
  assertEquals(importSpecifiers('new Worker(new URL("./u.ts", import.meta.url))'), ["./u.ts"]);
  assertEquals(workerSpecifiers("new Worker(path)"), []);
  assertEquals(workerSpecifiers('new Worker("")'), []);
  assertEquals(workerSpecifiers('const notWorker = "new Worker"'), []);
});
