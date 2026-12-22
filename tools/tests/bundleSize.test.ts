import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import * as state from "@codemirror/state";
import { HANDOFF_KEY } from "../../packages/app/src/codemirror/secondScriptLoader.ts";
import { LAZY_MESSAGES } from "../../packages/app/src/messages/lazy.ts";
import { PLUGIN_WORDS } from "../../apps/desktop/plugins/words.ts";
import {
  budgetProblems,
  chainProblems,
  cjkFontBytes,
  compileProblems,
  contentProblems,
  fontBytes,
  inlineFontBytes,
  lazyMessagesBytes,
  runProblems,
  runSecondScript,
  scriptFontBytes,
  UNSWAPPED,
  VIEW_MARKERS,
  wasmCompiles,
  wasmRequests,
  writtenProblems,
} from "../bundleSize.ts";
import { firstScriptChains } from "../firstScriptGraph.ts";
import { join, toFileUrl } from "@std/path";
import { appPageCsp, scriptHash } from "../../apps/desktop/ui/appPage.ts";
import {
  bundleScripts,
  firstBundleImportMap,
  SHARED_PACKAGE,
  SHARED_SCREEN_PACKAGES,
  wrapSecondScript,
} from "../bundlePage.ts";

Deno.test("sizes: a script with no size (nothing written) is a problem, never a pass", () => {
  // Any size of a written script is information, never a budget (ADR-0327).
  assertEquals(writtenProblems({ first: 3_650_000, second: 276_484 }), []);
  assertEquals(writtenProblems({ first: 30_000_000, second: 1 }), []);
  for (
    const size of [
      0,
      -1,
      ...NUMERIC_EDGES.filter((edge) => !(edge > 0 && Number.isFinite(edge))),
    ]
  ) {
    assertEquals(writtenProblems({ first: size, second: 276_484 }).length, 1, String(size));
    assertEquals(writtenProblems({ first: 2_773_060, second: size }).length, 1, String(size));
  }
});

Deno.test("budget: the typeface files are held to app.fonts.size, and the real files meet it", async () => {
  const file: unknown = JSON.parse(
    await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
  );
  const bytes = await fontBytes();
  assert(bytes > 500_000, `the files are found and counted: ${bytes}`);
  assertEquals(budgetProblems(file, bytes), []);
  assertEquals(budgetProblems(file, 950_000), []);
  assertEquals(budgetProblems(file, 950_001).length, 1);
  // Nothing measured is a problem, never a pass.
  assertEquals(budgetProblems(file, Number.NaN).length, 1);
});

Deno.test("budget: the CJK slice files are held to app.fonts.cjk.size and the slice to app.fonts.cjk.slice.size, apart from the page", async () => {
  const file: unknown = JSON.parse(
    await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
  );
  const sizes = await cjkFontBytes();
  assert(sizes.total > 10_000_000, `the files are found and counted: ${sizes.total}`);
  assert(sizes.largest > 10_000 && sizes.largest < 200_000, `${sizes.largest}`);
  assertEquals(budgetProblems(file, undefined, sizes), []);
  assertEquals(budgetProblems(file, undefined, { total: 18_500_000, largest: 1 }), []);
  assertEquals(
    budgetProblems(file, undefined, { total: 18_500_001, largest: 1 }).length,
    1,
  );
  assertEquals(
    budgetProblems(file, undefined, { total: 1, largest: 120_001 }).length,
    1,
  );
  // Nothing measured is a problem, never a pass.
  assertEquals(
    budgetProblems(file, undefined, { total: Number.NaN, largest: Number.NaN }).length,
    2,
  );
  // The page's scripts have no budget at all (ADR-0327): the file holds none for them.
  assertFalse(JSON.stringify(file).includes("app.first-script.size"));
  const missing = await cjkFontBytes(new URL("file:///nowhere-at-all/cjk/"));
  assert(Number.isNaN(missing.total) && Number.isNaN(missing.largest));
});

