/**
 * @module
 * Solve in the alpha, on the page: the words offered while a note is typed are held back
 * (`solve.suggestions`, ADR-0421), so with the core's snapshot holding them the page's host says
 * they are off and the Solve plugin hands the note's editor no list; a snapshot that holds nothing
 * (the developer switch) opens them. Solve's Help on a note's toolbar shows only while
 * `solve.help.open` is registered, which the plugin does only once the documentation's address is
 * supplied, so the shipped page offers no Help that links to nothing.
 */
import "#every-plugin-page";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { FEATURES, PLUGIN_IDS } from "@notorious/plugins";
import { joinPluginCommands, object } from "@notorious/commands";
import { applyPagePlugins, PAGE_PLUGINS, pageFeatureIsOn } from "../src/pagePlugins.ts";
import { PAGE_REGISTRY } from "../src/pageCommands/pageCommands.ts";
import { NOTE_VIEW } from "../src/blocks/note/view.ts";
import {
  SOLVE_HELP_COMMAND,
  SOLVE_HELP_SECTION,
  solveHelpIsOffered,
} from "../src/blocks/shared/solveHelpSection.ts";

/**
 * Runs `body` with every plugin on and every feature held back, as the shipped core says.
 */
function withHeld(body: () => void): void {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: FEATURES.map((feature) => feature.id) },
  });
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

Deno.test("held, the words offered while a Solve note is typed are off, and open again after", () => {
  assert(FEATURES.some((feature) => feature.id === "solve.suggestions"));
  assert(pageFeatureIsOn("solve.suggestions"), "a snapshot that holds nothing opens it");
  withHeld(() => assertFalse(pageFeatureIsOn("solve.suggestions")));
  assert(pageFeatureIsOn("solve.suggestions"));
});

Deno.test("the note's toolbar holds Solve's Help, which is hidden while its command is not registered", () => {
  assert(NOTE_VIEW.toolbar.includes(SOLVE_HELP_SECTION));
  assertEquals(SOLVE_HELP_SECTION.controls.map((control) => control.id), ["solve-help"]);
  // The shipped plugin has no documentation address yet, so it registers no Help command.
  assertEquals(PAGE_REGISTRY.get(SOLVE_HELP_COMMAND), undefined);
  assertFalse(solveHelpIsOffered());
  assert(SOLVE_HELP_SECTION.shows === solveHelpIsOffered, "the section asks the registry");
});

Deno.test("once the Help command is registered the section shows, and goes with Solve", () => {
  // Register a stand-in Help command, as the plugin does once the address is supplied, then turn
  // Solve off and on, and take the command away again.
  const withdraw = joinPluginCommands(PAGE_PLUGINS, PAGE_REGISTRY, [{
    plugin: "solve",
    commands: [{
      kind: "view",
      name: SOLVE_HELP_COMMAND,
      title: "Solve help",
      description: "Opens the Solve documentation.",
      effect: "read",
      input: object({}),
    }],
  }]);
  try {
    assert(solveHelpIsOffered());
    applyPagePlugins({
      enabled: { ...Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])), solve: false },
      pinned: [],
      unreleased: [],
    });
    assertFalse(solveHelpIsOffered(), "Solve off takes its Help with it");
  } finally {
    applyPagePlugins(undefined);
    withdraw();
  }
  assertFalse(solveHelpIsOffered());
});
