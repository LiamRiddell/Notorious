import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  backArrow,
  chunkOfArguments,
  focusScript,
  MAX_ARROWS,
  MAX_TABS,
  MENU_BUTTONS,
  menuLine,
  nextReachKey,
} from "../scripts/keyboardMenus.ts";
import {
  changeScript,
  CHECKED_STORIES,
  DEFAULT_CHANGE,
  MEASURE,
  type Measured,
  REMEASURE,
  SCALE_FOLLOWS_UNIT,
  SPACE_UNIT,
  tokenLines,
  unchangedOf,
} from "../scripts/tokenReach.ts";

Deno.test("keyboard: a menu button's report says where it is and the step that failed", () => {
  const base = {
    story: "app-screens--project-home",
    theme: "dark" as const,
    button: "New board",
  };
  assertEquals(
    menuLine({ ...base, failure: null }),
    "app-screens--project-home (dark), New board: passes",
  );
  assertEquals(
    menuLine({ ...base, failure: "Escape does not close the menu" }),
    "app-screens--project-home (dark), New board: FAILS, Escape does not close the menu",
  );
  assertEquals(
    menuLine({ ...base, button: "", failure: "story errored" }),
    "app-screens--project-home (dark): FAILS, story errored",
  );
});

Deno.test("keyboard: hostile: a report line keeps any story or button name as plain text", async () => {
  await expectPrototypeUntouched(() => {
    for (const name of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      const passing = menuLine({
        story: name,
        theme: "light",
        button: name,
        failure: null,
      });
      assert(
        passing.startsWith(`${name} (light)`),
        JSON.stringify(name.slice(0, 20)),
      );
      assert(passing.endsWith(": passes"));
      const failing = menuLine({
        story: "s",
        theme: "dark",
        button: "",
        failure: name,
      });
      assertEquals(failing, `s (dark): FAILS, ${name}`);
    }
  });
});

Deno.test("tokens: hostile: a report keeps any story, element or failure as plain text", async () => {
  await expectPrototypeUntouched(() => {
    for (const text of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
      const [line] = tokenLines({
        story: text,
        theme: "dark",
        checked: 0,
        unchanged: [],
        failure: text,
      });
      assertEquals(
        line,
        `${text} (dark): FAILS, ${text}`,
        JSON.stringify(text.slice(0, 20)),
      );
    }
  });
});

Deno.test("keyboard: the page scripts look for menus and focus the way the check needs", () => {
  assert(MAX_TABS >= 40);
  assertStringIncludes(MENU_BUTTONS, '[aria-haspopup="menu"]');
  const script = focusScript(3);
  assertStringIncludes(script, '"data-menu-check") === "3"');
  assertStringIncludes(script, '[role="menu"]');
});

Deno.test("keyboard: a button the page hides is left out, as a person cannot see it", () => {
  // The context toolbar waits under visibility: hidden while nothing is selected; its More has
  // a box but no Tab reaches it.
  assertStringIncludes(
    MENU_BUTTONS,
    "checkVisibility({ visibilityProperty: true })",
  );
});

Deno.test("keyboard: inside a toolbar the check moves along it the way the toolbar runs", () => {
  // The rail and the context toolbar are one Tab stop each (WAI-ARIA's toolbar pattern): the
  // check finds the button's own toolbar and its orientation, and arrows along it.
  assert(MAX_ARROWS >= 16, "enough arrows for the longest toolbar");
  const script = focusScript(0);
  assertStringIncludes(script, `closest?.('[role="toolbar"]')`);
  assertStringIncludes(script, '"aria-orientation") === "vertical"');
  assertStringIncludes(script, 'vertical ? "ArrowDown"');
  // A menu a story left open is seen, so the check closes it before opening it by keyboard.
  assertStringIncludes(script, '"aria-expanded") === "true"');
});

