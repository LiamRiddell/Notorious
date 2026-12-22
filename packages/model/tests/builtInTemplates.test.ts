/**
 * @module
 * The built-in templates (#1008, ADR-0242): each one a fragment a paste reads, from the blocks
 * every build has, its styles ones its kinds take, its count of blocks right, with an id under
 * `builtin-`, a name and description the vault would take, and none twice.
 */
import { assert, assertEquals } from "@std/assert";
import { TEMPLATE } from "@notorious/protocol";
import { check } from "@notorious/validation";
import {
  BUILT_IN_PREFIX,
  BUILT_IN_TEMPLATES,
  builtInTemplate,
  isBuiltInId,
  readFragment,
} from "../fragment.ts";

Deno.test("built-in templates: the five starters, in order", () => {
  assertEquals(BUILT_IN_TEMPLATES.map((template) => template.name), [
    "Brainstorm",
    "Retrospective",
    "Kanban",
    "Flowchart starter",
    "Mind map starter",
  ]);
});

Deno.test("built-in templates: each is a fragment a paste reads, with its count of blocks", () => {
  for (const template of BUILT_IN_TEMPLATES) {
    // Through JSON, as the vault and the clipboard carry it.
    const read = readFragment(JSON.parse(JSON.stringify(template.fragment)));
    assert(read.ok, `${template.name}: ${read.ok ? "" : read.message}`);
    assertEquals(read.fragment.blocks.length, template.blocks, template.name);
    assertEquals(read.fragment.origin.board, null, template.name);
    // Only blocks every build has.
    for (const block of read.fragment.blocks) {
      assert(["frame", "sticky", "note", "shape"].includes(block.kind), block.kind);
    }
  }
});

Deno.test("built-in templates: what the list shows reads as a template, ids under builtin- and none twice", () => {
  for (const { fragment: _fragment, ...shown } of BUILT_IN_TEMPLATES) {
    assert(check(TEMPLATE, shown).ok, shown.name);
    assert(shown.id.startsWith(BUILT_IN_PREFIX) && isBuiltInId(shown.id), shown.id);
    assertEquals(builtInTemplate(shown.id)?.name, shown.name);
  }
  assertEquals(new Set(BUILT_IN_TEMPLATES.map((template) => template.id)).size, 5);
  assertEquals(new Set(BUILT_IN_TEMPLATES.map((template) => template.name)).size, 5);
});

Deno.test("built-in templates: hostile: any other id names none", () => {
  for (
    const id of ["", "builtin-", "builtin-nope", "brainstorm", "__proto__", "builtin-__proto__"]
  ) {
    assertEquals(builtInTemplate(id), undefined, id);
  }
  assert(!isBuiltInId("brainstorm"));
  assert(!isBuiltInId("Builtin-brainstorm"));
});

Deno.test("built-in templates: the lines join the blocks they name", () => {
  const flow = builtInTemplate("builtin-flowchart");
  const map = builtInTemplate("builtin-mind-map");
  assertEquals(flow?.fragment.connectors.length, 5);
  assertEquals(map?.fragment.connectors.length, 4);
  for (const template of BUILT_IN_TEMPLATES) {
    const ids = new Set(template.fragment.blocks.map((block) => block.id));
    for (const line of template.fragment.connectors) {
      assert(typeof line.from === "string" && ids.has(line.from), template.name);
      assert(typeof line.to === "string" && ids.has(line.to), template.name);
    }
  }
});
