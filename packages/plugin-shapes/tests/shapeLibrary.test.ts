/**
 * @module
 * The shape type menu's library (#1029, ADR-0241), as the shapes plugin hands it to the toolbar:
 * Basic, Flowchart, UML, Network, BPMN and Wireframe, each within the kit's 64 tiles, every
 * outline in one category, the same categories and words as the rail's Shapes flyout, outline by
 * outline, and searched as people name them ("diamond" finds the rhombus and the decision). How
 * the app draws and searches a library is `packages/app/tests/toolbarLibrary.test.tsx`.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { SHAPE_TYPES } from "@notorious/model/blocks";
import { SHAPE_TYPE_CHOICES, SHAPE_TYPE_SECTION } from "../src/shapeToolbar.ts";
import {
  SHAPE_CATEGORIES,
  SHAPE_CHOICES,
  shapeCategoryName,
  shapeName,
} from "../src/shapeToolChoices.ts";

/**
 * The most tiles the kit's menu shows at once.
 */
const KIT_TILES = 64;

Deno.test("shape library: Basic, Flowchart, UML, Network, BPMN and Wireframe, each within the kit's 64", () => {
  const counts = new Map<string, number>();
  for (const choice of SHAPE_TYPE_CHOICES) {
    const category = choice.category ?? "";
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  assertEquals([...counts.keys()], [...SHAPE_CATEGORIES]);
  assertEquals([...counts.entries()], [
    ["Basic", 20],
    ["Flowchart", 25],
    ["UML", 9],
    ["Network", 8],
    ["BPMN", 50],
    ["Wireframe", 12],
  ]);
  assert([...counts.values()].every((count) => count <= KIT_TILES));
  assertEquals(SHAPE_TYPE_CHOICES.map((choice) => choice.id), [...SHAPE_TYPES]);
});

Deno.test("shape library: the toolbar's categories and words are the rail's, outline by outline", () => {
  const rail = new Map(SHAPE_CHOICES.map((choice) => [choice.id, choice]));
  for (const choice of SHAPE_TYPE_CHOICES) {
    const variant = rail.get(choice.id);
    assertEquals(choice.category, variant?.category, choice.id);
    assertEquals(choice.keywords, variant?.keywords, choice.id);
  }
  const [type] = SHAPE_TYPE_SECTION.controls;
  assert(type !== undefined && "choices" in type.action);
  assertEquals(type.action.library, { search: "Search shapes", recent: "shape" });
});

Deno.test("shape library: every outline and category has a name in its message, none its key", () => {
  const outlines = SHAPE_TYPES.map(shapeName);
  const categories = SHAPE_CATEGORIES.map(shapeCategoryName);
  for (const name of [...outlines, ...categories]) {
    assert(!/[_{}]/.test(name) && name !== "", name);
  }
  assertEquals(categories, ["Basic", "Flowchart", "UML", "Network", "BPMN", "Wireframe"]);
  assert(new Set(outlines).size >= 118, "names differ");
});

/**
 * The names the library finds for `query`, as the app's library searches: the outlines whose name
 * or one of whose words holds it, in any case and spacing, category by category.
 */
function found(query: string): string[] {
  const words = query.toLowerCase().replace(/\s+/g, " ").trim();
  return SHAPE_CATEGORIES.flatMap((category) =>
    SHAPE_CHOICES.filter((choice) =>
      shapeCategoryName(category) === choice.category &&
      [choice.label, ...(choice.keywords ?? [])].some((name) => name.toLowerCase().includes(words))
    ).map((choice) => choice.label)
  );
}

Deno.test("shape library: the basic and flowchart sets are found by their names and words", () => {
  assertEquals(found("hex"), ["Hexagon", "Preparation"]);
  assertEquals(found("  DIAMOND "), ["Rhombus", "Decision"]);
  assertEquals(found("oval"), ["Oval"]);
  assertEquals(found("ellipse"), ["Oval", "Use case"]);
  assertEquals(found("off page"), ["Off-page connector"]);
  assertEquals(found("arrow"), ["Block arrow", "Left arrow", "Left and right arrow"]);
  assertEquals(found("database"), ["Can", "Database", "Database server", "Data store"]);
  assertEquals(found("storage"), [
    "Can",
    "Database",
    "Direct access storage",
    "Internal storage",
    "Stored data",
    "Database server",
    "Data store",
  ]);
  assertEquals(found("annotation"), ["Curly note, left", "Curly note, right", "Annotation"]);
  assertEquals(found("multidocument"), ["Multiple documents"]);
  assertEquals(found("summing"), ["Summing junction"]);
  assertEquals(found("monitor"), ["Display"]);
  assertEquals(found("drum"), ["Direct access storage"]);
  assertEquals(found("subprocess"), ["Subprocess", "BPMN subprocess"]);
});

Deno.test("shape library: UML, network and wireframe shapes are found by their names and words", () => {
  assertEquals(found("uml").length, 9);
  assertEquals(found("actor"), ["Actor"]);
  assertEquals(found("sequence"), ["Lifeline"]);
  assertEquals(found("folder"), ["Package"]);
  assertEquals(found("class"), ["Class"]);
  assertEquals(found("network").length, 8);
  assertEquals(found("router"), ["Router"]);
  assertEquals(found("security"), ["Firewall"]);
  assertEquals(found("mobile"), ["Phone", "Phone frame"]);
  assertEquals(found("wireframe").length, 12);
  assertEquals(found("checkbox"), ["Checkbox"]);
  assertEquals(found("textbox"), ["Text input"]);
  assertEquals(found("hamburger"), ["Nav bar"]);
  assertEquals(found("select"), ["Dropdown"]);
});

Deno.test("shape library: BPMN is found by its names, triggers, task types and markers (#1251)", () => {
  assertEquals(found("bpmn").length, 50);
  assertEquals(found("gateway"), [
    "Router",
    "Exclusive gateway",
    "Parallel gateway",
    "Inclusive gateway",
    "Event-based gateway",
    "Complex gateway",
  ]);
  assertEquals(found("swimlane"), ["Pool", "Lane"]);
  assertEquals(found("xor"), ["Exclusive gateway"]);
  assertEquals(found("timer"), ["Timer start event", "Timer intermediate event"]);
  assertEquals(found("terminate"), ["Terminate end event"]);
  assertEquals(found("user task"), ["User task"]);
  assertEquals(found("business rule"), ["Business rule task"]);
  assertEquals(found("multi-instance"), [
    "Parallel multi-instance task",
    "Sequential multi-instance task",
  ]);
  assertEquals(found("call activity"), ["Call activity"]);
  assertEquals(found("data output"), ["Data output"]);
  assertEquals(found("clock").length, 2);
  assert(found("envelope").includes("Send task"));
  assert(found("rollback").includes("Compensation end event"));
  // A near name, script, a look-alike letter or a prototype word finds nothing new.
  for (const query of ["timre", "<script>", "__proto__", "constructor", "еrror", "hеx"]) {
    assert(!found(query).some((label) => label.endsWith(" event")), query);
  }
  assertEquals(found("hеx"), []);
});

Deno.test("shape library: an outline opens on its own category", () => {
  const category = (id: string) => SHAPE_CHOICES.find((choice) => choice.id === id)?.category;
  assertEquals(category("flow_chart_merge"), "Flowchart");
  assertEquals(category("hexagon"), "Basic");
  assertEquals(category("uml_state"), "UML");
  assertEquals(category("network_laptop"), "Network");
  assertEquals(category("bpmn_task"), "BPMN");
  assertEquals(category("bpmn_end_event_error"), "BPMN");
  assertEquals(category("wireframe_toggle"), "Wireframe");
});
