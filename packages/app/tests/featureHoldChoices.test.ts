/**
 * @module
 * A choice that names its held feature on its declaration (ADR-0421), on the page: a toolbar
 * menu's choice and a plugin's own check (`pageFeatureIsOn`) follow the core's snapshot, so the
 * shape type menu offers only the nine basic outlines while `shapes.libraryOutlines` is held, and
 * every outline once the developer switch opens it. A choice that names no feature is offered as
 * before, and one that names a feature that is no row of the table is never shown, so a misspelt
 * id fails closed.
 */
import { assert, assertEquals } from "@std/assert";
import { PLUGIN_IDS } from "@notorious/plugins";
import { applyPagePlugins, pageFeatureIsOn } from "../src/pagePlugins.ts";
import { shownControl } from "../src/blocks/pluginRows.ts";
import type { ControlChoice, ToolbarControl } from "../src/blocks/shared/toolbarItem.ts";

/**
 * The held feature of the outlines past the nine.
 */
const FEATURE = "shapes.libraryOutlines";

/**
 * A choice of the type menu that switches to `id`, naming `feature` when given.
 */
function choice(id: string, feature?: string): ControlChoice {
  return {
    id,
    label: id,
    command: "board.shape.switch",
    inputs: () => [],
    ...(feature === undefined ? {} : { feature }),
  };
}

/**
 * A type menu with two basic outlines and two held ones.
 */
const MENU: ToolbarControl = {
  id: "type",
  kind: "menu",
  label: "Type",
  icon: "shapes",
  action: {
    choices: [
      choice("rectangle"),
      choice("can", FEATURE),
      choice("circle"),
      choice("bpmn_task", FEATURE),
    ],
  },
  state: () => "rectangle",
  enabled: () => true,
};

/**
 * The ids of the menu's choices as shown.
 */
function shownChoices(): string[] {
  const control = shownControl(MENU);
  if (control === null || !("choices" in control.action)) return [];
  return control.action.choices.map((one) => one.id);
}

/**
 * Runs `body` with every plugin on and `held` held back, then puts the page back.
 */
function withHeld(held: readonly string[], body: () => void): void {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: [...held] },
  });
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

Deno.test("held, the type menu offers only the choices that name no held feature", () => {
  assertEquals(shownChoices(), ["rectangle", "can", "circle", "bpmn_task"]);
  withHeld([FEATURE], () => {
    assertEquals(shownChoices(), ["rectangle", "circle"]);
    assertEquals(pageFeatureIsOn(FEATURE), false);
  });
  assert(pageFeatureIsOn(FEATURE), "the developer switch opens it");
});

Deno.test("hostile: a choice naming a feature that is no row, or a prototype word, is never shown", () => {
  const odd: ToolbarControl = {
    ...MENU,
    action: { choices: [choice("rectangle"), choice("x", "__proto__"), choice("y", "shapes.fly")] },
  };
  const control = shownControl(odd);
  assert(control !== null && "choices" in control.action);
  assertEquals(control.action.choices.map((one) => one.id), ["rectangle"]);
});
