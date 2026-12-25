/**
 * The `nui-parts` rule (#4171, ADR-0686): the app, the plugins and the canvas make no control or
 * floating surface of their own. A plain control is found as a tag and as a `createElement`
 * call, the floating material by its class name in a string, never in a comment; the UI package,
 * tests and stories are not read; and the listed ones may stay or shrink and may not grow.
 * Ordinary, boundary and hostile values.
 */
import { assert, assertEquals } from "@std/assert";
import { dirname, join } from "@std/path";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  checkHandMade,
  findHandMade,
  HAND_MADE_LIST,
  nuiPartsAreChecked,
  staleHandMade,
} from "../style/handMade.ts";
import { KIT_SHEET } from "../style/controlStates.ts";
import { checkRepository, readHandMade, REPOSITORY_ROOT } from "../style/main.ts";

const PLUGIN_FILE = "packages/plugin-layers/src/layersPanel.tsx";

Deno.test("nuiPartsAreChecked: shipped code of the app, the plugins and the canvas only", () => {
  // Shipped source outside the UI package is read.
  for (
    const path of [
      "packages/app/src/toolbarCells.tsx",
      "packages/app/src/fileDialog.ts",
      "packages/canvas/src/scene.ts",
      PLUGIN_FILE,
    ]
  ) {
    assert(nuiPartsAreChecked(path), path);
  }
  for (
    const path of [
      "packages/ui/src/parts/dockedPanel.tsx",
      "packages/ui/src/react/components.tsx",
      "packages/app/tests/findBar.test.tsx",
      "packages/app/stories/dockedPanels.stories.tsx",
      "packages/plugin-layers/src/layersPanel.test.tsx",
      "storybook/harness/dockedPanelPlays.ts",
      "packages/app/src/board.css",
    ]
  ) {
    assert(!nuiPartsAreChecked(path), path);
  }
  // A path that is no path of the repository is never read.
  for (const odd of [...PROTOTYPE_WORDS, ...TEXT_EDGES, ...PATH_ESCAPES]) {
    assert(!nuiPartsAreChecked(odd), odd);
  }
});

Deno.test("findHandMade: each plain control tag is found on its line, and a part is not", () => {
  const source = [
    "const row = (",
    '  <button type="button">Go</button>',
    "  <input />",
    "  <select>",
    "  <textarea></textarea>",
    "  <Nui.Button />",
    "  <Button><inputs /><buttonRow /></Button>",
    ");",
  ].join("\n");
  assertEquals(findHandMade("a.tsx", source), { controls: [2, 3, 4, 5], surfaces: [] });
});

Deno.test("findHandMade: boundary: a tag that ends its line, and two on one line", () => {
  assertEquals(findHandMade("a.tsx", '  <button\n    type="button"\n  />').controls, [1]);
  assertEquals(findHandMade("a.tsx", "<input /><input />").controls, [1, 1]);
});

Deno.test("findHandMade: a control made by createElement is found, with any quote", () => {
  const source = [
    'const picker = document.createElement("input");',
    "const other = createElement( 'button', null);",
    "const third = React.createElement(`select`);",
    'const fine = document.createElement("div");',
    "const part = createElement(Button);",
  ].join("\n");
  assertEquals(findHandMade("a.ts", source).controls, [1, 2, 3]);
});

Deno.test("findHandMade: a call written over several lines is found on the line it starts", () => {
  // The shape `deno fmt` gives a call too long for one line.
  const long = [
    "export const plainButton = createElement(",
    '  "button",',
    '  { type: "button", className: "layers-add" },',
    '  "Add a new layer to this board",',
    ");",
    'const fine = createElement(\n  "div",\n  { title: "button" },\n);',
    'const noted = createElement(\n  // The name of the tag.\n  "select",\n);',
  ].join("\n");
  for (const path of ["a.ts", "a.tsx"]) {
    assertEquals(findHandMade(path, long).controls, [1, 10], path);
  }
  // Tags and calls are told in the order of the file, so the one named is the one past the count.
  const mixed = 'createElement(\n  "button",\n);\n<input />;\ncreateElement("select");';
  assertEquals(findHandMade("a.tsx", mixed).controls, [1, 4, 5]);
});

Deno.test("findHandMade: a call with type arguments is found, however they nest", () => {
  for (
    const types of [
      "<object>",
      "<Props<string>>",
      "<{ press: () => void; name: string }>",
      "<\n  Props,\n  Element\n>",
    ]
  ) {
    for (const path of ["a.ts", "a.tsx"]) {
      assertEquals(findHandMade(path, `createElement${types}("button", {});`).controls, [1], types);
      assertEquals(findHandMade(path, `createElement${types}("div", "button");`).controls, []);
    }
  }
  // Type arguments that never close are no call.
  assertEquals(findHandMade("a.ts", 'createElement<object("button")').controls, []);
  assertEquals(findHandMade("a.ts", "createElement<").controls, []);
});

