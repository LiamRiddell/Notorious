import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
  componentFacts,
  hotKey,
  importSpecifiers,
  isComponentName,
  isHotFile,
  patchEpilogue,
  plainValueRefusal,
  readImportsFromPage,
  registrationEpilogue,
  unsafeReason,
} from "../hotSource.ts";

/**
 * The word `export`, spelled apart so source text kept in a template is not read as this file's own exports.
 */
const EXPORT = "export";

const ROOT = "D:\\repo";

Deno.test("hot source: only component files under the page's folders may be patched", () => {
  assert(isHotFile(ROOT, "D:\\repo\\packages\\app\\src\\crashDetails.tsx"));
  assert(isHotFile(ROOT, "d:/REPO/apps/desktop/ui/x.tsx"));
  assert(isHotFile(ROOT, "packages/app/src/x.tsx"));
  assert(!isHotFile(ROOT, "D:\\repo\\packages\\app\\src\\x.ts"));
  assert(!isHotFile(ROOT, "D:\\repo\\tools\\devFeedback\\overlay\\x.tsx"));
  assert(!isHotFile(ROOT, "D:\\repo\\packages\\app\\tests\\x.tsx"));
  assert(!isHotFile(ROOT, "D:\\repo\\packages\\app\\src\\x.stories.tsx"));
  assert(!isHotFile(ROOT, "D:\\repo\\packages\\app\\src\\x.test.tsx"));
  assert(!isHotFile(ROOT, "D:\\repo\\packages\\app\\node_modules\\p\\x.tsx"));
  assert(!isHotFile(ROOT, "D:\\repo\\apps\\desktop\\ui\\generated\\x.tsx"));
});

Deno.test("hot source: hostile paths are not patched", () => {
  assert(!isHotFile(ROOT, "D:\\repo\\packages\\..\\..\\outside\\x.tsx"));
  assert(!isHotFile(ROOT, "D:\\other\\packages\\app\\src\\x.tsx"));
  assert(!isHotFile(ROOT, "packages/app/src/x.tsx\0.png"));
  assert(!isHotFile(ROOT, ""));
  assert(!isHotFile(ROOT, "packages/x.tsx.ts"));
  assertEquals(hotKey(ROOT, "D:\\repo\\packages\\app\\src\\x.tsx"), "packages/app/src/x.tsx");
});

Deno.test("hot source: a component's name has a capital and a lower case letter", () => {
  for (const name of ["Panel", "PanelRow", "A1b", "Ab"]) assert(isComponentName(name), name);
  for (const name of ["panel", "PANEL", "DEFAULT_SIZE", "", "1Panel", "Pa nel", "__proto__"]) {
    assert(!isComponentName(name), name);
  }
});

Deno.test("hot source: imports are read across lines, and types are left out", () => {
  const source = `import type { A } from "./types.ts";
import { useState,
  useMemo } from "react";
import Default, * as Everything from "./everything.ts";
import "./side.css";
import { type B, c } from "../b.ts";
// import { fake } from "not-an-import";
${EXPORT} { x } from "./reexport.ts";
`;
  assertEquals(importSpecifiers(source), ["react", "./everything.ts", "../b.ts"]);
});

Deno.test("hot source: top level components are found, with the hooks each one calls", () => {
  const source = `import { useState } from "react";
const SIZE = 3;
${EXPORT} function Counter() {
  const [count] = useState(0);
  const memo = useMemo(() => 1, []);
  return <b>{count}{memo}</b>;
}
${EXPORT} const Label = ({ text }: { text: string }) => <i>{text}</i>;
const Wrapped = memo(function Wrapped() { return null; });
function helper() { return useNotAHook; }
const Value = createThing();
${EXPORT} default function Page() { return <Counter />; }
`;
  const facts = componentFacts(source);
  assertEquals(facts.names, ["Counter", "Label", "Wrapped", "Page"]);
  assertEquals(facts.signatures["Counter"], "useState,useMemo");
  assertEquals(facts.signatures["Label"], "");
  assertEquals(facts.signatures["Page"], "");
});

Deno.test("hot source: a file with state of its own or a context is not patched", () => {
  const component = "export function Panel() { return <b />; }\n";
  assertEquals(unsafeReason(component), null);
  assertStringIncludes(
    unsafeReason(`const Context = createContext(null);\n${component}`) ?? "",
    "context",
  );
  assertStringIncludes(unsafeReason(`let counter = 0;\n${component}`) ?? "", "state of its own");
  assertStringIncludes(
    unsafeReason(`const cache = new Map();\n${component}`) ?? "",
    "state of its own",
  );
  assertStringIncludes(unsafeReason(`const rows = [];\n${component}`) ?? "", "state of its own");
  assertStringIncludes(unsafeReason(`export const helper = () => 1;\n`) ?? "", "no component");
  // A constant table with content is not state.
  assertEquals(unsafeReason(`const SIZES = { a: 1 };\n${component}`), null);
  // A file that imports far too many modules is not patched.
  const many = Array.from({ length: 201 }, (_, index) => `import a${index} from "./m${index}.ts";`);
  assertStringIncludes(unsafeReason(`${many.join("\n")}\n${component}`) ?? "", "too many");
});

