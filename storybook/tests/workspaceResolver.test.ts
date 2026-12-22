/// <reference lib="dom" />
import { assert, assertEquals } from "@std/assert";
import {
  expectPrototypeUntouched,
  PATH_ESCAPES,
  present,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import {
  joinInside,
  librariesOf,
  memberEntries,
  npmSpecifierOf,
  packageNameOf,
  pathOfFileUrl,
  profilingAlias,
  readWorkspaceTables,
  resolveImport,
  sharedLibraryAliases,
  storyAliases,
  workspaceResolver,
  workspaceTables,
} from "../configuration/workspaceResolver.ts";

const ROOT_CONFIG = {
  workspace: ["./packages/canvas", "./packages/ui"],
  imports: {
    "react": "npm:react@19.2.0",
    "react/jsx-runtime": "npm:react@19.2.0/jsx-runtime",
    "loro-crdt": "npm:loro-crdt@1.16.4/base64",
    "@std/path": "jsr:@std/path@^1.1.4",
    "#test-kit": "./tools/adversarial.ts",
    "@types/react": "npm:@types/react@19.2.2",
  },
};

const MEMBERS: Record<string, unknown> = {
  "D:/repo/packages/canvas": {
    name: "@notorious/canvas",
    exports: "./module.ts",
  },
  "D:/repo/packages/ui": {
    name: "@notorious/ui",
    exports: {
      ".": "./module.ts",
      "./kit": "./kit.ts",
      "./react": "./react.ts",
    },
  },
};

function tables() {
  return workspaceTables("D:\\repo", ROOT_CONFIG, (folder) => MEMBERS[folder]);
}

Deno.test("workspace resolver: package names are read from bare specifiers", () => {
  assertEquals(packageNameOf("react"), "react");
  assertEquals(packageNameOf("react/jsx-runtime"), "react");
  assertEquals(packageNameOf("@notorious/ui/kit"), "@notorious/ui");
  assertEquals(packageNameOf("pixi.js/unsafe-eval"), "pixi.js");
  for (
    const hostile of [
      "",
      "./local",
      "../up",
      "/root",
      "@scope",
      "x".repeat(600),
    ]
  ) {
    assertEquals(packageNameOf(hostile), undefined, hostile);
  }
  for (const value of VALUE_EDGES.filter((edge) => typeof edge !== "string")) {
    assertEquals(Reflect.apply(packageNameOf, undefined, [value]), undefined);
  }
});

Deno.test("workspace resolver: npm targets lose their version and keep their subpath", () => {
  assertEquals(npmSpecifierOf("npm:react@19.2.0"), "react");
  assertEquals(
    npmSpecifierOf("npm:react@19.2.0/jsx-runtime"),
    "react/jsx-runtime",
  );
  assertEquals(npmSpecifierOf("npm:@types/react@19.2.2"), "@types/react");
  assertEquals(
    npmSpecifierOf("npm:loro-crdt@1.16.4/base64"),
    "loro-crdt/base64",
  );
  assertEquals(npmSpecifierOf("npm:/react@1"), "react");
  assertEquals(npmSpecifierOf("npm:react"), "react");
  assertEquals(npmSpecifierOf("jsr:@std/path@1"), undefined);
  assertEquals(npmSpecifierOf("./tools/adversarial.ts"), undefined);
  for (const text of TEXT_EDGES) assertEquals(npmSpecifierOf(text), undefined);
});

Deno.test("workspace resolver: only npm libraries are taken from the import map", () => {
  const { libraries, packages } = librariesOf(ROOT_CONFIG.imports);
  assertEquals(libraries.get("react/jsx-runtime"), "react/jsx-runtime");
  assertEquals(libraries.get("loro-crdt"), "loro-crdt/base64");
  assertEquals(libraries.has("@std/path"), false);
  assertEquals(libraries.has("#test-kit"), false);
  assertEquals([...packages].sort(), ["@types/react", "loro-crdt", "react"]);
  for (const value of VALUE_EDGES) {
    assertEquals(librariesOf(value).libraries.size, 0);
  }
});

Deno.test("workspace resolver: loro-crdt is read as its inline build when the map points it at a Deno file (ADR-0493)", () => {
  const imports = {
    "loro-crdt": "./packages/model/src/loroWasm.ts",
    "loro-crdt-inline": "npm:loro-crdt@1.16.4/base64",
    "loro-crdt-web": "npm:loro-crdt@1.16.4/web",
  };
  const { libraries } = librariesOf(imports);
  assertEquals(libraries.get("loro-crdt"), "loro-crdt/base64");
  // A map that lists no inline build leaves a name as it was: nothing is invented.
  assertEquals(librariesOf({ "loro-crdt": "./packages/model/src/loroWasm.ts" }).libraries.size, 0);
  // A name that is not the browser's stand-in is never taken for one.
  assertEquals(
    librariesOf({ "constructor": "npm:x@1/y", "__proto__": "npm:z@1" }).libraries.has("loro-crdt"),
    false,
  );
});

Deno.test("workspace resolver: a member's exports never point outside the member", () => {
  assertEquals(
    joinInside("D:/repo/packages/ui/", "./kit.ts"),
    "D:/repo/packages/ui/kit.ts",
  );
  assertEquals(joinInside("D:/repo", "a\\b.ts"), "D:/repo/a/b.ts");
  for (const escape of PATH_ESCAPES) {
    const joined = joinInside("D:/repo/packages/ui", escape);
    assert(
      joined === undefined || joined.startsWith("D:/repo/packages/ui/"),
      escape,
    );
    assert(joined === undefined || !joined.includes(".."), escape);
  }
  assertEquals(joinInside("D:/repo", ""), undefined);
  assertEquals(joinInside("D:/repo", "x".repeat(600)), undefined);
});

Deno.test("workspace resolver: members map their name and subpaths to files", () => {
  const entries = memberEntries(
    "D:/repo/packages/ui",
    MEMBERS["D:/repo/packages/ui"],
  );
  assertEquals(entries.get("@notorious/ui"), "D:/repo/packages/ui/module.ts");
  assertEquals(entries.get("@notorious/ui/kit"), "D:/repo/packages/ui/kit.ts");
  // An export that escapes the member folder or is named like a prototype key is dropped.
  const hostile = memberEntries("D:/repo/x", {
    name: "@notorious/x",
    exports: {
      "./escape": "../../etc/passwd",
      "__proto__": "./a.ts",
      "./ok": "./ok.ts",
    },
  });
  assertEquals([...hostile.keys()], ["@notorious/x/ok"]);
  // Prototype names, odd values and a name that climbs out of the scope yield little or nothing.
  for (const word of PROTOTYPE_WORDS) {
    assert(
      memberEntries("D:/repo/x", { name: word, exports: "./m.ts" }).size <= 1,
      word,
    );
  }
  for (const value of VALUE_EDGES) {
    assertEquals(memberEntries("D:/repo/x", value).size, 0);
  }
  assertEquals(
    memberEntries("D:/repo/x", { name: "../evil", exports: "./m.ts" }).size,
    0,
  );
});

Deno.test("workspace resolver: imports resolve to members, root libraries, or Vite", () => {
  const resolved = tables();
  assertEquals(resolved.root, "D:/repo/");
  // Members resolve to files, and root libraries keep or rewrite their specifier.
  assertEquals(resolveImport(resolved, "@notorious/canvas"), {
    kind: "file",
    path: "D:/repo/packages/canvas/module.ts",
  });
  assertEquals(resolveImport(resolved, "loro-crdt"), {
    kind: "library",
    specifier: "loro-crdt/base64",
  });
  assertEquals(resolveImport(resolved, "react/jsx-dev-runtime"), {
    kind: "library",
    specifier: "react/jsx-dev-runtime",
  });
  assertEquals(resolveImport(resolved, "npm:react@19.2.0/jsx-runtime"), {
    kind: "library",
    specifier: "react/jsx-runtime",
  });
  // Names Vite owns, relative paths, unknown packages, prototype names and odd text are left alone.
  assertEquals(resolveImport(resolved, "storybook/test"), undefined);
  assertEquals(resolveImport(resolved, "./local.ts"), undefined);
  assertEquals(resolveImport(resolved, "@notorious/missing"), undefined);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(resolveImport(resolved, word), undefined, word);
  }
  for (const text of TEXT_EDGES) {
    assertEquals(resolveImport(resolved, text), undefined);
  }
});

