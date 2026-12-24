import { assert, assertEquals } from "@std/assert";
import { fromFileUrl, join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  allowsPackage,
  type BoundaryRules,
  checkFolderRule,
  checkSource,
  checkSpecifier,
  checkWorkspace,
  contentBlindRuleFor,
  coveredBy,
  type FolderRule,
  folderRuleFor,
  formatViolations,
  internalPackage,
  isPluginPackage,
  libraryName,
  libraryOwners,
  type Owner,
  readImportMap,
  resolveBare,
  RULES,
  storageOnlyRuleFor,
} from "../boundaries.ts";

const MAP = {
  "@std/assert": "jsr:@std/assert@^1",
  "loro": "npm:loro-crdt@1",
  "#test-kit": "./tools/adversarial.ts",
};
const ROOT = "/repo";
const canvas: Owner = { kind: "package", name: "canvas", folder: "/repo/packages/canvas" };
const model: Owner = { kind: "package", name: "model", folder: "/repo/packages/model" };
const app: Owner = { kind: "app", name: "desktop", folder: "/repo/apps/desktop" };
const FILE = "/repo/packages/canvas/src/draw.ts";

Deno.test("libraryName reads npm and jsr specifiers, scoped or not", () => {
  assertEquals(libraryName("npm:loro-crdt@1.2/sub"), "loro-crdt");
  assertEquals(libraryName("npm:@pixi/react@8"), "@pixi/react");
  assertEquals(libraryName("jsr:@std/path@1/posix"), "@std/path");
  assertEquals(libraryName("jsr:/@std/path"), "@std/path");
  assertEquals(libraryName("./x.ts"), undefined);
});

Deno.test("resolveBare prefers an exact entry, then the longest folder prefix", () => {
  const map = { "a/": "npm:a@1/", "a/b/": "npm:b@1/", "a": "npm:exact@1" };
  assertEquals(resolveBare(map, "a"), "npm:exact@1");
  assertEquals(resolveBare(map, "a/b/c"), "npm:b@1/c");
  assertEquals(resolveBare(map, "a/c"), "npm:a@1/c");
  assertEquals(resolveBare(map, "zzz"), undefined);
});

Deno.test("resolveBare and libraryOwners never read inherited properties", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(resolveBare(MAP, word), undefined, word);
    assertEquals(libraryOwners(RULES, word), undefined, word);
  }
});

Deno.test("a package may import the packages its table row allows, and no others", () => {
  assertEquals(checkSpecifier(RULES, MAP, canvas, FILE, "@notorious/model/blocks"), undefined);
  assertEquals(
    checkSpecifier(RULES, MAP, canvas, FILE, "@notorious/vault"),
    "@notorious/canvas may not import @notorious/vault (allowed: common, validation, model/blocks, model/plugin, ui/motion, ui/skeleton)",
  );
  assertEquals(checkSpecifier(RULES, MAP, canvas, FILE, "@notorious/canvas"), undefined);
  assert(
    checkSpecifier(RULES, MAP, canvas, FILE, "@notorious/__proto__")?.includes("not a package"),
  );
  assert(
    checkSpecifier(RULES, MAP, canvas, FILE, "@notorious/constructor")?.includes("not a package"),
  );
});

Deno.test("a library is imported only by its adapter package", () => {
  assertEquals(checkSpecifier(RULES, MAP, model, FILE, "loro"), undefined);
  assertEquals(
    checkSpecifier(RULES, MAP, canvas, FILE, "npm:loro-crdt@1"),
    "only @notorious/model may import loro-crdt (its adapter)",
  );
  assert(checkSpecifier(RULES, MAP, canvas, FILE, "npm:left-pad@1")?.includes("not listed"));
  assertEquals(checkSpecifier(RULES, MAP, canvas, FILE, "@std/assert"), undefined);
  assertEquals(checkSpecifier(RULES, MAP, app, FILE, "npm:loro-crdt@1"), undefined);
});

Deno.test("Valibot is imported only by @notorious/validation, which every package may use", () => {
  const validation: Owner = {
    kind: "package",
    name: "validation",
    folder: "/repo/packages/validation",
  };
  const valibot = { ...MAP, "valibot": "npm:valibot@1" };
  assertEquals(checkSpecifier(RULES, valibot, validation, FILE, "valibot"), undefined);
  assertEquals(
    checkSpecifier(RULES, valibot, canvas, FILE, "valibot"),
    "only @notorious/validation may import valibot (its adapter)",
  );
  for (const name of Object.keys(RULES.packages).filter((each) => each !== "common")) {
    const owner: Owner = { kind: "package", name, folder: `/repo/packages/${name}` };
    const verdict = checkSpecifier(RULES, MAP, owner, FILE, "@notorious/validation");
    assertEquals(verdict, undefined, name);
  }
  assertEquals(RULES.packages["validation"], ["common"]);
});

Deno.test("@notorious/common sits under every package and imports nothing of ours", async () => {
  for (const name of Object.keys(RULES.packages).filter((each) => each !== "common")) {
    const owner: Owner = { kind: "package", name, folder: `/repo/packages/${name}` };
    assertEquals(checkSpecifier(RULES, MAP, owner, FILE, "@notorious/common"), undefined, name);
  }
  assertEquals(RULES.packages["common"], []);
  const common: Owner = { kind: "package", name: "common", folder: "/repo/packages/common" };
  const file = "/repo/packages/common/src/math.ts";
  assert(checkSpecifier(RULES, MAP, common, file, "@notorious/validation")?.includes("none"));
  // Even the standard library, which every other package may use, is refused in its source.
  const source = 'import { assert } from "@std/assert";\nexport const where = Deno.cwd();\n';
  const found = await checkSource(RULES, MAP, common, ROOT, file, source);
  assertEquals(found.map((each) => each.line).sort(), [1, 2]);
  const test = "/repo/packages/common/tests/a.test.ts";
  assertEquals(await checkSource(RULES, MAP, common, ROOT, test, source), []);
});

