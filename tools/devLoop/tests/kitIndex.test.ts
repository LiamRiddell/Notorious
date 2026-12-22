import { assert, assertEquals, assertFalse, assertStringIncludes, assertThrows } from "@std/assert";
import {
  buildKitIndex,
  KIT_INDEX_PATH,
  MEANING_LIMIT,
  meaningOf,
  partsOf,
  stateRulesOf,
  tokensText,
} from "../kitIndex.ts";
import { currentKitIndex } from "../writeKitIndex.ts";
import { decide } from "../safety.ts";
import { STANDING_PROMPT } from "../standingPrompt.ts";

const ROOT = Deno.cwd();

Deno.test("kit index: the file on disk is what the tokens and the kit bundle build (no drift)", () => {
  assertEquals(
    Deno.readTextFileSync(KIT_INDEX_PATH),
    currentKitIndex(),
    "run `deno task devloop:kit-index` and commit the file",
  );
});

Deno.test("kit index: it names the tokens a comment asks about, and stays small", () => {
  const index = currentKitIndex();
  assertStringIncludes(index, "--selection #3859ff");
  assertStringIncludes(index, "--selection-soft ");
  assertStringIncludes(index, "toolbar: ");
  assertStringIncludes(index, "active-icon=");
  assertStringIncludes(index, "spacing: space-unit=4px");
  assertStringIncludes(index, '.nui-sidebar-item[data-state="active"]: background=selection-soft');
  assert(index.length < 32_000, `the index is ${index.length} characters`);
  assertFalse(/[\u2013\u2014]/.test(index), "no dash as punctuation");
});

Deno.test("kit index: a meaning is the first sentence, cut at a word, whatever it is given", () => {
  assertEquals(meaningOf("Hairlines. Used everywhere."), "Hairlines");
  assertEquals(meaningOf("  spaced \n  out   text  "), "spaced out text");
  assertEquals(meaningOf(""), "");
  const long = meaningOf("word ".repeat(200));
  assert(long.length <= MEANING_LIMIT + 3, "cut");
  assert(long.endsWith("..."));
  assertFalse(long.includes("\n"));
  // One long word with no space still ends, rather than looping or throwing.
  assert(meaningOf("x".repeat(5_000)).length <= MEANING_LIMIT + 3);
});

Deno.test("kit index: kit parts are read from custom properties, with hostile css left unread", () => {
  const css = [
    ".a { --nui-toolbar-active-icon: var(--selection); --nui-toolbar-active-icon: var(--primary); }",
    ".b { --nui-toolbar-gap: var(--space-1) }",
    ".c { --nui-constructor-__proto__: var(--x); --nui-bad-value: calc(1px); }",
    ".d { --nui-prototype-x: var(--tostring); }",
    "/* --nui-comment-x: var(--y) */",
  ].join("\n");
  const parts = partsOf(css);
  assertEquals([...(parts.get("toolbar")?.get("active-icon") ?? [])].sort(), [
    "primary",
    "selection",
  ]);
  assertEquals([...(parts.get("toolbar")?.get("gap") ?? [])], ["space-1"]);
  assertFalse(parts.has("bad"), "a value that is not a token is not read");
  assertFalse(parts.has("constructor"), "underscore names are not read");
  assertEquals([...(parts.get("prototype")?.get("x") ?? [])], ["tostring"]);
  assertEquals(Object.getPrototypeOf({}), Object.prototype, "nothing reached the prototype");
  assertEquals(partsOf("").size, 0);
  assertEquals(tokensText(new Set(["a", "b", "c", "d", "e", "f"])), "a/b/c/d/+2");
  assertEquals(tokensText(new Set()), "");
});

Deno.test("kit index: state rules are single kit classes painted from tokens, and nothing else", () => {
  const css = [
    ".nui-row:hover { background: var(--accent); color: var(--foreground); }",
    '.nui-row[data-state="active"] { background-color: var(--selection-soft); }',
    ".nui-row { background: var(--card); }",
    ".nui-row:hover { background: #ff0000; }",
    ".nui-row:hover > .nui-icon { color: var(--primary); }",
    ".other:hover { color: var(--primary); }",
    // Only a rule that starts its own line is read, so the second on this line is not.
    ".nui-a:hover { color: var(--x) } .nui-a:hover { color: var(--y); }",
  ].join("\n");
  assertEquals(stateRulesOf(css), [
    ".nui-a:hover: color=x",
    ".nui-row:hover: background=accent color=foreground",
    '.nui-row[data-state="active"]: background=selection-soft',
  ]);
  assertEquals(stateRulesOf(""), []);
});

Deno.test("kit index: a damaged tokens file is refused, never indexed", () => {
  for (const damaged of [null, "text", 7, [], {}, { name: "x", version: 1 }]) {
    assertThrows(() => buildKitIndex(damaged, ""));
  }
});

Deno.test("standing prompt: the kit index is named, its tokens exist, and the guard lets it be read and searched", () => {
  assertStringIncludes(STANDING_PROMPT, "tools/devLoop/kitIndex.md");
  assertStringIncludes(STANDING_PROMPT, "Never\nsearch or read the kit bundle");
  const index = currentKitIndex();
  const named = [...STANDING_PROMPT.matchAll(/var\(--([a-z0-9-]+)\)/g)].map((found) =>
    found[1] ?? ""
  );
  assert(named.length >= 4);
  // Every token the prompt names is a token of the kit, so the prompt cannot name a retired one.
  for (const name of named) {
    assert(index.includes(`\n--${name} `) || index.includes(` ${name}=`), name);
  }
  assert(STANDING_PROMPT.length < 5_000, "it stays short enough for a command line");
  const read = { tool_name: "Read", tool_input: { file_path: `${ROOT}/${KIT_INDEX_PATH}` } };
  assert(decide(ROOT, read).allowed, "the index can be read");
  const search = {
    tool_name: "Grep",
    tool_input: { pattern: "toolbar", glob: "tools/devLoop/*.md" },
  };
  assert(decide(ROOT, search).allowed, "the index can be searched by the glob the prompt names");
});