Deno.test("workspace resolver: hostile configurations give empty tables, never a throw", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of VALUE_EDGES) {
      const empty = workspaceTables("D:/repo", value, () => value);
      assertEquals(empty.members.size + empty.libraries.size, 0);
    }
    workspaceTables(
      "D:/repo",
      JSON.parse('{"__proto__": {"workspace": ["./a"]}}'),
      () => ({}),
    );
  });
});

Deno.test("workspace resolver: the plugin answers files itself and libraries from the root", async () => {
  // The context stands in for Vite's resolver and records what the plugin hands back to it.
  const plugin = workspaceResolver(tables());
  const asked: { source: string; importer: string }[] = [];
  const context = {
    resolve: (source: string, importer: string) => {
      asked.push({ source, importer });
      return Promise.resolve({ id: `resolved:${source}` });
    },
  };
  // A member is answered from its own file; a library is resolved again from the root's deno.json.
  assertEquals(
    await plugin.resolveId.call(context, "@notorious/ui/kit", "x"),
    "D:/repo/packages/ui/kit.ts",
  );
  assertEquals(
    await plugin.resolveId.call(context, "react", "D:/repo/storybook/a.ts"),
    {
      id: "resolved:react",
    },
  );
  assertEquals(asked, [{ source: "react", importer: "D:/repo/deno.json" }]);
  assertEquals(
    await plugin.resolveId.call(context, "vite/client", undefined),
    null,
  );
  assertEquals(plugin.enforce, "pre");
});