Deno.test("keyboard: a hostile index never breaks out of the page script's quotes", () => {
  for (const index of [-1, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
    const script = focusScript(index);
    // The index only ever lands inside quotes, as a number's text: the two attribute lookups,
    // the name it is found again by and the mark put back on it.
    assertEquals(script.split(`"${index}"`).length, 5, String(index));
  }
});

Deno.test("keyboard: Tab goes on through the window, and F6 leaves a part that keeps Tab", () => {
  // The board's own stop keeps Tab to step between blocks (ADR-0111); F6 leaves it (#186).
  assertEquals(nextReachKey({ held: false, editing: false }), "Tab");
  assertEquals(nextReachKey({ held: true, editing: false }), "F6");
  assertEquals(nextReachKey({ held: true, editing: false }, "Tab"), "F6");
  // Once F6 has moved the keyboard on, Tab goes on again.
  assertEquals(nextReachKey({ held: false, editing: false }, "F6"), "Tab");
});

Deno.test("keyboard: a mode that keeps Tab and F6 is ended with Escape, then Tab again", () => {
  // The eyedropper's Tab cycles the loupe's format while it picks; Escape stops picking.
  assertEquals(nextReachKey({ held: true, editing: false }, "F6"), "Escape");
  assertEquals(nextReachKey({ held: true, editing: false }, "Escape"), "Tab");
  assertEquals(nextReachKey({ held: true, editing: false }, "Alt+F10"), "Tab");
});

Deno.test("keyboard: a toolbar that stops at its end is walked back from there", () => {
  assertEquals(backArrow("ArrowRight"), "ArrowLeft");
  assertEquals(backArrow("ArrowLeft"), "ArrowRight");
  assertEquals(backArrow("ArrowDown"), "ArrowUp");
  assertEquals(backArrow("ArrowUp"), "ArrowDown");
});

Deno.test("keyboard: hostile: an unknown or prototype-named key turns into itself", async () => {
  await expectPrototypeUntouched(() => {
    for (const key of [...PROTOTYPE_WORDS, "", "Tab", "arrowright"]) {
      assertEquals(backArrow(key), key, key);
    }
  });
});

Deno.test("keyboard: an open modal dialog holds the only menu buttons a person can reach", () => {
  // The crash screen's details dialog keeps Tab inside it until it closes.
  assertStringIncludes(MENU_BUTTONS, `[aria-modal="true"]`);
  assertStringIncludes(MENU_BUTTONS, "(modal ?? document).querySelectorAll");
});

Deno.test("keyboard: Arrow Down is judged in the menu the keyboard is in", () => {
  // A zoom menu a story left open does not count toward an avatar's menu of two rows.
  assertStringIncludes(
    focusScript(0),
    "menus.find((menu) => item && menu.contains(item))",
  );
});

Deno.test("keyboard: an edit the story left open is left by Alt+F10, then Escape", () => {
  // In an edit Tab is the edit's (a sticky's Tab makes the next sticky, #205), so the check moves
  // to the context toolbar over it (#138); when that does not move the keyboard, it leaves.
  assertEquals(nextReachKey({ held: false, editing: true }), "Alt+F10");
  assertEquals(nextReachKey({ held: true, editing: true }), "Escape");
});

Deno.test("keyboard: the page script sees a key that left the keyboard where it was", () => {
  const script = focusScript(0);
  assertStringIncludes(script, "globalThis.__menuCheckLast === active");
  assertStringIncludes(script, "isContentEditable === true");
});

Deno.test("keyboard: a row written right to left is walked with the left arrow", () => {
  // The mirrored language's title bar runs from the right, so its next control is to the left.
  const script = focusScript(0);
  assertStringIncludes(script, 'getComputedStyle(toolbar).direction === "rtl"');
  assertStringIncludes(script, '"ArrowLeft" : "ArrowRight"');
});

Deno.test("keyboard: a button a long list drew again is found by its name", () => {
  // The frames panel draws only the rows near the view; a row scrolled to may be a new element.
  assertStringIncludes(MENU_BUTTONS, "globalThis.__menuCheckNames = names");
  assertStringIncludes(focusScript(2), 'globalThis.__menuCheckNames?.["2"]');
});

Deno.test("keyboard: menus of other parts are counted apart from the button's own", () => {
  // An edit's slash menu stays open while the toolbar's Font size menu opens and closes.
  assertStringIncludes(focusScript(0), "menus: menus.length");
});

Deno.test("keyboard: hostile: a stored name never breaks out of the page script", () => {
  // Names are kept in the page as data and compared there, never written into the script.
  for (const index of [0, 7]) {
    const script = focusScript(index);
    assert(!script.includes("${"), "no template left open");
    assertStringIncludes(script, "=== name");
  }
});

const measured = (look: string): Measured => ({
  kind: "button",
  name: "Try again",
  look,
});

Deno.test("tokens: what stayed the same is listed, and what went away counts as changed", () => {
  const before = [measured("a"), measured("b"), measured("c")];
  assertEquals(
    unchangedOf(before, [measured("a"), measured("x")]).map((item) => item.look),
    ["a"],
  );
  assertEquals(unchangedOf(before, []), []);
  assertEquals(unchangedOf([], [measured("a")]), []);
});

Deno.test("tokens: the report lists each panel and button that stayed the same", () => {
  // A screen where everything changed, one where a button did not, and one that never drew.
  const base = {
    story: "app-screens--disk-full",
    theme: "light" as const,
    failure: null,
  };
  assertEquals(tokenLines({ ...base, checked: 3, unchanged: [] }), [
    "app-screens--disk-full (light): all 3 change",
  ]);
  assertEquals(
    tokenLines({ ...base, checked: 3, unchanged: [measured("a")] }),
    [
      "app-screens--disk-full (light): FAILS, 1 of 3 stay the same",
      '  button "Try again"',
    ],
  );
  assertEquals(
    tokenLines({
      ...base,
      checked: 0,
      unchanged: [],
      failure: "story timed out",
    }),
    [
      "app-screens--disk-full (light): FAILS, story timed out",
    ],
  );
});

Deno.test("tokens: the default change is the base spacing step, on the app's screens", () => {
  assertEquals(DEFAULT_CHANGE.token, SPACE_UNIT);
  assertEquals(CHECKED_STORIES, "app-screens--");
  // The app page writes the scale as plain lengths, so the step also rewrites each as its multiple.
  assertStringIncludes(
    changeScript(SPACE_UNIT, "7px"),
    "--space-unit: 7px !important;",
  );
  assertStringIncludes(
    changeScript(SPACE_UNIT, "7px"),
    "calc(var(--space-unit) * ",
  );
  // Another token changes alone.
  assert(
    !changeScript("--font-sans", "serif").includes("calc(var(--space-unit)"),
  );
  assert(
    REMEASURE.includes("[data-token-check]") &&
      !REMEASURE.includes('querySelectorAll("body *")'),
  );
  assert(MEASURE.includes('querySelectorAll("body *")'));
});

Deno.test("tokens: a hostile token name or value is refused before it reaches the page", () => {
  for (
    const name of [
      "",
      "space",
      "--",
      "--Space",
      "--a;b",
      "--a}b",
      `--${"a".repeat(80)}`,
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertThrows(() => changeScript(name, "4px"), Error, "token name");
  }
  for (
    const value of [
      "",
      "4px; } body { display: none",
      "</style><script>",
      "x".repeat(201),
      "a\\b",
    ]
  ) {
    assertThrows(
      () => changeScript("--space-unit", value),
      Error,
      "token value",
    );
  }
  // A value is written as a JSON string, so quotes cannot end the script it sits in.
  const script = changeScript("--font-sans", '"Courier New", monospace');
  assertStringIncludes(script, '\\"Courier New\\"');
});

Deno.test("tokens: text renamed in place is read as text, every other button still counts", () => {
  // The kit's InlineText is a Tab stop with role button but no box of its own (#1208), like a
  // heading that renames on click; both are left out of the buttons in either pass.
  for (const script of [MEASURE, REMEASURE]) {
    assertStringIncludes(script, ':is(h1, h2, h3) *, .nui-inline-text");');
    assertStringIncludes(script, `element.matches('button, [role="button"]')`);
  }
  // Only the kit's own class is left out, never a look-alike or a name a page could borrow.
  assert(!MEASURE.includes("inline-text*"));
  assert(!MEASURE.includes("[class*="));
});

Deno.test("keyboard: --chunk=i/n names a share of the stories, and anything else is refused", () => {
  assertEquals(chunkOfArguments([]), undefined);
  assertEquals(chunkOfArguments(["--headed", "menu-"]), undefined);
  assertEquals(chunkOfArguments(["--chunk=3/6"]), { index: 3, count: 6 });
  assertEquals(chunkOfArguments(["board-", "--chunk=1/1", "--headed"]), {
    index: 1,
    count: 1,
  });
  for (
    const bad of [
      "--chunk=",
      "--chunk=0/6",
      "--chunk=7/6",
      "--chunk=1/0",
      "--chunk=a/b",
      "--chunk=1.5/6",
    ]
  ) {
    assertThrows(() => chunkOfArguments([bad]), Error, "chunk");
  }
});

/**
 * A rule of a style sheet as the page's script reads it: the custom properties it declares.
 */
function stubRule(declared: Record<string, string>) {
  return {
    style: Object.assign([...Object.keys(declared)], {
      getPropertyValue: (name: string) => declared[name] ?? "",
    }),
  };
}

/**
 * Runs the scale script against a page that declares the given rules and writes the given root
 * lengths, and answers the rule it writes.
 */
function scaleRule(
  rules: Record<string, string>[],
  rootLengths: Record<string, string>,
): string {
  const computed = Object.assign([...Object.keys(rootLengths)], {
    getPropertyValue: (name: string) => rootLengths[name] ?? "",
  });
  const run = new Function(
    "document",
    "getComputedStyle",
    `return ${SCALE_FOLLOWS_UNIT};`,
  );
  return run(
    { documentElement: {}, styleSheets: [{ cssRules: rules.map(stubRule) }] },
    () => computed,
  );
}

Deno.test("tokens: every measure the kit derives from the unit follows it, and a fixed one does not", () => {
  const rule = scaleRule(
    [{
      "--menu-row": "calc(var(--space-unit) * 8)",
      "--menu-padding": "calc(var(--space-unit) * 1.5)",
      "--menu-width": "280px",
      "--radius-md": "8px",
      "--space-unit": "calc(var(--space-unit) * 9)",
    }],
    {
      "--space-unit": "4px",
      "--menu-row": "32px",
      "--menu-width": "280px",
      "--space-3": "12px",
    },
  );
  assertStringIncludes(
    rule,
    "--menu-row: calc(var(--space-unit) * 8) !important;",
  );
  assertStringIncludes(
    rule,
    "--menu-padding: calc(var(--space-unit) * 1.5) !important;",
  );
  // A plain length of the space scale is written as its multiple of the unit.
  assertStringIncludes(
    rule,
    "--space-3: calc(var(--space-unit) * 3) !important;",
  );
  // A width and a radius the kit fixes in pixels stay fixed, and the unit never defines itself.
  assert(!rule.includes("--menu-width"));
  assert(!rule.includes("--radius-md"));
  assert(!rule.includes("--space-unit: calc"));
});

Deno.test("tokens: only the window's own empty root is left out of the panels, a real panel still counts", () => {
  // The exemption needs the whole window's size and no element inside; a full window with content
  // in it, or a smaller empty box, is measured like any panel.
  for (const script of [MEASURE, REMEASURE]) {
    assertStringIncludes(script, "element.children.length === 0");
    assertStringIncludes(
      script,
      "box.width >= innerWidth && box.height >= innerHeight",
    );
    assertStringIncludes(script, "!isEmptyWindowRoot(element, box) &&");
  }
  // A panel whose look is the same after the change is still reported as failing.
  const panel: Measured = {
    kind: "panel",
    name: "Menu",
    look: "0,0,280,334|a",
  };
  assertEquals(unchangedOf([panel], [{ ...panel }]), [panel]);
  assertEquals(unchangedOf([panel], [{ ...panel, look: "0,0,280,500|a" }]), []);
  const lines = tokenLines({
    story: "app-screens--x",
    theme: "light",
    checked: 1,
    unchanged: [panel],
    failure: null,
  });
  assertEquals(lines[0], "app-screens--x (light): FAILS, 1 of 1 stay the same");
});
