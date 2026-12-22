/**
 * @module
 * The `notorious/no-literal-strings` rule and the baseline that holds its findings (ADR-0272,
 * #1057). The rule reports a person-facing string written into the app's code: the text of an
 * element, a JSX attribute a person reads, a property that names words; it leaves alone identifiers,
 * icon names, values, product names, strings outside the app, and every word the catalog holds. The
 * baseline compare reports a new string and a stale entry, and shrinking never adds one.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import plugin, { isPersonFacing, literalsOf, readsFile, SINKS } from "../lint/literalStrings.ts";
import {
  baselineText,
  compare,
  countStrings,
  type Finding,
  findStrings,
  readBaseline,
  shrunk,
} from "../i18nGate.ts";

const APP_FILE = "packages/app/src/example.tsx";

function found(source: string, file = APP_FILE): string[] {
  return findStrings(file, source).map((finding) => finding.text);
}

Deno.test("the rule finds the text of an element, in a string and in a template", () => {
  assertEquals(found("const A = () => <p>Save as PDF</p>;"), ["Save as PDF"]);
  assertEquals(found('const A = () => <p>{"Save as PDF"}</p>;'), ["Save as PDF"]);
  assertEquals(found("const A = () => <p>Hello {name}, welcome</p>;").length, 2);
  assertEquals(found("const A = () => <p>{`${count} blocks`}</p>;"), ["{} blocks"]);
  assertEquals(found('const A = () => <p>{open ? "Close" : "Open the board"}</p>;'), [
    "Close",
    "Open the board",
  ]);
});

Deno.test("the rule finds an attribute a person reads, and a property that names words", () => {
  assertEquals(found('const A = () => <Button title="Save the board" />;'), ["Save the board"]);
  assertEquals(found('const A = () => <Input aria-label="Search" placeholder="Find a block" />;'), [
    "Search",
    "Find a block",
  ]);
  assertEquals(
    found('const rows = [{ label: "Rename", value: "board.rename" }];', "packages/app/src/menu.ts"),
    [
      "Rename",
    ],
  );
  assertEquals(
    found('const row = { description: "Nothing to undo" };', "packages/app/src/menu.ts"),
    [
      "Nothing to undo",
    ],
  );
});

Deno.test("the rule finds a string passed to a function that shows it, by the name it is called by", () => {
  const file = "packages/app/src/boardHelpers.ts";
  assertEquals(found('notify("Saved as a template");', file), ["Saved as a template"]);
  assertEquals(found("host.say(`Pasted ${count} stickies`);", file), ["Pasted {} stickies"]);
  assertEquals(found('this.refuse("That is not a board link");', file), [
    "That is not a board link",
  ]);
  assertEquals(found('store.getState().notify(cond ? "Done" : "Not done yet");', file), [
    "Done",
    "Not done yet",
  ]);
  assertEquals(found('const rows = [commandRow("Import…", "board.import")];', file), ["Import…"]);
  for (const name of SINKS) {
    assertEquals(found(`${name}("Show this to a person");`, file).length, 1);
  }
});

Deno.test("the rule leaves alone calls that are not sinks, ids passed to sinks, and computed callees", () => {
  const file = "packages/app/src/boardHelpers.ts";
  const quiet = [
    'console.log("Something went wrong here");',
    'throw new Error("This board has nothing to export yet.");',
    'say("settings.title");',
    'notify(translate("boardMenu.edit.nothingToUndo"));',
    'host["say"]("Not seen as a call by name");',
    'say(message, "undo");',
    "say(`${a}${b}`);",
    'items.push("Locked");',
    'document.querySelector("[data-region]");',
    'fn("Hello there")("Show this to a person");',
  ];
  for (const source of quiet) assertEquals(found(source, file), [], source);
});

Deno.test("the rule leaves alone an error's message, and reads every other message", () => {
  // An error's message is for the log as often as for a person, as `new Error(...)`'s was.
  assertEquals(found('throw new FormatError({ message: "the manifest does not read" });'), []);
  assertEquals(
    found('Promise.reject(new NotSupportedError({ message: "Pictures come from the board" }));'),
    [],
  );
  // A message anywhere else is words a person reads, and so is one said through a sink.
  assertEquals(found('notice({ message: "Saved the board" });'), ["Saved the board"]);
  assertEquals(found('new Toast({ message: "Saved the board" });'), ["Saved the board"]);
  assertEquals(found('say(new FormatError({ message: "x" }).message, "Shown words");'), [
    "Shown words",
  ]);
  // A look-alike class name that only contains Error, and a computed callee, are read.
  assertEquals(found('new ErrorToast({ message: "Saved the board" });'), ["Saved the board"]);
  assertEquals(found('new kinds["FormatError"]({ message: "Saved the board" });'), [
    "Saved the board",
  ]);
});

Deno.test("the rule leaves alone what is not words a person reads", () => {
  const quiet = [
    "const A = () => <p>{message}</p>;",
    'const A = () => <Icon name="arrow-left" size="md" className="flex gap-2" />;',
    'const A = () => <Button label="md" />;',
    'const A = () => <Button label="Notorious" />;',
    "const A = () => <p>{count}</p>;",
    "const A = () => <p>12 + 4</p>;",
    'const rows = [{ value: "board.rename", icon: "pencil", kind: "Switch" }];',
    'const A = () => <div data-region="Title bar" role="Toolbar" />;',
    "const A = () => <p>{say('settings.title')}</p>;",
    'const row = { label: "board.rename" };',
  ];
  for (const source of quiet) assertEquals(found(source, "packages/app/src/menu.tsx"), [], source);
});

Deno.test("the rule reads only the app's and the plugin packages' code, never the catalog or a test", () => {
  const plain = 'const rows = [{ label: "Save as PDF" }];';
  assert(readsFile("packages/app/src/example.tsx"));
  assert(readsFile("D:\\repo\\packages\\app\\src\\blocks\\note\\view.tsx"));
  // A plugin package's code draws chrome like the app's (ADR-0364).
  assert(readsFile("packages/plugin-timers/src/boardTimerCard.tsx"));
  assert(readsFile("D:\\repo\\packages\\plugin-timers\\src\\timerMenu.ts"));
  assert(found(plain, "packages/plugin-timers/src/menu.ts").length > 0, "a plugin's literal");
  for (
    const file of [
      "packages/plugin-timers/tests/boardTimer.test.ts",
      "packages/plugin-timers/stories/boardTimer.stories.tsx",
      "packages/plugin-/src/example.ts",
      "packages/plugins/src/pluginTable.ts",
      "packages/app/src/messages/english.ts",
      "packages/app/tests/example.tsx",
      "packages/app/stories/example.stories.tsx",
      "packages/ui/src/example.tsx",
      "tools/example.tsx",
      "packages/app/src/example.css",
      "",
    ]
  ) {
    assertEquals(found(plain, file), [], file);
    assertEquals(readsFile(file), false, file);
  }
  assertEquals(Deno.lint.runPlugin(plugin, "packages/app/src/messages/english.ts", plain), []);
});

Deno.test("isPersonFacing: a letter and a space or a capital, never a name or a value", () => {
  for (const text of ["Back", "Save as", "nothing is selected", "{} blocks", "Zoom to 100%"]) {
    assert(isPersonFacing(text), text);
  }
  for (
    const text of ["", " ", "12", "{}", "md", "arrow-left", "board.rename", "Notorious", "-", "x"]
  ) assertEquals(isPersonFacing(text), false, JSON.stringify(text));
});

Deno.test("hostile: a literal in any shape is a string or nothing, and never throws", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES.slice(0, 12)]) {
      const text = JSON.stringify(word);
      found(`const A = () => <p title=${text}>{${text}}</p>;`);
      found(`const row = { label: ${text}, ["${word.slice(0, 5).replace(/\W/g, "")}"]: 1 };`);
    }
    for (
      const node of [null, undefined, 5, "x", [], {}, { type: "Literal" }, {
        type: "TemplateLiteral",
      }]
    ) {
      assertEquals(literalsOf(node), []);
    }
  });
  // Source that is not code is the plugin's parse error to report, not the gate's crash.
  assertThrows(() => found("const = <<<"));
});

function finding(file: string, text: string, line = 1): Finding {
  return { file, line, text };
}

Deno.test("the baseline allows what it lists, once for each time it lists it", () => {
  const baseline = { "a.ts": { "Back": 2, "Close": 1 } };
  const same = [finding("a.ts", "Back"), finding("a.ts", "Back"), finding("a.ts", "Close")];
  assertEquals(compare(same, baseline), { added: [], stale: [] });
  const more = [...same, finding("a.ts", "Back", 9)];
  assertEquals(compare(more, baseline).added, [finding("a.ts", "Back", 9)]);
  const another = [...same, finding("b.ts", "Back"), finding("a.ts", "Open")];
  assertEquals(compare(another, baseline).added.map((added) => added.text), ["Back", "Open"]);
});

Deno.test("the baseline reports an entry the code no longer holds, and shrinking never adds", () => {
  const baseline = { "a.ts": { "Back": 2, "Close": 1 }, "gone.ts": { "Old": 1 } };
  const now = [finding("a.ts", "Back"), finding("a.ts", "New")];
  const result = compare(now, baseline);
  assertEquals(result.added.map((added) => added.text), ["New"]);
  assertEquals(result.stale, [
    { file: "a.ts", text: "Back", count: 1 },
    { file: "a.ts", text: "Close", count: 1 },
    { file: "gone.ts", text: "Old", count: 1 },
  ]);
  assertEquals(shrunk(now, baseline), { "a.ts": { "Back": 1 } });
  assertEquals(compare(now.slice(0, 1), shrunk(now, baseline)), { added: [], stale: [] });
});

Deno.test("hostile: prototype names are files and strings like any other", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const findings = [finding(word, word), finding("a.ts", word)];
      const counted = countStrings(findings);
      assertEquals(Object.hasOwn(counted, word), true, word);
      assertEquals(compare(findings, counted), { added: [], stale: [] }, word);
      assertEquals(compare(findings, {}).added.length, 2, word);
      assertEquals(compare([], {}).added, []);
    }
  });
});

Deno.test("the baseline file round-trips, is sorted, and refuses what is not a baseline", () => {
  const strings = { "b.ts": { "Zed": 1, "Alpha": 2 }, "a.ts": { 'Say "hi"': 1 } };
  const text = baselineText(strings);
  assertEquals(readBaseline(text), strings);
  assert(text.indexOf('"a.ts"') < text.indexOf('"b.ts"'));
  assert(text.indexOf("Alpha") < text.indexOf("Zed"));
  assertEquals(baselineText(readBaseline(text)), text);
  for (
    const bad of [
      "",
      "[]",
      '{"version":2,"strings":{}}',
      '{"version":1}',
      '{"version":1,"strings":{"a.ts":{"x":0}}}',
      '{"version":1,"strings":{"a.ts":{"x":"1"}}}',
      '{"version":1,"strings":{"__proto__":{"x":1}}}',
    ]
  ) assertThrows(() => readBaseline(bad), Error, undefined, bad);
});