Deno.test("relative imports must stay inside the package", () => {
  assertEquals(checkSpecifier(RULES, MAP, canvas, FILE, "./util.ts"), undefined);
  assertEquals(checkSpecifier(RULES, MAP, canvas, FILE, "../module.ts"), undefined);
  for (
    const escape of [
      "../../model/module.ts",
      "../../../tools/x.ts",
      "/etc/passwd",
      "../../canvas-evil/x.ts",
    ]
  ) {
    assert(checkSpecifier(RULES, MAP, canvas, FILE, escape)?.includes("reaches outside"), escape);
  }
});

Deno.test("URLs, Node built-ins and unmapped bare names are refused", () => {
  assert(checkSpecifier(RULES, MAP, canvas, FILE, "https://evil.example/x.ts")?.includes("URL"));
  assert(checkSpecifier(RULES, MAP, canvas, FILE, "HTTPS://evil.example/x.ts")?.includes("URL"));
  assert(checkSpecifier(RULES, MAP, canvas, FILE, "data:text/javascript,1")?.includes("URL"));
  assert(checkSpecifier(RULES, MAP, canvas, FILE, "node:fs")?.includes("Node"));
  assert(checkSpecifier(RULES, MAP, canvas, FILE, "lodash")?.includes("import map"));
});

Deno.test("the test kit is allowed from a tests/ folder only", () => {
  assertEquals(
    checkSpecifier(RULES, MAP, canvas, "/repo/packages/canvas/tests/a.test.ts", "#test-kit"),
    undefined,
  );
  assert(checkSpecifier(RULES, MAP, canvas, FILE, "#test-kit")?.includes("test tooling"));
});

Deno.test("the tools' file readers are test tooling too: tests may check against them", async () => {
  const root = JSON.parse(await Deno.readTextFile(new URL("../../deno.json", import.meta.url)));
  const imports: unknown = Reflect.get(root, "imports");
  assert(typeof imports === "object" && imports !== null);
  const map = Object.fromEntries(Object.entries(imports).filter(([name]) => name.startsWith("#")));
  // Each is a file under tools/: the specifications, the test kit, and the board a later version
  // saved (#1570), which tests outside the model read as a vault would hand it over, the plugins
  // composed into a core package's tests, the whole board's port a plugin's handler sees, every
  // plugin's words handed in for a test (ADR-0401), and every plugin package the app composes, for the
  // guard of the public build (#1546), every plugin's model entry joined (#1717), a content
  // document and its fixtures (#1662), the vault's device ledger (#2000) and the arranging plugin's
  // registry, which Code Mode's layout commands are tested against (#1773), and the cores a test
  // starts with the arranging, frames and images plugins' commands to check what a held feature
  // keeps out (#1787), the list of other products no shipped word names (ADR-0656), and the reader
  // of a plan page's tables (ADR-0716).
  assertEquals(Object.keys(map).sort(), [
    "#arranging-core",
    "#arranging-registry",
    "#connectors-core",
    "#connectors-page",
    "#connectors-registry",
    "#content-document",
    "#content-fixtures",
    "#every-plugin-model",
    "#every-plugin-page",
    "#frames-core",
    "#icon-specification",
    "#images-core",
    "#later-version-board",
    "#markdown-tables",
    "#other-products",
    "#plugin-port",
    "#plugin-words",
    "#sticky-core",
    "#sticky-drawing",
    "#sticky-kind",
    "#sticky-page",
    "#tables-core",
    "#test-kit",
    "#token-specification",
    "#vault-devices",
  ]);
  const ui: Owner = { kind: "package", name: "ui", folder: "/repo/packages/ui" };
  for (const specifier of Object.keys(map)) {
    const test = checkSpecifier(RULES, map, ui, "/repo/packages/ui/tests/a.test.ts", specifier);
    assertEquals(test, undefined, specifier);
    const source = checkSpecifier(RULES, map, ui, "/repo/packages/ui/src/a.ts", specifier);
    assert(source?.includes("test tooling"), specifier);
  }
  // A name like one of them, but not in the map, is refused as unknown.
  const near = checkSpecifier(RULES, map, ui, "/repo/packages/ui/tests/a.test.ts", "#test-kits");
  assert(near?.includes("import map"));
});

Deno.test("imports in comments, strings and regular expressions are not imports", async () => {
  const source = [
    '// import x from "@notorious/vault";',
    '/* export * from "@notorious/vault"; */',
    "const s = \"import y from '@notorious/vault'\";",
    "const t = `${'import(\"@notorious/vault\")'}`;",
    'const r = /import "@notorious\\/vault"/;',
    'import { a } from "@notorious/model/blocks";',
  ].join("\n");
  assertEquals(await checkSource(RULES, MAP, canvas, ROOT, FILE, source), []);
});

Deno.test("type-only, re-export and dynamic imports are all checked, with line numbers", async () => {
  const source = [
    'import type { V } from "@notorious/vault";',
    "",
    'export * from "@notorious/commands";',
    'const m = await import("@notorious/search");',
  ].join("\n");
  const violations = await checkSource(RULES, MAP, canvas, ROOT, FILE, source);
  assertEquals(violations.map((violation) => [violation.line, violation.specifier]), [
    [1, "@notorious/vault"],
    [3, "@notorious/commands"],
    [4, "@notorious/search"],
  ]);
  assert(formatViolations(violations).startsWith("packages/canvas/src/draw.ts:1:"));
});

Deno.test("checkWorkspace finds a deliberately wrong import and an unlisted package", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(root, "deno.json"), JSON.stringify({ imports: MAP }));
    await Deno.mkdir(join(root, "packages", "canvas"), { recursive: true });
    await Deno.mkdir(join(root, "packages", "rogue"), { recursive: true });
    await Deno.writeTextFile(
      join(root, "packages", "canvas", "module.ts"),
      'import "@notorious/vault";\n',
    );
    const violations = await checkWorkspace(root);
    const text = formatViolations(violations);
    assert(
      text.includes(
        'packages/canvas/module.ts:1: "@notorious/vault" @notorious/canvas may not import',
      ),
      text,
    );
    assert(text.includes("packages/rogue is not listed"), text);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

/**
 * Rules with two plugin packages for the tests: `plugin-slides` depends on `plugin-frames`, and
 * neither depends on `plugin-votes`.
 */