Deno.test("workspace resolver: shared libraries are aliased to the workspace's install", () => {
  const [react, dom] = sharedLibraryAliases("D:\\repo\\");
  assertEquals(react?.replacement, "D:/repo/node_modules/react");
  assert(react?.find.test("react") && react.find.test("react/jsx-runtime"));
  assert(!react?.find.test("react-dom") && !react?.find.test("react-is"));
  assert(dom?.find.test("react-dom/client"));
  assertEquals(
    sharedLibraryAliases("D:/repo", ["../evil", "", "__proto__", "react"])
      .length,
    1,
  );
  assertEquals(
    "react/jsx-runtime".replace(
      present(react).find,
      present(react).replacement,
    ),
    "D:/repo/node_modules/react/jsx-runtime",
  );
});

Deno.test("workspace resolver: file URLs become paths with forward slashes", () => {
  assertEquals(pathOfFileUrl(new URL("file:///D:/a/b/")), "D:/a/b/");
  assertEquals(pathOfFileUrl(new URL("file:///home/a%20b/")), "/home/a b/");
});

Deno.test("workspace resolver: the real workspace resolves the canvas, the kit and React", () => {
  const real = readWorkspaceTables(new URL("../../", import.meta.url));
  assert(
    real.members.get("@notorious/canvas")?.endsWith(
      "/packages/canvas/module.ts",
    ),
  );
  assert(
    real.members.get("@notorious/ui/kit")?.endsWith("/packages/ui/kit.ts"),
  );
  assertEquals(resolveImport(real, "react-dom/client"), {
    kind: "library",
    specifier: "react-dom/client",
  });
  const missing = readWorkspaceTables(new URL("file:///nowhere/at/all/"));
  assertEquals(missing.members.size, 0);
});

Deno.test("workspace resolver: Storybook's install pins the React the app is built with", async () => {
  const root = JSON.parse(
    await Deno.readTextFile(new URL("../../deno.json", import.meta.url)),
  );
  const storybook = JSON.parse(
    await Deno.readTextFile(new URL("../package.json", import.meta.url)),
  );
  // Two copies are aliased into one, so they must be the same version.
  for (const name of ["react", "react-dom"]) {
    const version = /@([^/]+)$/.exec(root.imports[name])?.[1];
    assertEquals(storybook.devDependencies[name], version, name);
  }
  const versions: unknown[] = Object.values(storybook.devDependencies);
  for (const version of versions) {
    const pinned = typeof version === "string" &&
      /^\d+\.\d+\.\d+$/.test(version);
    assert(pinned, `${String(version)} is pinned exactly`);
  }
});

Deno.test("workspace resolver: the page's React DOM is the profiling build, which counts draws", () => {
  const alias = profilingAlias("D:\\repo\\");
  assertEquals(
    alias.replacement,
    "D:/repo/node_modules/react-dom/profiling.js",
  );
  assert(alias.find.test("react-dom/client"));
  for (
    const other of [
      "react-dom",
      "react-dom/server",
      "react-dom/client.js",
      "react-dom/clients",
    ]
  ) {
    assert(!alias.find.test(other), other);
  }
  assert(!alias.find.test("x/react-dom/client"), "only the bare name");
  // Ahead of the shared libraries' aliases, so Vite takes it first for react-dom/client.
  const aliases = storyAliases("D:/repo");
  assertEquals(aliases[0], alias);
  assertEquals(aliases.length, 1 + sharedLibraryAliases("D:/repo").length);
  const first = aliases.find((entry) => entry.find.test("react-dom/client"));
  assertEquals(
    first?.replacement,
    "D:/repo/node_modules/react-dom/profiling.js",
  );
});
