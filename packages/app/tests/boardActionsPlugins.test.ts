/**
 * @module
 * What a menu row or a toolbar control runs (`runBoardAction`, ADR-0051, ADR-0374): a shared view
 * command and a plugin package's view command run through the page's command runner, the plugin's
 * only while its plugin is on, and an edit runs on the board as one change. Boundary: with the
 * plugin off its command goes to the board, which refuses it by name as any unknown command.
 */
import "#every-plugin-model";
import { assertEquals } from "@std/assert";
import { object, optional, text, type ViewCommand } from "@notorious/commands";
import { runBoardAction } from "../src/boardActions.ts";
import type { CommandName } from "../src/blocks/shared/contract.ts";
import { composePage } from "../src/plugins/pageComposition.ts";
import { PAGE_PLUGINS } from "../src/pagePlugins.ts";
import { declareCommands } from "./declaredCommands.ts";

/**
 * Runs the row `command` with `input` and says where it went: `page` or `board`.
 */
function ranOn(command: CommandName, input: Record<string, unknown> = {}): string[] {
  const went: string[] = [];
  runBoardAction({ command, input }, undefined, {
    selection: [],
    run: (calls) => void went.push(`board ${calls.map((call) => call.command).join(",")}`),
    edit: () => void went.push("edit"),
    command: (name) => void went.push(`page ${name}`),
    add: () => void went.push("add"),
  });
  return went;
}

/**
 * A stand-in for the comments plugin's Add comment, as its package hands it to the page.
 */
const ADD_COMMENT: ViewCommand = {
  kind: "view",
  name: "app.comment.add",
  title: "A stand-in",
  description: "A stand-in for a plugin package's view command.",
  effect: "write",
  input: object({ block: optional(text({ max: 64 })) }),
};

Deno.test("board actions: a plugin package's view command runs on the page while its plugin is on", () => {
  // The comments plugin owns its commands through its model entry (#1717), as the stand-in declares.
  declareCommands("comments", [], ["board.comment.", "app.comment.", "app.comments."]);
  composePage([{
    plugin: "comments",
    commands: { plugin: "comments", commands: [ADD_COMMENT] },
    handlers: { "app.comment.add": { run: () => {} } },
  }]);
  PAGE_PLUGINS.set("comments", true);
  assertEquals(ranOn("app.comment.add", { block: "n1" }), ["page app.comment.add"]);
  // Off, it is no command the page runs, and the board refuses it as it does any unknown name.
  PAGE_PLUGINS.set("comments", false);
  assertEquals(ranOn("app.comment.add"), ["board app.comment.add"]);
  PAGE_PLUGINS.set("comments", true);
});

Deno.test("board actions: a shared view command runs on the page and an edit on the board", () => {
  assertEquals(ranOn("app.view.zoom_in"), ["page app.view.zoom_in"]);
  assertEquals(ranOn("board.block.lock", { ids: ["n1"] }), ["board board.block.lock"]);
  assertEquals(ranOn("board.selection.all"), ["page board.selection.all"]);
});