Deno.test("budget: the canvas and script faces' slices are held to app.fonts.scripts.size and the largest to app.fonts.scripts.slice.size (ADR-0415)", async () => {
  const file: unknown = JSON.parse(
    await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
  );
  const sizes = await scriptFontBytes();
  assert(sizes.total > 2_000_000 && sizes.total < 2_500_000, `${sizes.total}`);
  assert(sizes.largest > 150_000 && sizes.largest < 210_000, `${sizes.largest}`);
  const none = undefined;
  assertEquals(budgetProblems(file, none, none, none, sizes), []);
  assertEquals(budgetProblems(file, none, none, none, { total: 2_500_000, largest: 210_000 }), []);
  assertEquals(budgetProblems(file, none, none, none, { total: 2_500_001, largest: 1 }).length, 1);
  assertEquals(budgetProblems(file, none, none, none, { total: 1, largest: 210_001 }).length, 1);
  const nothing = { total: Number.NaN, largest: Number.NaN };
  assertEquals(budgetProblems(file, none, none, none, nothing).length, 2, "never a pass");
  // The CJK budget counts the CJK scripts alone, as before the script faces joined the manifest.
  const cjk = await cjkFontBytes();
  assert(cjk.total + sizes.total > 19_000_000 && cjk.total < 18_500_000, `${cjk.total}`);
  const missing = await scriptFontBytes(new URL("file:///nowhere-at-all/cjk/"));
  assert(Number.isNaN(missing.total) && Number.isNaN(missing.largest));
});

Deno.test("wasmRequests: names each WebAssembly file a script asks for once, and nothing else", () => {
  assertEquals(wasmRequests(""), []);
  assertEquals(wasmRequests('fetch(new URL("loro_wasm_bg.wasm",import.meta.url))'), [
    "loro_wasm_bg.wasm",
  ]);
  assertEquals(wasmRequests('"a.wasm";"a.wasm";"b-c.wasm"'), ["a.wasm", "b-c.wasm"]);
  // Hostile: a word that only starts like one, and script-shaped text, are no file.
  assertEquals(wasmRequests("wasmBindings; x.wasmer; </script><script>"), []);
  for (const word of PROTOTYPE_WORDS) assertEquals(wasmRequests(word), []);
});

Deno.test("wasmCompiles and compileProblems: a start of WebAssembly needs the policy's word", () => {
  const inline =
    "WebAssembly.instantiate(bytes,{});WebAssembly . compile(b);new WebAssembly.Module(b)";
  assertEquals(wasmCompiles(inline), [
    "WebAssembly.instantiate",
    "WebAssembly.compile",
    "WebAssembly.Module",
  ]);
  assertEquals(
    wasmCompiles("WebAssembly.instantiateStreaming(r);WebAssembly.compileStreaming(r)"),
    [
      "WebAssembly.instantiateStreaming",
      "WebAssembly.compileStreaming",
    ],
  );
  assertEquals(wasmCompiles(""), []);
  assertEquals(wasmCompiles("WebAssemblyFoo.compile(); x.WebAssemblyModule"), []);
  const plain = "default-src 'none'; script-src 'sha256-a'";
  assertEquals(compileProblems(inline, plain).length, 3);
  assertEquals(compileProblems(inline, `${plain} 'wasm-unsafe-eval'`), []);
  assertEquals(compileProblems("1 + 1;", plain), []);
  // Hostile: 'unsafe-eval' is never allowed, with or without WebAssembly in the script.
  assertEquals(compileProblems("1;", `${plain} 'unsafe-eval'`).length, 1);
  assertEquals(compileProblems(inline, `${plain} 'unsafe-eval' 'wasm-unsafe-eval'`).length, 1);
  for (const word of PROTOTYPE_WORDS) assertEquals(compileProblems(word, word), []);
});

Deno.test("wrap: the second script is a function that answers require with the state package only", () => {
  const wrapped = wrapSecondScript("globalThis.__result = [require('@codemirror/state')];");
  const scope: Record<string, unknown> = {};
  Reflect.set(globalThis, HANDOFF_KEY, { state });
  try {
    new Function(wrapped.replace("globalThis.__result", "globalThis.__wrapped"))();
    assertEquals(Reflect.get(globalThis, "__wrapped"), [state]);
  } finally {
    Reflect.deleteProperty(globalThis, HANDOFF_KEY);
    Reflect.deleteProperty(globalThis, "__wrapped");
  }
  assertEquals(scope, {});
  assertEquals(SHARED_PACKAGE, "@codemirror/state");
});