Deno.test("findHandMade: a control after the end of a comment on its line is found", () => {
  for (
    const source of [
      '/* A plain button. */ createElement("button");',
      '/*\n * A plain <input />.\n */ createElement("button");',
      '/** One. */ /* Two. */ createElement("button");',
      'draw( /* A plain\n * <input /> */ createElement("button"));',
      '/* One.\n */ /* Two.\n */ createElement("button");',
    ]
  ) {
    const line = source.split("\n").length;
    for (const path of ["a.ts", "a.tsx"]) {
      assertEquals(findHandMade(path, source).controls, [line], `${path}: ${source}`);
    }
  }
  assertEquals(findHandMade("a.tsx", "/*\n */ <button />").controls, [2]);
  assertEquals(findHandMade("a.tsx", "{/* A plain\n  <button> stood here. */}").controls, []);
  assertEquals(findHandMade("a.tsx", '<b title="image/*" />\n<button />').controls, [2]);
});

Deno.test("findHandMade: in a .ts file a comparison is no tag, and a tag in a string is one", () => {
  for (const code of ["if (a <input ) go();", "const less = a <select\n  && b;"]) {
    assertEquals(findHandMade("a.ts", code).controls, [], code);
  }
  assertEquals(findHandMade("a.ts", "const page = '<button type=\"button\">';").controls, [1]);
  assertEquals(findHandMade("a.ts", "const page = `\n<input>${a <input }`;").controls, [2]);
  // A character of two code units before the tag moves nothing.
  const wide = "const page = '\u{1f600}'; if (a <input ) page = '<input>';";
  assertEquals(findHandMade("a.ts", wide).controls, [1]);
});

Deno.test("findHandMade: the floating material is found in a string and a template, never in a comment", () => {
  const source = [
    "// The island takes nui-float from the kit.",
    "/** A plain <button> stood here once. */",
    'export const LOOK = "nui-float rounded";',
    "export const OTHER = `absolute nui-float ${place}`;",
    "const name = 1; // nui-float <input />",
  ].join("\n");
  assertEquals(findHandMade("a.ts", source), { controls: [], surfaces: [3, 4] });
  const jsx = ["// nui-float", '<div className="nui-float" />'].join("\n");
  assertEquals(findHandMade("a.tsx", jsx), { controls: [], surfaces: [2] });
});

Deno.test("findHandMade: boundary: a longer class name is another name", () => {
  for (
    const other of ["nui-floating", "nui-float-ring", "my-nui-float", "nui-floatx", "xnui-float"]
  ) {
    assertEquals(findHandMade("a.ts", `const look = "${other}";`).surfaces, [], other);
  }
});

Deno.test("findHandMade: hostile: a look-alike letter hides nothing, and odd text finds nothing", () => {
  // A Cyrillic "o" in the class name is read as the Latin letter.
  assertEquals(findHandMade("a.ts", 'const look = "nui-fl\u043eat";').surfaces, [1]);
  // So it is in a tag and in a call.
  assertEquals(findHandMade("a.ts", 'const page = "<butt\u043en>";').controls, [1]);
  assertEquals(findHandMade("a.tsx", 'createElement(\n  "butt\u043en",\n);').controls, [1]);
  for (const odd of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    assertEquals(findHandMade("a.tsx", odd), { controls: [], surfaces: [] }, odd);
  }
});

