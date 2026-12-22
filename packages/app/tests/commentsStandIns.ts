/**
 * @module
 * A stand-in for the comments plugin's keyed command (ADR-0374) in the page's keyboard tests: the
 * page's dispatcher, key map and scope rules are the core's, and `app.comments.toggle` with its
 * Shift+C is the comments plugin's, which no package here may import. The stand-in has the plugin
 * command's name, input and key, and its handler sets the board store's `commentsShown` as the
 * plugin's does. Importing this module composes the page with it and turns the plugin on; the
 * plugin's own handler is tested in `packages/plugin-comments`, and composed in
 * `apps/desktop/plugins/tests/composition.test.ts`.
 */
import { declareCommands } from "./declaredCommands.ts";
import { SHOWN_INPUT, type ViewCommand } from "@notorious/commands";
import { PAGE_PLUGINS } from "../src/pagePlugins.ts";
import { composePage } from "../src/plugins/pageComposition.ts";
import { useBoardStore } from "../src/store/boardStore.ts";

/**
 * The stand-in for Show or hide comments, on Shift+C over the board.
 */
const TOGGLE: ViewCommand = {
  kind: "view",
  name: "app.comments.toggle",
  title: "Show or hide comments",
  description: "Stands in for app.comments.toggle.",
  effect: "write",
  input: SHOWN_INPUT,
  keys: [{ keys: "Shift+C", when: "board" }],
};

declareCommands(
  "comments",
  [],
  ["board.comment.", "app.comment.", "app.comments."],
);

composePage([{
  plugin: "comments",
  commands: { plugin: "comments", commands: [TOGGLE] },
  handlers: {
    "app.comments.toggle": {
      run: (input: unknown) => {
        const store = useBoardStore.getState();
        store.setCommentsShown(SHOWN_INPUT.read(input, "input").visible ?? !store.commentsShown);
      },
    },
  },
}]);
PAGE_PLUGINS.set("comments", true);