Deno.test("wrap: React, its JSX runtime and the kit are answered from the slot by their own names only", () => {
  const shared = {
    react: { one: 1 },
    "react/jsx-runtime": { two: 2 },
    "@notorious/ui/kit": { three: 3 },
  };
  assertEquals(SHARED_SCREEN_PACKAGES, ["react", "react/jsx-runtime", "@notorious/ui/kit"]);
  const asked = (name: string) =>
    wrapSecondScript(`globalThis.__wrapped = require(${JSON.stringify(name)});`);
  Reflect.set(globalThis, HANDOFF_KEY, { state, shared });
  try {
    for (const name of SHARED_SCREEN_PACKAGES) {
      new Function(asked(name))();
      assertEquals(Reflect.get(globalThis, "__wrapped"), Reflect.get(shared, name), name);
    }
    // A name the slot's object answers only through its prototype is refused.
    for (const name of ["toString", "constructor", "hasOwnProperty", "react/../kit", "React"]) {
      assert(throws(() => new Function(asked(name))()), name);
    }
  } finally {
    Reflect.deleteProperty(globalThis, HANDOFF_KEY);
    Reflect.deleteProperty(globalThis, "__wrapped");
  }
  // A slot with no shared packages answers none of them.
  Reflect.set(globalThis, HANDOFF_KEY, { state });
  try {
    assert(throws(() => new Function(asked("react"))()));
  } finally {
    Reflect.deleteProperty(globalThis, HANDOFF_KEY);
  }
});

Deno.test("wrap: anything but the state package, or a missing slot, throws and names the request", () => {
  const ask = (name: string) => wrapSecondScript(`require(${JSON.stringify(name)});`);
  Reflect.set(globalThis, HANDOFF_KEY, { state });
  try {
    for (const name of ["@codemirror/view", "fs", "../x", "", ...PROTOTYPE_WORDS]) {
      let thrown: unknown;
      try {
        new Function(ask(name))();
      } catch (error) {
        thrown = error;
      }
      assert(thrown instanceof Error, name);
      assertStringIncludes(thrown.message, "the second script asked for");
    }
  } finally {
    Reflect.deleteProperty(globalThis, HANDOFF_KEY);
  }
  // Without the slot even the state package is refused: a script run outside a load gets nothing.
  assertFalse(Reflect.has(globalThis, HANDOFF_KEY));
  assert(throws(() => new Function(ask("@codemirror/state"))()));
});

/**
 * Whether `run` throws.
 */
function throws(run: () => unknown): boolean {
  try {
    run();
    return false;
  } catch {
    return true;
  }
}

Deno.test("wrap: a bundle with an import or an export is not a plain script, and is refused", () => {
  for (const bundle of ['import x from "y";', "export const a = 1;", "(()=>{})();\nexport {};"]) {
    assert(throws(() => wrapSecondScript(bundle)), bundle);
  }
  assertEquals(wrapSecondScript("// ends in a comment").includes("// ends in a comment\n})"), true);
});

Deno.test("the first bundle's import map swaps the direct sources for the scripted ones and names Loro for the page, and nothing else", () => {
  const map: unknown = JSON.parse(firstBundleImportMap());
  assert(typeof map === "object" && map !== null);
  const imports: unknown = Reflect.get(map, "imports");
  assert(typeof imports === "object" && imports !== null);
  const swaps = Object.entries(imports).filter(([from]) => from.startsWith("file:")).map((
    [from, to],
  ) => [
    from.slice(from.indexOf("/packages/")),
    String(to).slice(String(to).indexOf("/packages/")),
  ]);
  assertEquals(swaps, [
    ["/packages/app/src/codemirror/source.ts", "/packages/app/src/codemirror/scriptedSource.ts"],
    [
      "/packages/app/src/messages/lazySource.ts",
      "/packages/app/src/messages/scriptedLazySource.ts",
    ],
    ["/packages/validation/src/jsonSchema.ts", "/packages/validation/src/pageJsonSchema.ts"],
    ["/packages/model/src/blocks/layoutRun.ts", "/packages/model/src/blocks/pageLayoutRun.ts"],
    ["/packages/model/src/loroWasm.ts", "/packages/model/src/pageLoro.ts"],
  ]);
  // The bundle's map replaces the workspace's, so Loro's two bare names are in it: without them
  // `loro-crdt` reaches the bundler build that asks for `loro_wasm_bg.wasm` (#1863).
  const names = Object.entries(imports).filter(([from]) => !from.startsWith("file:"));
  assertEquals(names.length, 1);
  assert(String(Reflect.get(imports, "loro-crdt")).endsWith("/packages/model/src/pageLoro.ts"));
});