Deno.test("Someone makes a control by hand", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-hand-made-" });
  try {
    // Given a change that adds a plain button to a plugin.
    await Deno.mkdir(join(root, "packages/plugin-layers/src"), { recursive: true });
    await Deno.writeTextFile(
      join(root, PLUGIN_FILE),
      'export const Row = () => <button type="button">Hide</button>;\n',
    );
    // The style check reads the kit's sheet too, and refuses a repository without one.
    await Deno.mkdir(join(root, dirname(KIT_SHEET)), { recursive: true });
    await Deno.copyFile(join(REPOSITORY_ROOT, KIT_SHEET), join(root, KIT_SHEET));
    // When the style check runs.
    const found = (await checkRepository(root)).filter((one) => one.rule === "nui-parts");
    // Then it is refused, and the message names the Nui part to use or how to add one.
    assertEquals(found.length, 1);
    assertEquals([found[0]?.path, found[0]?.line], [PLUGIN_FILE, 1]);
    assertEquals(found[0]?.severity, undefined);
    const message = found[0]?.message ?? "";
    assert(message.includes("use a Nui part"), message);
    assert(message.includes("add one in packages/ui/src/parts"), message);
    assert(message.includes("docs/contributing/ui-components.md"), message);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("checkHandMade: a file with none passes, and each unlisted one is named on its line", () => {
  assertEquals(checkHandMade("a.tsx", "<Nui.Button />", {}), []);
  const found = checkHandMade("a.tsx", '<input />\n<div className="nui-float" />', {});
  assertEquals(found.map((one) => one.line), [1, 2]);
  assert(found[0]?.message.includes("hand-made control"));
  assert(found[1]?.message.includes("hand-made floating surface"));
});

Deno.test("checkHandMade: a listed file may hold its count, may not hold more, and must lower a count it is under", () => {
  const listed = { "a.tsx": { controls: 2, surfaces: 1 } };
  const held = '<input />\n<input />\n<div className="nui-float" />';
  assertEquals(checkHandMade("a.tsx", held, listed), []);
  const grew = checkHandMade("a.tsx", `${held}\n<button />`, listed);
  assertEquals(grew.length, 1);
  assertEquals(grew[0]?.line, 4);
  assert(grew[0]?.message.includes("the list only shrinks"));
  // One kind may not be traded for the other.
  const traded = checkHandMade("a.tsx", '<input />\n"nui-float nui-float"', listed);
  assertEquals(traded.length, 2);
  const fewer = checkHandMade("a.tsx", '<input />\n<div className="nui-float" />', listed);
  assertEquals(fewer.length, 1);
  assert(fewer[0]?.message.includes("lower its count"));
  const none = checkHandMade("a.tsx", "<Nui.Button />", listed);
  assertEquals(none.length, 1);
  assert(none[0]?.message.includes("take it off"));
});

Deno.test("checkHandMade: hostile: a prototype name is no listed file", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(checkHandMade(word, "<button />", {}).length, 1, word);
  }
});

Deno.test("staleHandMade: a listed file that is gone is named", () => {
  const count = { controls: 1, surfaces: 0 };
  const found = staleHandMade({ "gone.tsx": count, "here.tsx": count }, new Set(["here.tsx"]));
  assertEquals(found.length, 1);
  assertEquals(found[0]?.path, HAND_MADE_LIST);
  assert(found[0]?.message.includes("gone.tsx"));
});

Deno.test("readHandMade: hostile: a list that is missing, is not JSON or is another shape lists nothing", async () => {
  const folder = await Deno.makeTempDir();
  try {
    // No list at all.
    assertEquals(await readHandMade(folder), {});
    await Deno.mkdir(join(folder, "tools/style"), { recursive: true });
    // A list of another shape: wrong counts, a missing or an extra key, a prototype word.
    for (
      const text of [
        "not json",
        "[]",
        '{"a.tsx": 3}',
        '{"a.tsx": {"controls": -1, "surfaces": 0}}',
        '{"a.tsx": {"controls": 1.5, "surfaces": 0}}',
        '{"a.tsx": {"controls": 1}}',
        '{"a.tsx": {"controls": 1, "surfaces": 0, "more": 1}}',
        '{"__proto__": {"controls": 1, "surfaces": 0}}',
      ]
    ) {
      await Deno.writeTextFile(join(folder, HAND_MADE_LIST), text);
      assertEquals(await readHandMade(folder), {}, text);
    }
    // A list of the right shape is read as written.
    await Deno.writeTextFile(join(folder, HAND_MADE_LIST), '{"a.tsx":{"controls":1,"surfaces":0}}');
    assertEquals(await readHandMade(folder), { "a.tsx": { controls: 1, surfaces: 0 } });
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("the repository: every listed file holds exactly its listed counts, and none is in the UI package", async () => {
  const listed = await readHandMade(REPOSITORY_ROOT);
  assert(Object.keys(listed).length > 0, "the list was not read");
  for (const [path, count] of Object.entries(listed)) {
    assert(nuiPartsAreChecked(path), `${path} is listed and not read`);
    const found = findHandMade(path, await Deno.readTextFile(join(REPOSITORY_ROOT, path)));
    assertEquals(
      { controls: found.controls.length, surfaces: found.surfaces.length },
      count,
      path,
    );
  }
});

Deno.test("the repository: no hand-made control or floating surface is missing from the list and none was added", async () => {
  const found = (await checkRepository(REPOSITORY_ROOT)).filter((one) => one.rule === "nui-parts");
  assertEquals(found, []);
});
