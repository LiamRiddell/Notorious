/**
 * @module
 * The vault's templates on Home (#228, ADR-0232, ADR-0242): New board offers From a template
 * with the built-in templates and the vault's own by name, and nothing more when it keeps none;
 * each row says how many blocks it holds. The starting points and this menu stay the core's with
 * the templates plugin on or off (ADR-0380); opening and placing a template from the board are
 * the plugin's, tested in `packages/plugin-templates`.
 */
import { assertEquals } from "@std/assert";
import type { Template } from "@notorious/protocol";
import { blocksLine } from "../src/templateList.ts";
import { startingMenu } from "../src/vaultHome/vaultHome.tsx";

/**
 * A template named `name`, holding `blocks` blocks.
 */
function template(id: string, name: string, blocks = 1, description = ""): Template {
  return { id, name, description, blocks };
}

Deno.test("templates: a row says how many blocks the template holds", () => {
  assertEquals(blocksLine(1), "1 block");
  assertEquals(blocksLine(2), "2 blocks");
  assertEquals(blocksLine(12000), "12,000 blocks");
});

Deno.test("templates: New board offers the vault's templates by name, after the starting points", () => {
  const started: string[] = [];
  const made: string[] = [];
  const templates = [
    template("a", "Retro", 6, "Went well, to change"),
    template("b", "Weekly plan", 4),
  ];
  const entries = startingMenu(
    (point) => started.push(point),
    templates,
    (picked) => made.push(picked.id),
  );
  const last = entries.at(-1);
  assertEquals(last?.label, "From a template");
  assertEquals(entries.at(-2)?.separator, true);
  // The built-in ones first, then a line, then the vault's own.
  assertEquals(last?.items?.map((item) => item.separator === true ? "-" : item.label), [
    "Brainstorm",
    "Retrospective",
    "Kanban",
    "Flowchart starter",
    "Mind map starter",
    "-",
    "Retro",
    "Weekly plan",
  ]);
  assertEquals(last?.items?.slice(-2).map((item) => item.description), [
    "Went well, to change",
    "4 blocks",
  ]);
  last?.items?.at(-1)?.run?.();
  last?.items?.[2]?.run?.();
  assertEquals(made, ["b", "builtin-kanban"]);
  // With none of the vault's own, the built-in ones stand alone; with no way to make a board
  // from a template, only the starting points are offered.
  const plain = startingMenu(() => {});
  const builtOnly = startingMenu(() => {}, [], () => {}).at(-1)?.items ?? [];
  assertEquals(builtOnly.length, 5);
  assertEquals(builtOnly.some((item) => item.separator === true), false);
  assertEquals(startingMenu(() => {}, templates).length, plain.length);
  assertEquals(plain.some((entry) => entry.label === "From a template"), false);
  assertEquals(started, []);
});