const HANDOFF = "globalThis[Symbol.for('notorious.codemirror.handoff')].result = ";

/**
 * The plugins' words as the second script hands them back, by plugin (ADR-0401).
 */
const PLUGIN_WORDS_TEXT = JSON.stringify(
  Object.fromEntries(PLUGIN_WORDS.map((slice) => [slice.plugin, slice.english])),
);

/**
 * The libraries and the editor parts as a script's text writes them, for the loader's shape check.
 */
const LIBRARIES = "view: { EditorView: class {} }, commands: { history() {} }, " +
  "parts: { hiddenCharacterMarkers() {}, noteSuggestions() {} }, " +
  "screens: { CrashScreen() {}, CrashDetails() {}, CrashReports() {}, RecoveryBanner() {}, " +
  "RegionCard() {}, RecoveredNotice() {}, startPageWatch() {}, sessionKeptStore() {} }";

Deno.test("run: a second script that hands back the libraries and the messages passes, and the slot is closed", () => {
  const host = `${HANDOFF}{ ${LIBRARIES}, ` +
    `messages: ${JSON.stringify(LAZY_MESSAGES)}, pluginWords: ${PLUGIN_WORDS_TEXT} };`;
  assertEquals(runProblems(host, globalThis, state), []);
  assertFalse(Reflect.has(globalThis, HANDOFF_KEY), "the slot is closed");
});

Deno.test("run: a second script that leaves out a plugin's words, or part of them, is reported (ADR-0401)", () => {
  const messages = JSON.stringify(LAZY_MESSAGES);
  const [first] = PLUGIN_WORDS;
  assert(first !== undefined);
  const [id] = Object.keys(first.english);
  const half = JSON.stringify({
    ...Object.fromEntries(PLUGIN_WORDS.map((slice) => [slice.plugin, slice.english])),
    [first.plugin]: { [id ?? ""]: "kept" },
  });
  const leftOut = Object.keys(first.english).length > 1 ? [half] : [];
  for (const words of ["undefined", "{}", "null", "[]", '{ "__proto__": {} }', ...leftOut]) {
    const problems = runProblems(
      `${HANDOFF}{ ${LIBRARIES}, messages: ${messages}, pluginWords: ${words} };`,
      globalThis,
      state,
    );
    assertEquals(problems.length, 1, words);
    assertStringIncludes(problems[0] ?? "", `plugin ${first.plugin}`);
  }
});

Deno.test("run: a second script that leaves out a slice, or part of one, is reported (ADR-0275)", () => {
  const libraries = LIBRARIES;
  const half = JSON.stringify({ settings: { "settings.title": "Settings" } });
  for (const messages of ["undefined", "{}", "null", "[]", half, '{ settings: "text" }']) {
    const problems = runProblems(
      `${HANDOFF}{ ${libraries}, messages: ${messages}, pluginWords: ${PLUGIN_WORDS_TEXT} };`,
      globalThis,
      state,
    );
    assertEquals(problems.length, 1, messages);
    assertStringIncludes(problems[0] ?? "", "settings");
  }
});

Deno.test("run: a second script without the crash screens, or with one that is not a function, is reported", () => {
  const editors = "view: { EditorView: class {} }, commands: { history() {} }, " +
    "parts: { hiddenCharacterMarkers() {}, noteSuggestions() {} }";
  const messages = JSON.stringify(LAZY_MESSAGES);
  for (
    const screens of [
      "",
      "screens: {},",
      "screens: { CrashScreen() {}, CrashDetails: 1 },",
      "screens: { CrashScreen() {}, CrashDetails() {} },",
    ]
  ) {
    const problems = runProblems(
      `${HANDOFF}{ ${editors}, ${screens} messages: ${messages}, pluginWords: ${PLUGIN_WORDS_TEXT} };`,
      globalThis,
      state,
    );
    assertEquals(problems.length, 1, screens);
    assertStringIncludes(problems[0] ?? "", "crash screen");
  }
});

