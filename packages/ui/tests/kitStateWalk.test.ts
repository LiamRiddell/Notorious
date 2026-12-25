/**
 * @module
 *
 * The walk that finds a control with no hover or held rule (#4181, ADR-0692), on small sheets that
 * would fool a careless reader, and then on the sheet the app ships.
 */
import { assertEquals, assertThrows } from "@std/assert";
import { ValidationError } from "@notorious/validation";
import { KIT_AMENDMENTS_CSS } from "../src/kitAmendments.ts";
import { interactiveClasses, missingStates } from "../src/kitStateWalk.ts";
import { OWED_STATES, type OwedStates } from "../src/kitStatesOwed.ts";

const NOTHING_OWED: OwedStates = new Map();
const HELD = ':is(:active, [data-key-press="true"])';

/**
 * The gaps as `class state`, so a failure reads as a list.
 */
function gaps(css: string, owed: OwedStates = NOTHING_OWED): string[] {
  return missingStates(css, owed).map((gap) => `${gap.className} ${gap.state}`);
}

/**
 * The names the walk calls interactive.
 */
function names(css: string): string[] {
  return [...interactiveClasses(css).keys()].sort();
}

Deno.test("a class hovered and not held is named", () => {
  assertEquals(gaps(".nui-x:hover { color: red; }"), ["nui-x pressed"]);
  assertEquals(gaps(".nui-x:active { color: red; }"), ["nui-x hover"]);
});

Deno.test("a class with the pointing hand and no state rule is named for both states", () => {
  assertEquals(gaps(".nui-x { cursor: pointer }"), ["nui-x hover", "nui-x pressed"]);
  assertEquals(gaps(".nui-x { color: red; cursor:pointer; }"), ["nui-x hover", "nui-x pressed"]);
  assertEquals(gaps(".nui-x { cursor: default; }"), []);
});

Deno.test("both states are read inside :is, whose comma does not split the selector", () => {
  assertEquals(gaps(`.nui-x:hover {} :root .nui-x${HELD} {}`), []);
  assertEquals(gaps(`:root :is(.nui-x, .nui-y):hover {} .nui-x${HELD} {}`), ["nui-y pressed"]);
});

Deno.test("the attributes the kit sets for a state count as the state", () => {
  assertEquals(gaps('.nui-x[data-highlighted="true"] {} .nui-x[data-key-press="true"] {}'), []);
  assertEquals(gaps('.nui-x[data-hovered="true"] {} .nui-x:active {}'), []);
});

Deno.test("a state inside :not or :has is not a state of the class", () => {
  assertEquals(names(".nui-x:not(:hover) {} .nui-y:has(.nui-z:active) {}"), []);
  assertEquals(gaps(".nui-x:hover {} .nui-x:not(:active) {}"), ["nui-x pressed"]);
});

Deno.test("the class that asks for the state is the control, not what the rule draws in it", () => {
  assertEquals(names(".nui-row:hover > .nui-row__icon {}"), ["nui-row"]);
  assertEquals(names(".nui-list .nui-row:hover {}"), ["nui-row"]);
});

Deno.test("a name is read whole", () => {
  assertEquals(names(".nui-tabs:hover {} .nui-tab {}"), ["nui-tabs"]);
});

Deno.test("rules inside an at-rule are read, and rules inside a comment or a string are not", () => {
  assertEquals(names("@media (hover: hover) { @supports (color: red) { .nui-x:hover {} } }"), [
    "nui-x",
  ]);
  assertEquals(names("/* .nui-x:hover { } */ .nui-y { content: '.nui-z:hover {'; }"), []);
  assertEquals(names('.nui-x[title="a, .nui-y:hover"] {}'), []);
});

Deno.test("an empty sheet has no gaps", () => {
  assertEquals(gaps(""), []);
});

Deno.test("a sheet that cannot be read is refused, not passed", () => {
  for (
    const css of [
      ".nui-x:hover { color: red;",
      ".nui-x:hover } .nui-y {}",
      "/* .nui-x:hover {}",
      ".nui-x { content: 'a }",
      ".nui-x:is(:hover {}",
    ]
  ) {
    assertThrows(() => interactiveClasses(css), ValidationError, undefined, css);
  }
});

Deno.test("a reason excuses its class, and is stale once the class has both states or is gone", () => {
  const owed: OwedStates = new Map([["nui-x", { press: { kind: "owed", reason: "Later." } }]]);
  assertEquals(gaps(".nui-x:hover {}", owed), []);
  assertEquals(gaps(".nui-x:hover {} .nui-x:active {}", owed), ["nui-x stale"]);
  assertEquals(gaps(".nui-y { color: red; }", owed), ["nui-x stale"]);
});

Deno.test("a class answered by another is excused only what the other draws", () => {
  const owed: OwedStates = new Map([
    ["nui-x", { press: { kind: "answered-by", by: "nui-y", reason: "Inside it." } }],
  ]);
  assertEquals(gaps(".nui-x { cursor: pointer; } .nui-y:hover {} .nui-y:active {}", owed), []);
  assertEquals(gaps(".nui-x { cursor: pointer; } .nui-y:hover {}", owed), [
    "nui-x pressed",
    "nui-y pressed",
  ]);
  assertEquals(gaps(".nui-x:hover {}", owed), ["nui-x pressed"]);
});

Deno.test("two classes that point at each other excuse nothing neither draws", () => {
  const owed: OwedStates = new Map([
    ["nui-x", { press: { kind: "answered-by", by: "nui-y", reason: "Inside it." } }],
    ["nui-y", { press: { kind: "answered-by", by: "nui-x", reason: "Around it." } }],
  ]);
  assertEquals(gaps(".nui-x:hover {} .nui-y:hover {}", owed), ["nui-x pressed", "nui-y pressed"]);
  assertEquals(gaps(".nui-x:hover {} .nui-y:active {}", owed), []);
});

Deno.test("every control of the shipped sheet draws both states or says why not", async () => {
  const kit = await Deno.readTextFile(new URL("../src/kit/bundle.css", import.meta.url));
  assertEquals(gaps(`${kit}\n${KIT_AMENDMENTS_CSS}`, OWED_STATES), []);
});

Deno.test("the gaps still to close only shrink", () => {
  const owed = [...OWED_STATES.values()].filter(({ press }) => press?.kind === "owed");
  assertEquals(owed.length, 28);
});