const PLUGIN_RULES: BoundaryRules = {
  ...RULES,
  plugins: {
    prefix: "plugin-",
    packages: ["common", "commands", "app/plugin"],
    libraries: ["react"],
    manifestOf: (name) =>
      new Map([
        ["@notorious/plugin-frames", { id: "frames", dependsOn: [] }],
        ["@notorious/plugin-slides", { id: "presentations", dependsOn: ["frames"] }],
        ["@notorious/plugin-votes", { id: "voting", dependsOn: [] }],
      ]).get(name),
  },
};
const slides: Owner = {
  kind: "package",
  name: "plugin-slides",
  folder: "/repo/packages/plugin-slides",
};
const SLIDES_FILE = "/repo/packages/plugin-slides/src/slides.ts";

Deno.test("a plugin package imports the core's interfaces, a declared dependency, and nothing else (ADR-0364)", () => {
  const check = (specifier: string) =>
    checkSpecifier(PLUGIN_RULES, MAP, slides, SLIDES_FILE, specifier);
  assertEquals(check("@notorious/commands"), undefined);
  assertEquals(check("@notorious/app/plugin"), undefined);
  assertEquals(check("@notorious/plugin-slides"), undefined, "its own package");
  assertEquals(check("@notorious/plugin-frames"), undefined, "a dependency its manifest names");
  assert(check("@notorious/plugin-votes")?.includes("dependsOn"), "a plugin it does not depend on");
  assert(check("@notorious/app")?.includes("a plugin package may import"), "the whole app");
  assert(check("@notorious/core")?.includes("a plugin package may import"), "the core");
  assert(check("@notorious/plugin-rogue")?.includes("is not a package"), "no manifest names it");
  assertEquals(check("npm:react@19"), undefined, "a library its views need");
  assert(check("npm:loro-crdt@1")?.includes("only @notorious/model"), "another adapter's library");
  for (const word of PROTOTYPE_WORDS) {
    assert(check(`@notorious/${word}`) !== undefined, word);
    assert(check(`@notorious/plugin-${word}`) !== undefined, word);
  }
});

Deno.test("no core package imports a plugin package, and the app may (ADR-0364)", () => {
  // A core package is refused by name.
  const fromCore = checkSpecifier(
    PLUGIN_RULES,
    MAP,
    model,
    "/repo/packages/model/a.ts",
    "@notorious/plugin-frames",
  );
  assert(fromCore?.includes("no core package imports a plugin package"), fromCore);
  // The app's composition may, and only a plugin package a manifest names is one.
  assertEquals(
    checkSpecifier(
      PLUGIN_RULES,
      MAP,
      app,
      "/repo/apps/desktop/plugins/page.ts",
      "@notorious/plugin-frames",
    ),
    undefined,
  );
  assert(
    checkSpecifier(PLUGIN_RULES, MAP, app, "/repo/apps/desktop/a.ts", "@notorious/plugin-rogue")
      ?.includes("is not a package"),
  );
  // A folder is a plugin package by its prefix and a manifest that names it, never by its name.
  assert(isPluginPackage(PLUGIN_RULES, "plugin-frames"));
  assert(!isPluginPackage(PLUGIN_RULES, "plugins"), "the manifests' package is no plugin package");
  assert(!isPluginPackage(PLUGIN_RULES, "plugin-"));
  assert(!isPluginPackage(PLUGIN_RULES, "plugin-__proto__"));
  assert(!isPluginPackage(RULES, "plugin-rogue"));
});