Deno.test("run: a script that throws, hands back nothing or hands back the wrong thing is reported", () => {
  const cases: Record<string, string> = {
    "threw when run": "throw new Error('boom');",
    "handed back no editor": "1 + 1;",
    "handed back no editor ": "globalThis[Symbol.for('notorious.codemirror.handoff')].result = {};",
  };
  for (const [expected, text] of Object.entries(cases)) {
    const problems = runProblems(text, globalThis, state);
    assertEquals(problems.length, 1, text);
    assertStringIncludes(problems[0] ?? "", expected.trim());
    assertFalse(Reflect.has(globalThis, HANDOFF_KEY), "the slot is closed after a failure");
  }
  assertFalse(runSecondScript("0;", globalThis, state));
  assertEquals(runProblems("throw 'text, not an Error';", globalThis, state).length, 1);
});

Deno.test("run: running a hostile script leaves Object.prototype alone", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      runProblems(`void ${JSON.stringify(word)};`, globalThis, state);
    }
  });
});

Deno.test("the built scripts, when bundled, hold the split's promise and the second one runs", async () => {
  // The scripts under apps/desktop/ui/generated are not read here: they are not in git, so a run
  // finds whatever an earlier build left. A stale second script (built before the messages moved
  // into it, so some 60,000 bytes smaller) failed the size floor in a full verify although the
  // current sources build 276,632 bytes without the messages. The test builds both scripts into
  // a folder of its own and judges what it just built.
  const folder = await Deno.makeTempDir({ prefix: "notorious-bundle-size-" });
  try {
    const firstPath = join(folder, "page.js");
    const secondPath = join(folder, "page.second.js");
    await bundleScripts(firstPath, secondPath);
    const firstText = await Deno.readTextFile(firstPath);
    const secondText = await Deno.readTextFile(secondPath);
    const first = new TextEncoder().encode(firstText).length;
    const second = new TextEncoder().encode(secondText).length;
    assertEquals(contentProblems({ first: firstText, second: secondText }), []);
    // Neither script asks for a WebAssembly file: neither the app nor page:dev serves one.
    assertEquals(wasmRequests(firstText), [], "the first script asks for a file nothing serves");
    assertEquals(wasmRequests(secondText), [], "the second script asks for a file nothing serves");
    // And neither compiles WebAssembly the page's policy would refuse (ADR-0507, the packaged
    // app's crash screen at 0.27.0): the page's real policy is read with the two scripts' hashes.
    const policy = appPageCsp(await scriptHash(firstText), await scriptHash(secondText));
    assertEquals(
      compileProblems(firstText, policy),
      [],
      "the first script under the page's policy",
    );
    assertEquals(
      compileProblems(secondText, policy),
      [],
      "the second script under the page's policy",
    );
    // Both scripts are written; their sizes are information, not a budget (ADR-0327).
    assertEquals(writtenProblems({ first, second }), []);
    assertEquals(runProblems(secondText, globalThis, state), []);
    // And no import of the first script's graph reaches anything of the second.
    assertEquals(await firstScriptChains(), []);
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test({
  name:
    "the first script leaves CodeMirror's view out when the repository is reached by a spelling in other cases (#1174)",
  // Only Windows reaches one folder by spellings that differ in case.
  ignore: Deno.build.os !== "windows",
  fn: async () => {
    const folder = await Deno.makeTempDir({ prefix: "notorious-bundle-spelling-" });
    try {
      const root = Deno.realPathSync(new URL("../../", import.meta.url));
      const lower = root.toLowerCase();
      const firstPath = join(folder, "page.js");
      const secondPath = join(folder, "page.second.js");
      // The bundle runs from the folder spelled in lower case, and so names itself that way, as
      // a terminal opened on `d:\source\notorious` did when the gate failed with the view inside.
      const code = `import { bundleScripts } from ${
        JSON.stringify(
          toFileUrl(join(lower, "tools", "bundlePage.ts")).href,
        )
      };\nawait bundleScripts(${JSON.stringify(firstPath)}, ${JSON.stringify(secondPath)});`;
      const output = await new Deno.Command(Deno.execPath(), {
        args: ["eval", "--ext=ts", code],
        cwd: lower,
        stdout: "null",
        stderr: "piped",
      }).output();
      assert(output.success, new TextDecoder().decode(output.stderr));
      const firstText = await Deno.readTextFile(firstPath);
      const secondText = await Deno.readTextFile(secondPath);
      assertEquals(contentProblems({ first: firstText, second: secondText }), []);
      // The JSON Schema writer is swapped out too, which a workspace path spelled the other way
      // had kept in (about 13,700 bytes).
      assertFalse(firstText.includes("json-schema.org"), "the JSON Schema writer stayed in");
    } finally {
      await Deno.remove(folder, { recursive: true });
    }
  },
});

Deno.test("chains: a first script that holds the view with no import reaching it is said to have missed the import map (#1174)", () => {
  const holds = contentProblems({ first: VIEW_MARKERS.join(" "), second: VIEW_MARKERS.join(" ") });
  assertEquals(chainProblems(holds, []), [...holds, UNSWAPPED]);
  // With a chain, the chain is the explanation, and it is named instead.
  const chain = "the first script reaches @codemirror/view: packages/app/src/main.tsx -> view";
  assertEquals(chainProblems(holds, [chain]), [...holds, chain]);
  // A chain is a problem on its own, before the view's class names show in the script.
  assertEquals(chainProblems([], [chain]), [chain]);
  assertEquals(chainProblems([], []), []);
  // A second script that lacks the view is not a missed import map.
  const lacks = contentProblems({ first: "", second: "" });
  assertEquals(chainProblems(lacks, []), lacks);
});

Deno.test("content: the view is in the second script and not in the first, and a swap is named", () => {
  const view = VIEW_MARKERS.join(" ");
  assertEquals(contentProblems({ first: "react pixi", second: `${view} history` }), []);
  assertEquals(contentProblems({ first: "react pixi", second: "history" }).length, 2);
  assertEquals(contentProblems({ first: view, second: view }).length, 2);
  assertEquals(contentProblems({ first: view, second: "" }).length, 4);
  assertStringIncludes(
    contentProblems({ first: "", second: "" })[0] ?? "",
    "CodeMirror's view is not in it",
  );
});

Deno.test("content: a theme in the first script that styles the view's parts is not the view", () => {
  const view = VIEW_MARKERS.join(" ");
  // The Mermaid source's theme names the gutters and the lines, as a page theme may.
  const theme = '{".cm-gutters":{border:"none"},".cm-line":{padding:"0"},".cm-content":{}}';
  assertEquals(contentProblems({ first: `react ${theme}`, second: view }), []);
  // The view's own words still give it away.
  assertEquals(
    contentProblems({ first: `${theme} ${VIEW_MARKERS[1] ?? ""}`, second: view }).length,
    1,
  );
});

Deno.test("budget: the files written into the page are held to app.fonts.inline.size, and the block faces are not among them (ADR-0263)", async () => {
  const file: unknown = JSON.parse(
    await Deno.readTextFile(new URL("../../benchmarks/budgets.json", import.meta.url)),
  );
  const inline = await inlineFontBytes();
  const all = await fontBytes();
  assert(inline > 50_000 && inline < 120_000, `the kit's two are counted: ${inline}`);
  assert(all > 5 * inline, "the block faces are the rest");
  assertEquals(budgetProblems(file, undefined, undefined, inline), []);
  assertEquals(budgetProblems(file, undefined, undefined, 120_000), []);
  assertEquals(budgetProblems(file, undefined, undefined, 120_001).length, 1);
  // The block faces counted in the page would miss it by far.
  assertEquals(budgetProblems(file, undefined, undefined, all).length, 1);
  // Nothing measured is a problem, never a pass.
  assertEquals(budgetProblems(file, undefined, undefined, Number.NaN).length, 1);
});

Deno.test("the English messages in the second script are counted apart from the libraries (ADR-0275)", () => {
  const bytes = lazyMessagesBytes();
  assert(bytes > 1_000 && bytes < 1_000_000, `${bytes}`);
  const plugins = JSON.stringify(PLUGIN_WORDS.map((slice) => slice.english));
  assertEquals(
    bytes,
    new TextEncoder().encode(JSON.stringify(LAZY_MESSAGES)).length +
      new TextEncoder().encode(plugins).length,
    "the core's slices and the plugins' words (ADR-0401)",
  );
});
