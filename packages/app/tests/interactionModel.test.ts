import "#every-plugin-page";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { EVERY_PLUGIN_REFUSALS } from "#every-plugin-page";
import { BLOCK_KINDS, blockDefinition, NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { BLOCK_VIEWS, joinBlockViews, viewsInOrder } from "../src/blocks/registry.ts";
import { viewRowProblem } from "../src/blocks/interactionModel.ts";
import { addedRequest, typedRequest } from "../src/editing/entryRequests.ts";

/**
 * A block of `kind` with nothing else set.
 */
function block(kind: string): SceneBlock {
  return {
    id: "b1",
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "Plan",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

Deno.test("interaction model: every composed kind's view agrees with its row", () => {
  assertEquals(EVERY_PLUGIN_REFUSALS, { handlers: [], repeated: [], kinds: [] });
  const views = viewsInOrder();
  assert(views.length > 8, "every plugin's view joined");
  for (const view of views) assertEquals(viewRowProblem(view), null, view.kind);
  // A kind the protocol lists that has a definition has a view: none passes by having no row.
  for (const kind of BLOCK_KINDS) {
    if (blockDefinition(kind) === undefined) continue;
    assert(views.some((view) => view.kind === kind), kind);
  }
});

Deno.test("interaction model: typing and adding follow the row, for every kind", () => {
  const facts = viewsInOrder().map((view) => [
    view.kind,
    typedRequest(block(view.kind), "a")?.entry ?? null,
    addedRequest(view.kind) === null ? "select" : "edit",
  ]);
  for (const [kind, typed, added] of facts) {
    const row = blockDefinition(kind)?.interaction;
    assertEquals(typed ?? "none", row?.typing, `${kind} typing`);
    assertEquals(added, row?.onCreate, `${kind} on create`);
  }
});

Deno.test("interaction model: a typed key seeds the edit, an IME's first press seeds nothing", () => {
  assertEquals(typedRequest(block("textBlock"), "x"), {
    field: "text",
    entry: "replace",
    seed: "x",
  });
  assertEquals(typedRequest(block("textBlock"), ""), { field: "text", entry: "select-all" });
  // A note's body keeps its text: the key goes at its end, the one named exception (T4).
  assertEquals(typedRequest(block("note"), "x"), { field: "text", entry: "append", seed: "x" });
  assertEquals(typedRequest(block("note"), ""), { field: "text", entry: "end" });
  assertEquals(typedRequest(undefined, "x"), null);
  assertEquals(typedRequest(block("__proto__"), "x"), null);
  assertEquals(addedRequest("__proto__"), null);
  assertEquals(addedRequest("nоte"), null, "a look-alike letter names no kind");
});

Deno.test("interaction model: a view that does what its row does not declare is refused", () => {
  const note = BLOCK_VIEWS.note;
  assertStringIncludes(viewRowProblem({ ...note, editing: null }) ?? "", "no editing");
  const opens = BLOCK_VIEWS.boardLink.opens;
  assertStringIncludes(viewRowProblem({ ...note, opens }) ?? "", "action");
  const linkCard = BLOCK_VIEWS.linkCard;
  assertStringIncludes(viewRowProblem({ ...linkCard, opens: null }) ?? "", "no action");
  // A link card renames its title in place, so its row declares text and its view an editor; a
  // view that gives the editor up while the row declares the title is refused.
  assertEquals(viewRowProblem(linkCard), null);
  assertStringIncludes(viewRowProblem({ ...linkCard, editing: null }) ?? "", "no editing");
  const text = BLOCK_VIEWS.textBlock;
  assertStringIncludes(viewRowProblem({ ...text, tool: null }) ?? "", "add tool");
  // Joining refuses it by its kind, and the shown view stays the one that agrees.
  assertEquals(joinBlockViews([{ ...text, editing: null }]), ["textBlock"]);
  assertEquals(viewsInOrder().find((view) => view.kind === "textBlock"), text);
});