Deno.test("checkWorkspace refuses a plugin package no manifest names, and a core package that imports one", async () => {
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(join(root, "deno.json"), JSON.stringify({ imports: MAP }));
    for (const name of ["model", "plugin-frames", "plugin-rogue"]) {
      await Deno.mkdir(join(root, "packages", name), { recursive: true });
    }
    await Deno.writeTextFile(
      join(root, "packages", "model", "module.ts"),
      'import "@notorious/plugin-frames";\n',
    );
    await Deno.writeTextFile(
      join(root, "packages", "plugin-frames", "module.ts"),
      'import "@notorious/commands";\nimport "@notorious/collaboration-server";\n',
    );
    const text = formatViolations(await checkWorkspace(root, PLUGIN_RULES));
    assert(text.includes("packages/plugin-rogue is a plugin package no manifest"), text);
    assert(text.includes("packages/model/module.ts:1"), text);
    assert(text.includes("packages/plugin-frames/module.ts:2"), text);
    assert(!text.includes("packages/plugin-frames/module.ts:1"), text);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("every plugin package in the workspace holds the plugin whose manifest names it", async () => {
  const packages = fromFileUrl(new URL("../../packages/", import.meta.url));
  for await (const entry of Deno.readDir(packages)) {
    if (!entry.isDirectory || !entry.name.startsWith("plugin-")) continue;
    assert(isPluginPackage(RULES, entry.name), entry.name);
  }
  assert(isPluginPackage(RULES, "plugin-timers"));
});

Deno.test("the real workspace passes the boundary check", async () => {
  const root = fromFileUrl(new URL("../..", import.meta.url));
  assertEquals(formatViolations(await checkWorkspace(root)), "");
});

Deno.test("the rules list every package exactly once and only point at real packages", () => {
  for (const [name, deps] of Object.entries(RULES.packages)) {
    // A subpath (`model/blocks`) names one entry point of a real package.
    const packages = deps.map((dep) => dep.split("/")[0] ?? "");
    for (const dep of packages) assert(Object.hasOwn(RULES.packages, dep), `${name} -> ${dep}`);
    assert(!packages.includes(name), `${name} lists itself`);
  }
});

Deno.test("a subpath in the table allows that entry point and never the whole package", () => {
  assertEquals(internalPackage("@notorious/model/blocks"), {
    target: "model",
    named: "model/blocks",
  });
  assertEquals(internalPackage("@notorious/model"), { target: "model", named: "model" });
  assertEquals(internalPackage("react"), undefined);
  assertEquals(internalPackage("@notorious/"), undefined);
  assert(allowsPackage(["model"], { target: "model", named: "model/blocks" }));
  assert(allowsPackage(["model/blocks"], { target: "model", named: "model/blocks" }));
  assert(!allowsPackage(["model/blocks"], { target: "model", named: "model" }));
  assert(!allowsPackage(["model/blocks"], { target: "model", named: "model/blocksmith" }));
  assert(!allowsPackage(["model/blocks"], { target: "model", named: "model/blocks/x" }));
  assertEquals(
    checkSpecifier(RULES, MAP, canvas, FILE, "@notorious/model"),
    "@notorious/canvas may not import @notorious/model (allowed: common, validation, model/blocks, model/plugin, ui/motion, ui/skeleton)",
  );
  assert(checkSpecifier(RULES, MAP, canvas, FILE, "@notorious/model/module.ts") !== undefined);
  for (const word of PROTOTYPE_WORDS) {
    const message = checkSpecifier(RULES, MAP, canvas, FILE, `@notorious/model/${word}`);
    assert(message?.includes("may not import"), word);
  }
});

/**
 * A folder rule for the tests: a kind's folder in a made-up package.
 */
const KIND_FOLDER: FolderRule = {
  name: "a kind's module",
  files: ["packages/app/src/blocks/note/"],
  except: ["packages/app/src/blocks/note/tests/"],
  relative: ["packages/app/src/blocks/note/", "packages/app/src/blocks/shared/"],
  packages: ["model/blocks", "ui"],
  typePackages: ["canvas"],
  libraries: ["react", "@codemirror/*"],
};

Deno.test("a folder rule covers its files and leaves out its exceptions", () => {
  assert(coveredBy(["packages/a/"], "packages/a/b.ts"));
  assert(coveredBy(["packages/a.ts"], "packages/a.ts"));
  assert(!coveredBy(["packages/a/"], "packages/ab/c.ts"));
  assert(!coveredBy(["packages/a.ts"], "packages/a.tsx"));
  const rules = { ...RULES, folders: [KIND_FOLDER] };
  assertEquals(folderRuleFor(rules, "packages/app/src/blocks/note/card.tsx"), KIND_FOLDER);
  assertEquals(folderRuleFor(rules, "packages/app/src/blocks/note/tests/a.test.ts"), undefined);
  assertEquals(folderRuleFor(rules, "packages/app/src/boardScreen.tsx"), undefined);
  assertEquals(
    folderRuleFor(RULES, "packages/model/src/blocks/note.ts")?.name,
    "a block definition",
  );
});

Deno.test("a folder rule holds relative imports, packages and libraries to its own list", () => {
  const file = "/repo/packages/app/src/blocks/note/card.tsx";
  const check = (specifier: string, typeOnly = false) =>
    checkFolderRule(
      KIND_FOLDER,
      { react: "npm:react@19", zustand: "npm:zustand@5" },
      ROOT,
      file,
      specifier,
      typeOnly,
    );
  assertEquals(check("./editor.tsx"), undefined);
  assertEquals(check("../shared/contract.ts"), undefined);
  assert(check("../sticky/card.tsx")?.includes("relative path"), "another kind");
  assert(check("../../boardScreen.tsx")?.includes("relative path"), "the screen");
  assert(check("../shared/../../store.ts")?.includes("relative path"), "a dotted escape");
  assertEquals(check("@notorious/model/blocks"), undefined);
  assertEquals(check("@notorious/ui/kit"), undefined);
  assert(check("@notorious/model")?.includes("may not import @notorious/model"));
  assertEquals(check("@notorious/canvas", true), undefined);
  assert(check("@notorious/canvas")?.includes("with import type only"));
  assertEquals(check("react"), undefined);
  assertEquals(check("npm:@codemirror/view@6"), undefined);
  assert(check("zustand")?.includes("may not import zustand"));
});

Deno.test("the block definitions import only their folder, the palette, the protocol and validation", async () => {
  const file = "/repo/packages/model/src/blocks/note.ts";
  const source = [
    'import { defineBlock } from "./definition.ts";',
    'import { BLOCK_KINDS } from "@notorious/protocol";',
    'import { Board } from "../board.ts";',
    'import { LoroMap } from "loro";',
    'import { STICKY_COLORS } from "../palette.ts";',
    'import { text } from "@notorious/validation";',
    'import { readSchema } from "../schema.ts";',
  ].join("\n");
  const violations = await checkSource(RULES, MAP, model, ROOT, file, source);
  assertEquals(violations.map((violation) => [violation.line, violation.specifier]), [
    [3, "../board.ts"],
    [4, "loro"],
    [7, "../schema.ts"],
  ]);
  assert(violations.every((violation) => violation.message.startsWith("a block definition")));
});

Deno.test("a kind's drawing reaches only the drawing contract, the theme, the camera, three text helpers and Pixi", async () => {
  const canvasOwner: Owner = { kind: "package", name: "canvas", folder: "/repo/packages/canvas" };
  const file = "/repo/packages/canvas/src/blocks/note.ts";
  const map = { ...MAP, "pixi.js": "npm:pixi.js@8", "react": "npm:react@19" };
  const source = [
    'import type { Graphics } from "pixi.js";',
    'import type { SceneTheme } from "../sceneTheme.ts";',
    'import { type BlockDrawing } from "./drawing.ts";',
    'import { STICKY_DRAWING } from "./sticky.ts";',
    'import { BoardScene } from "../scene.ts";',
    'import { useState } from "react";',
    'import { fitLineToWidth } from "../fitLine.ts";',
    'import { pixiFontBox } from "../lineBox.ts";',
    'import { textDirection } from "../textLayout.ts";',
    'import { fontsVersion } from "../fontWidths.ts";',
    'import { laidOut } from "../noteLayout.ts";',
    'import { glyphPolygons } from "../overlayGlyphs.ts";',
  ].join("\n");
  const violations = await checkSource(RULES, map, canvasOwner, ROOT, file, source);
  assertEquals(violations.map((violation) => [violation.line, violation.specifier]), [
    [4, "./sticky.ts"],
    [5, "../scene.ts"],
    [6, "react"],
    // The three text helpers and the glyph helper are allowed above; any other canvas file is still refused.
    [10, "../fontWidths.ts"],
    [11, "../noteLayout.ts"],
  ]);
  // The contract and the registry are the shared parts, which may reach the rest of the canvas.
  const registry = "/repo/packages/canvas/src/blocks/registry.ts";
  assertEquals(folderRuleFor(RULES, "packages/canvas/src/blocks/registry.ts"), undefined);
  assertEquals(
    await checkSource(RULES, map, canvasOwner, ROOT, registry, source.split("\n")[3] ?? ""),
    [],
  );
});

Deno.test("a kind's view imports its own folder, the shared contract, and the canvas for types", async () => {
  const appOwner: Owner = { kind: "package", name: "app", folder: "/repo/packages/app" };
  const file = "/repo/packages/app/src/blocks/note/view.ts";
  const map = { ...MAP, "react": "npm:react@19", "zustand": "npm:zustand@5" };
  const source = [
    'import { NoteCard } from "./card.tsx";',
    'import type { BlockKindView } from "../shared/contract.ts";',
    'import { NOTE } from "@notorious/model/blocks";',
    'import type { SceneBlock } from "@notorious/canvas";',
    'import { STICKY_VIEW } from "../sticky/view.ts";',
    'import { BoardScene } from "@notorious/canvas";',
    'import { useBoardStore } from "../../store.ts";',
    'import { create } from "zustand";',
  ].join("\n");
  const violations = await checkSource(RULES, map, appOwner, ROOT, file, source);
  // The canvas is listed where it was first imported, and reported at its value import.
  assertEquals(violations.map((violation) => [violation.line, violation.specifier]), [
    [6, "@notorious/canvas"],
    [5, "../sticky/view.ts"],
    [7, "../../store.ts"],
    [8, "zustand"],
  ]);
  assert(violations[0]?.message.includes("with import type only"));
  // Neither the diagram interface nor its adapter reaches a kind's view, its types included: the
  // Mermaid diagram's view is the diagrams plugin's, which reads them through the app (ADR-0391).
  const diagrams = [
    'import type { DiagramProblem } from "@notorious/diagrams";',
    'import { diagramProblem } from "@notorious/diagrams";',
    'import { MermaidRenderer } from "@notorious/diagrams/mermaid";',
  ].join("\n");
  const viewFile = "/repo/packages/app/src/blocks/note/view.ts";
  const refused = await checkSource(RULES, map, appOwner, ROOT, viewFile, diagrams);
  assertEquals(refused.map((violation) => [violation.line, violation.specifier]), [
    [2, "@notorious/diagrams"],
    [3, "@notorious/diagrams/mermaid"],
  ]);
  const typeOnly = 'import type { DiagramProblem } from "@notorious/diagrams";';
  const typed = await checkSource(RULES, map, appOwner, ROOT, viewFile, typeOnly);
  assertEquals(typed.map((violation) => [violation.line, violation.specifier]), [
    [1, "@notorious/diagrams"],
  ]);
  // The registry and the instances compose the kinds, so they may reach every kind.
  assertEquals(folderRuleFor(RULES, "packages/app/src/blocks/registry.ts"), undefined);
  assertEquals(folderRuleFor(RULES, "packages/app/src/blocks/shared/contract.ts"), undefined);
});

Deno.test("a kind's view and a kind's drawing may throw the standard errors, never read them back", async () => {
  const appOwner: Owner = { kind: "package", name: "app", folder: "/repo/packages/app" };
  const canvasOwner: Owner = { kind: "package", name: "canvas", folder: "/repo/packages/canvas" };
  const view = "/repo/packages/app/src/blocks/toolbarRegistry.ts";
  const drawing = "/repo/packages/canvas/src/blocks/note.ts";
  const source = [
    'import { ArgumentError } from "@notorious/validation/errors";',
    'import { fromWire } from "@notorious/validation/errorReports";',
    'import { check } from "@notorious/validation";',
  ].join("\n");
  for (const [owner, file] of [[appOwner, view], [canvasOwner, drawing]] as const) {
    const violations = await checkSource(RULES, MAP, owner, ROOT, file, source);
    // The slim errors entry is allowed (ADR-0326); the heavy one and the schemas are not.
    assertEquals(violations.map((violation) => violation.specifier), [
      "@notorious/validation/errorReports",
      "@notorious/validation",
    ], file);
  }
  // A look-alike of the entry's name is not the entry.
  const lookAlike = 'import { ArgumentError } from "@notorious/validation/errors​";';
  assertEquals((await checkSource(RULES, MAP, appOwner, ROOT, view, lookAlike)).length, 1);
});

Deno.test("the core may reach the services below it, never the shell, the UI or the canvas", () => {
  const core: Owner = { kind: "package", name: "core", folder: "/repo/packages/core" };
  const file = "/repo/packages/core/src/appCore.ts";
  for (
    const allowed of [
      "@notorious/protocol",
      "@notorious/vault",
      "@notorious/collaboration-server",
      "@notorious/mcp-gateway",
      "@notorious/search",
      "@notorious/solve-engine",
    ]
  ) {
    assertEquals(checkSpecifier(RULES, MAP, core, file, allowed), undefined, allowed);
  }
  for (
    const refused of ["@notorious/shell", "@notorious/ui", "@notorious/canvas", "@notorious/app"]
  ) {
    assert(checkSpecifier(RULES, MAP, core, file, refused)?.includes("may not import"), refused);
  }
  // The window's side reaches the core by its name, never by a path into its files.
  const host = "/repo/apps/desktop/coreHost.ts";
  assertEquals(checkSpecifier(RULES, MAP, app, host, "@notorious/core"), undefined);
  assertEquals(checkSpecifier(RULES, MAP, app, host, "@notorious/core/testing"), undefined);
  assert(
    checkSpecifier(RULES, MAP, app, host, "../../packages/core/src/appCore.ts")?.includes(
      "reaches outside",
    ),
  );
});

/**
 * Writes `text` as the root deno.json of a fresh folder and reads its import map back.
 */
async function importMapOf(text: string): Promise<Record<string, string>> {
  const root = await Deno.makeTempDir({ prefix: "notorious-import-map-" });
  try {
    await Deno.writeTextFile(join(root, "deno.json"), text);
    return await readImportMap(root);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("readImportMap: the text entries of the root import map, and nothing else", async () => {
  const imports = { "@std/assert": "jsr:@std/assert@1", "#test-kit": "./tools/adversarial.ts" };
  assertEquals(await importMapOf(JSON.stringify({ imports, tasks: {} })), imports);
  assertEquals(await importMapOf(JSON.stringify({ tasks: {} })), {}, "no import map");
  assertEquals(await importMapOf("{}"), {});
  // A config that is not an object, or whose map is not one, reads as an empty map.
  for (const text of ["[]", "null", "7", '{"imports": null}', '{"imports": "x"}']) {
    assertEquals(await importMapOf(text), {}, text);
  }
  // Entries that are not text are left out.
  const mixed = JSON.stringify({ imports: { a: "./a.ts", b: 1, c: null, d: ["./d.ts"] } });
  assertEquals(await importMapOf(mixed), { a: "./a.ts" });
});

Deno.test("readImportMap: hostile: an inherited or prototype-named map is never read", async () => {
  await expectPrototypeUntouched(async () => {
    const inherited = '{"__proto__": {"imports": {"evil": "./evil.ts"}}}';
    assertEquals(await importMapOf(inherited), {});
    for (const word of PROTOTYPE_WORDS) {
      const map = await importMapOf(JSON.stringify({ imports: { [word]: "./x.ts" } }));
      assertEquals(Object.hasOwn(map, word) ? map[word] : undefined, "./x.ts", word);
    }
  });
});

Deno.test("@notorious/i18n reads only the validation package, and only the app reads it", () => {
  const i18n: Owner = { kind: "package", name: "i18n", folder: "/repo/packages/i18n" };
  const file = "/repo/packages/i18n/src/translator.ts";
  assertEquals(checkSpecifier(RULES, MAP, i18n, file, "@notorious/validation"), undefined);
  for (const refused of ["@notorious/protocol", "@notorious/model", "@notorious/ui"]) {
    assert(checkSpecifier(RULES, MAP, i18n, file, refused)?.includes("may not import"), refused);
  }
  // The export, vault, core and collaboration code cannot depend on the language.
  for (const name of ["model", "vault", "commands", "collaboration-server", "core", "canvas"]) {
    const owner: Owner = { kind: "package", name, folder: `/repo/packages/${name}` };
    const refusal = checkSpecifier(
      RULES,
      MAP,
      owner,
      `${owner.folder}/src/x.ts`,
      "@notorious/i18n",
    );
    assert(refusal?.includes("may not import"), name);
  }
  const appOwner: Owner = { kind: "package", name: "app", folder: "/repo/packages/app" };
  assertEquals(
    checkSpecifier(RULES, MAP, appOwner, "/repo/packages/app/src/x.ts", "@notorious/i18n"),
    undefined,
  );
});

Deno.test("mermaid is imported by the diagrams package alone, which the app may use (#1263)", () => {
  const diagrams: Owner = { kind: "package", name: "diagrams", folder: "/repo/packages/diagrams" };
  const map = { ...MAP, "mermaid": "npm:mermaid@12" };
  const adapter = "/repo/packages/diagrams/src/mermaidAdapter.ts";
  assertEquals(checkSpecifier(RULES, map, diagrams, adapter, "mermaid"), undefined);
  for (const owner of [canvas, model, { ...canvas, name: "app", folder: "/repo/packages/app" }]) {
    assertEquals(
      checkSpecifier(RULES, map, owner, `${owner.folder}/src/x.ts`, "mermaid"),
      "only @notorious/diagrams may import mermaid (its adapter)",
      owner.name,
    );
  }
  // The app reaches the drawing through the interface; the diagrams package reaches no other.
  const appOwner: Owner = { kind: "package", name: "app", folder: "/repo/packages/app" };
  assertEquals(
    checkSpecifier(RULES, MAP, appOwner, "/repo/packages/app/src/x.ts", "@notorious/diagrams"),
    undefined,
  );
  assert(
    checkSpecifier(RULES, MAP, diagrams, adapter, "@notorious/model/blocks") !== undefined,
  );
  assert(checkSpecifier(RULES, MAP, canvas, FILE, "@notorious/diagrams") !== undefined);
  // The core reads a window's drawing again through the interface's check, and never Mermaid.
  const coreOwner: Owner = { kind: "package", name: "core", folder: "/repo/packages/core" };
  const coreFile = "/repo/packages/core/src/imageRequests.ts";
  assertEquals(checkSpecifier(RULES, MAP, coreOwner, coreFile, "@notorious/diagrams"), undefined);
  assert(checkSpecifier(RULES, map, coreOwner, coreFile, "mermaid") !== undefined);
});

Deno.test("the AI SDK is imported by the AI providers adapter and turn runner files alone (ADR-0530, ADR-0532)", () => {
  const providers: Owner = {
    kind: "package",
    name: "ai-providers",
    folder: "/repo/packages/ai-providers",
  };
  const map = {
    ...MAP,
    "@ai-sdk/openai-compatible": "npm:@ai-sdk/openai-compatible@3.0.97",
    "@ai-sdk/provider": "npm:@ai-sdk/provider@4.0.39",
    "ai": "npm:ai@7.0.186",
  };
  const adapter = "/repo/packages/ai-providers/src/sdkAdapter.ts";
  const runner = "/repo/packages/ai-providers/src/turnRunner.ts";
  const other = "/repo/packages/ai-providers/src/providerKinds.ts";
  for (const library of ["@ai-sdk/openai-compatible", "@ai-sdk/provider", "ai"]) {
    assertEquals(checkSpecifier(RULES, map, providers, adapter, library), undefined, library);
    assertEquals(checkSpecifier(RULES, map, providers, runner, library), undefined, library);
    const rule = folderRuleFor(RULES, "packages/ai-providers/src/providerKinds.ts");
    const adapterRule = folderRuleFor(RULES, "packages/ai-providers/src/sdkAdapter.ts");
    assertEquals(adapterRule, undefined, "the adapter is a file the rule leaves out");
    assert(rule !== undefined);
    assert(checkFolderRule(rule, map, ROOT, other, library, false) !== undefined, library);
  }
  // No other package may import it, the core and the page included.
  const coreOwner: Owner = { kind: "package", name: "core", folder: "/repo/packages/core" };
  for (const owner of [coreOwner, canvas, model]) {
    for (const library of ["@ai-sdk/openai-compatible", "@ai-sdk/provider", "ai"]) {
      assert(
        checkSpecifier(RULES, map, owner, `${owner.folder}/src/x.ts`, library) !== undefined,
        `${owner.name} ${library}`,
      );
    }
  }
  // The core imports the interface. The interface imports the protocol for the stream worker
  // (ADR-0536) and nothing above it.
  assertEquals(
    checkSpecifier(
      RULES,
      MAP,
      coreOwner,
      "/repo/packages/core/src/x.ts",
      "@notorious/ai-providers",
    ),
    undefined,
  );
  assertEquals(checkSpecifier(RULES, MAP, providers, other, "@notorious/protocol"), undefined);
  assert(checkSpecifier(RULES, MAP, providers, other, "@notorious/core") !== undefined);
});

const vault: Owner = { kind: "package", name: "vault", folder: "/repo/packages/vault" };

Deno.test("a vault worker file reaches the disk only through the storage interface (#1422)", async () => {
  const file = "/repo/packages/vault/src/document.ts";
  const source = [
    'import { type VaultStorage } from "@notorious/storage";',
    'import { LocalFolderStorage } from "@notorious/storage-local";',
    "// Deno.readFile in a comment is no call.",
    'const words = "Deno.remove in a string is none either";',
    "const bytes = await Deno.readFile(path);",
    "if (error instanceof Deno.errors.NotFound) return;",
    "const { open } = Deno;",
    'const read = Deno ["readTextFile"];',
    "const text = `${await Deno.readTextFile(path)}`;",
  ].join("\n");
  const violations = await checkSource(RULES, MAP, vault, ROOT, file, source);
  const imports = violations.filter((violation) => violation.specifier !== "");
  const calls = violations.filter((violation) => violation.specifier === "");
  assertEquals(imports.map((violation) => violation.line), [2]);
  assert(imports[0]?.message.includes("a vault worker file may not import"));
  assertEquals(calls.map((violation) => violation.line), [5, 6, 7, 8, 9]);
  assert(calls.every((violation) => violation.message.includes("@notorious/storage")));
});

Deno.test("the vault's opener may import the local adapter, and its app data files and the storage tests may name Deno", async () => {
  const source = 'import { LocalFolderStorage } from "@notorious/storage-local";';
  // The app data and export files reach their own folders, never a vault, so the rule skips them.
  for (
    const path of [
      "packages/vault/src/journal.ts",
      "packages/vault/src/threadJournal.ts",
      "packages/vault/src/appState.ts",
      "packages/vault/src/exportWriter.ts",
      "packages/vault/src/fileFailures.ts",
    ]
  ) {
    assertEquals(storageOnlyRuleFor(RULES, path), undefined, path);
  }
  const opener = await checkSource(
    RULES,
    MAP,
    vault,
    ROOT,
    "/repo/packages/vault/src/vault.ts",
    source,
  );
  assertEquals(formatViolations(opener), "");
  // The storage package's code is held to the rule; its tests register with Deno.test.
  assertEquals(storageOnlyRuleFor(RULES, "packages/storage/tests/conformance.ts"), undefined);
  assertEquals(
    storageOnlyRuleFor(RULES, "packages/storage/src/memoryStorage.ts")?.name,
    "a vault worker file",
  );
  assertEquals(
    storageOnlyRuleFor(RULES, "packages/storage-local/src/localFolderStorage.ts"),
    undefined,
  );
  assertEquals(
    storageOnlyRuleFor(RULES, "packages/vault/src/vaultService.ts")?.name,
    "a vault worker file",
  );
});

Deno.test("only the vault may import the local folder adapter, and the adapter only storage and validation", () => {
  const core: Owner = { kind: "package", name: "core", folder: "/repo/packages/core" };
  const local: Owner = {
    kind: "package",
    name: "storage-local",
    folder: "/repo/packages/storage-local",
  };
  const storage: Owner = { kind: "package", name: "storage", folder: "/repo/packages/storage" };
  // The core reaches the vault's files through the vault worker, never through either package.
  assert(
    checkSpecifier(RULES, MAP, core, "/repo/packages/core/src/a.ts", "@notorious/storage-local") !==
      undefined,
  );
  assert(
    checkSpecifier(RULES, MAP, core, "/repo/packages/core/src/a.ts", "@notorious/storage") !==
      undefined,
  );
  assertEquals(
    checkSpecifier(
      RULES,
      MAP,
      local,
      "/repo/packages/storage-local/src/a.ts",
      "@notorious/storage",
    ),
    undefined,
  );
  assert(
    checkSpecifier(
      RULES,
      MAP,
      local,
      "/repo/packages/storage-local/src/a.ts",
      "@notorious/vault",
    ) !== undefined,
  );
  assert(
    checkSpecifier(
      RULES,
      MAP,
      storage,
      "/repo/packages/storage/src/a.ts",
      "@notorious/storage-local",
    ) !== undefined,
  );
  assert(
    checkSpecifier(RULES, MAP, storage, "/repo/packages/storage/src/a.ts", "@notorious/model") !==
      undefined,
  );
});

Deno.test("a remote storage adapter names no Deno API, imports no library, and no package imports it (#1447)", async () => {
  const s3: Owner = { kind: "package", name: "storage-s3", folder: "/repo/packages/storage-s3" };
  const webDav: Owner = {
    kind: "package",
    name: "storage-webdav",
    folder: "/repo/packages/storage-webdav",
  };
  const source = [
    'import { type OpenStorage } from "@notorious/storage";',
    'import { sendRemote } from "@notorious/storage/remote";',
    'import { S3Client } from "npm:@aws-sdk/client-s3@3";',
    "const key = await Deno.readTextFile(path);",
    "const answer = await fetch(url);",
  ].join("\n");
  for (
    const [owner, file] of [
      [s3, "/repo/packages/storage-s3/src/s3Storage.ts"],
      [webDav, "/repo/packages/storage-webdav/src/webDavStorage.ts"],
    ] as const
  ) {
    const violations = await checkSource(RULES, MAP, owner, ROOT, file, source);
    // The Deno call is found as the source is read, before the library's import.
    assertEquals(violations.map((violation) => violation.line), [4, 3], file);
    const call = violations.find((violation) => violation.specifier === "");
    assert(call?.message.includes("a remote storage adapter file reaches its backend only"));
  }
  // Their tests start fake servers with Deno.serve.
  assertEquals(storageOnlyRuleFor(RULES, "packages/storage-s3/tests/fakeS3Server.ts"), undefined);
  assertEquals(
    storageOnlyRuleFor(RULES, "packages/storage-webdav/tests/fakeWebDavServer.ts"),
    undefined,
  );
  // Nothing but the sync worker imports an adapter: it reaches a bucket through the interface.
  const core: Owner = { kind: "package", name: "core", folder: "/repo/packages/core" };
  for (const owner of [core, vault, webDav]) {
    const file = `${owner.folder}/src/a.ts`;
    assert(checkSpecifier(RULES, MAP, owner, file, "@notorious/storage-s3") !== undefined);
  }
  assert(
    checkSpecifier(
      RULES,
      MAP,
      s3,
      "/repo/packages/storage-s3/src/a.ts",
      "@notorious/storage-webdav",
    ) !==
      undefined,
  );
  assert(
    checkSpecifier(RULES, MAP, s3, "/repo/packages/storage-s3/src/a.ts", "@notorious/vault") !==
      undefined,
  );
});

Deno.test("only the sync worker's openers name an adapter, and no sync worker file names Deno (#1423)", async () => {
  const sync: Owner = { kind: "package", name: "sync", folder: "/repo/packages/sync" };
  const source = [
    'import { type OpenStorage } from "@notorious/storage";',
    'import { openS3Storage } from "@notorious/storage-s3";',
    'import { openWebDavStorage } from "@notorious/storage-webdav";',
    'import { LocalFolderStorage } from "@notorious/storage-local";',
    "const bytes = await Deno.readFile(path);",
  ].join("\n");
  // A pass, the sealing and the loop reach storage through the interface alone.
  const pass = await checkSource(
    RULES,
    MAP,
    sync,
    ROOT,
    "/repo/packages/sync/src/syncPass.ts",
    source,
  );
  assertEquals(pass.map((violation) => violation.line), [5, 2, 3, 4]);
  assert(pass.some((violation) => violation.message.includes("a sync worker file may not import")));
  assert(pass.some((violation) => violation.message.includes("a sync worker file reaches")));
  // The two openers may name the adapters, and still no Deno API.
  for (const file of ["backends.ts", "workerOpeners.ts"]) {
    const opener = await checkSource(
      RULES,
      MAP,
      sync,
      ROOT,
      `/repo/packages/sync/src/${file}`,
      source.split("\n").slice(0, 4).join("\n"),
    );
    assertEquals(formatViolations(opener), "", file);
  }
  // The sync worker reaches no vault, collaboration server or core code.
  for (const name of ["@notorious/vault", "@notorious/core", "@notorious/model"]) {
    assert(
      checkSpecifier(RULES, MAP, sync, "/repo/packages/sync/src/a.ts", name) !== undefined,
      name,
    );
  }
  // And no package imports the sync worker: only the shell host starts it.
  const core: Owner = { kind: "package", name: "core", folder: "/repo/packages/core" };
  assert(
    checkSpecifier(RULES, MAP, core, "/repo/packages/core/src/a.ts", "@notorious/sync") !==
      undefined,
  );
});

Deno.test("no sync worker file names a key purpose that opens vault content, nor reaches Loro (ADR-0444)", async () => {
  const sync: Owner = { kind: "package", name: "sync", folder: "/repo/packages/sync" };
  const source = [
    'const files = await key.derive("files");',
    "// derive('names') in a comment is no key.",
    'const words = "the files purpose, in a longer string";',
    "const names = derive(`names`, 'manifest');",
    'const sync = derive("sync");',
    'const look = { ["files"]: 1 };',
  ].join("\n");
  const found = await checkSource(
    RULES,
    MAP,
    sync,
    ROOT,
    "/repo/packages/sync/src/syncPass.ts",
    source,
  );
  assertEquals(found.map((violation) => violation.line), [1, 4, 4, 6]);
  assert(found.every((violation) => violation.message.includes("reads no vault content")));
  // Every file of the worker is covered, its openers too; its tests and other packages are not.
  assertEquals(
    contentBlindRuleFor(RULES, "packages/sync/src/backends.ts")?.name,
    "a sync worker file",
  );
  assertEquals(contentBlindRuleFor(RULES, "packages/sync/tests/syncKit.ts"), undefined);
  assertEquals(contentBlindRuleFor(RULES, "packages/vault/src/blobs.ts"), undefined);
  // Loro and the code that parses a vault's documents stay out of its reach.
  for (const name of ["npm:loro-crdt@1", "loro", "@notorious/model", "@notorious/vault"]) {
    assert(
      checkSpecifier(RULES, MAP, sync, "/repo/packages/sync/src/a.ts", name) !== undefined,
      name,
    );
  }
});

Deno.test("checkSpecifier: a name the map points at a package's file is that package's alone (ADR-0493)", () => {
  const map = { ...MAP, "loro-crdt": "./packages/model/src/loroWasm.ts" };
  assertEquals(
    checkSpecifier(RULES, map, model, "/repo/packages/model/src/board.ts", "loro-crdt"),
    undefined,
  );
  assertEquals(checkSpecifier(RULES, map, app, "/repo/apps/desktop/x.ts", "loro-crdt"), undefined);
  const refused = checkSpecifier(RULES, map, canvas, FILE, "loro-crdt");
  assert(refused !== undefined && refused.includes("another package"), String(refused));
  // A look-alike folder name is not the package: `models` does not start with `model/`.
  const lookAlike = { ...map, "loro-crdt": "./packages/models/src/x.ts" };
  assert(
    checkSpecifier(RULES, lookAlike, model, "/repo/packages/model/src/board.ts", "loro-crdt") !==
      undefined,
  );
});