Deno.test("hot source: the top level is an allowlist, so any other statement reloads", () => {
  const component = "export function Panel() { return <b />; }\n";
  // Side effects and state a second copy of the module would run or hold again.
  const refused = [
    "const q = new Queue();",
    "const cache = makeCache();",
    "const store = createStore();",
    "registry.add(Panel);",
    "setInterval(() => poll(), 1000);",
    "void fetch(url);",
    "await ready;",
    "(() => { run(); })();",
    "if (flag) { run(); }",
    "class Holder { static items = []; }",
    "export const Wrapped = createSlice(Panel);",
    "const { a, b } = read();",
    'import("./late.ts");',
    "/* note */ registry.add(Panel);",
    "const table = [];",
    "const table = { rows: [new Set()] };",
  ];
  for (const statement of refused) {
    const reason = unsafeReason(`${statement}\n${component}`);
    assert(reason !== null, `${statement} was allowed`);
  }
  // What a component file ordinarily holds is allowed.
  const allowed = [
    'import { useState } from "react";',
    'import type { Props } from "./props.ts";',
    "type Row = { id: string };",
    "interface Box { a: number }",
    "function helper(a: number): number { return a; }",
    "const Inner = () => <i />;",
    "const Other = async (x: number) => x;",
    "const Memo = memo(function Memo() { return <i />; });",
    "const Forwarded = React.forwardRef<HTMLDivElement, {}>((props, ref) => <i ref={ref} />);",
    "export const Wrapped = inScreen(Panel);",
    'export const LIMIT = 10;\nexport const NAME = "a";\nconst RE = /^a$/;',
    "const SIZES = { a: 1, b: 2 } as const;",
    "const FROZEN = Object.freeze({ a: 1 });",
    "const ALIAS = LIMIT;",
    '"use client";',
    "// a comment\n/** doc */",
  ];
  for (const statement of allowed) {
    assertEquals(unsafeReason(`${statement}\n${component}`), null, statement);
  }
  // A statement hidden after a block comment on the same line is still read.
  assertStringIncludes(
    unsafeReason(`/* hide */ registry.add(Panel);\n${component}`) ?? "",
    "runs code",
  );
});

Deno.test("hot source: the build epilogue registers the file, its components and its imports", () => {
  const source =
    `import { useState } from "react";\nexport function Counter() { useState(0); return null; }\n`;
  const text = registrationEpilogue("packages/a/src/c.tsx", source, "./c.tsx");
  assertStringIncludes(text, 'import * as __hotSelf from "./c.tsx"');
  assertStringIncludes(text, 'import * as __hotDep0 from "react"');
  assertStringIncludes(text, 'notoriousHot?.register("packages/a/src/c.tsx"');
  assertStringIncludes(text, '"Counter": typeof Counter === "undefined" ? undefined : Counter');
  assertStringIncludes(text, '"react": __hotDep0');
  assertStringIncludes(text, '"Counter":"useState"');
});

Deno.test("hot source: a hostile specifier cannot leave its string in the epilogue", () => {
  const source = `import x from "./a\\".js";\nexport function Panel() { return null; }\n`;
  const text = registrationEpilogue("k", source, "./p.tsx");
  assert(!text.includes('"./a".js"'));
  assertStringIncludes(patchEpilogue(source), "__notoriousHotModule");
});

Deno.test("hot source: a patch's imports are read from the page, all four spellings", () => {
  // A module using each import spelling: default, named with alias, namespace, side effect.
  const code = `import { jsx } from "react/jsx-runtime";
import React, { useState, useMemo as memo } from "react";
import * as Everything from "./everything.ts";
import {
  a,
  b as c
} from "./many.ts";
import "./side.css";
import Only from "./only.ts";

${EXPORT} function X() {}
`;
  const out = readImportsFromPage(code, "k");
  assertStringIncludes(
    out,
    'const { jsx } = globalThis.notoriousHot.dependency("k", "react/jsx-runtime");',
  );
  assertStringIncludes(out, "const { default: React, useState, useMemo: memo } =");
  assertStringIncludes(
    out,
    'const Everything = globalThis.notoriousHot.dependency("k", "./everything.ts");',
  );
  assertStringIncludes(out, "const { a, b: c } =");
  assertStringIncludes(out, "const { default: Only } =");
  assert(!out.includes("side.css"));
  assert(!/^import /m.test(out));
  assertStringIncludes(out, "export function X() {}");
});

Deno.test("hot source: a file that exports values is patched only when none of them was lost or changed", () => {
  const helper = "export function helper() { return 1; }\n";
  const panel = "export function Panel() { return <b />; }\n";
  const before = `${helper}${panel}`;
  // Components and non-exported values change freely when nothing plain is exported.
  assertEquals(plainValueRefusal(`const A = 1;\n${panel}`, `const A = 2;\n${panel}`), null);
  assertEquals(plainValueRefusal(undefined, panel), null);
  // With an exported value, the same text (re-indented too) is fine and a change is not.
  assertEquals(
    plainValueRefusal(before, `export function helper() {\n  return 1;\n}\n${panel}`),
    null,
  );
  assertEquals(
    plainValueRefusal(before, `export function helper() { return 2; }\n${panel}`) !== null,
    true,
  );
  assertEquals(plainValueRefusal(before, panel) !== null, true);
  assertEquals(plainValueRefusal(undefined, before) !== null, true);
  // A component changing is the point of the patch; a value the file gained is not held by anyone.
  assertEquals(
    plainValueRefusal(before, `${helper}export function Panel() { return <i />; }\n`),
    null,
  );
  assertEquals(plainValueRefusal(before, `${before}export const extra = 3;\n`), null);
  // A hostile block that looks like a value inside a string does not count.
  assertEquals(plainValueRefusal(panel, `${panel}// export function fake() {}\n`), null);
});
