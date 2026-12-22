/**
 * @module
 * A feature held back inside a plugin that ships, on the page (ADR-0421): the page holds what the
 * core's snapshot names under `features.unreleased`, so the held command is not shown and a menu
 * row that runs it is dropped, and the line toolbar's Insert into the line control goes while Add
 * object at the end, which reference whiteboard has and runs the same command, and the rest of the
 * bar stay (ADR-0459). The page holds nothing the core did not name, and a crafted snapshot
 * that names a prototype word, a look-alike or a plugin holds nothing back.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { CONNECTOR_SECTION_IDS, CONNECTOR_SECTIONS } from "#connectors-page";
import { PLUGIN_IDS } from "@notorious/plugins";
import type { PluginsView } from "@notorious/protocol";
import { applyPagePlugins, PAGE_PLUGINS, pageFeatureIsOn } from "../src/pagePlugins.ts";
import {
  commandIsShown,
  featureChoiceIsOn,
  shownRows,
  shownSections,
} from "../src/blocks/pluginRows.ts";
import type { CommandName, MenuRow } from "../src/blocks/shared/contract.ts";

/**
 * The held feature that owns a control and no command, and the command Add object at the end and
 * Insert into the line share.
 */
const FEATURE = "connectors.insertBlock";
const INSERT = "board.connector.insert_block";

/**
 * A held feature that owns a command, and its command.
 */
const COMMAND_FEATURE = "connectors.connectNear";
const HELD = "board.block.connect_near";

/**
 * The control ids Insert into the line and Add object at the end have on the bar.
 */
const ALONG = `${CONNECTOR_SECTION_IDS.insert}/along`;
const END = `${CONNECTOR_SECTION_IDS.insert}/end`;

/**
 * A view with every plugin on and `features` held back, as a core would send it.
 */
function view(features: readonly string[]): PluginsView {
  return {
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: [...features] },
  };
}

/**
 * Runs `body` with the page told `features`, putting every plugin and feature back on after.
 */
function withHeld(features: readonly string[], body: () => void): void {
  applyPagePlugins(view(features));
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

/**
 * The ids of the controls of the line toolbar's sections as they are shown.
 */
function controlIds(): string[] {
  return shownSections(CONNECTOR_SECTIONS).flatMap((section) =>
    section.controls.map((control) => `${section.id}/${control.id}`)
  );
}

/**
 * A menu row that runs `command`.
 */
function row(id: string, command: CommandName): MenuRow {
  return { id, label: id, does: { command, input: {} } };
}

Deno.test("a page told nothing holds nothing back: the held command and its controls are shown", () => {
  applyPagePlugins(undefined);
  assert(commandIsShown(HELD));
  assert(commandIsShown(INSERT));
  assert(pageFeatureIsOn(FEATURE));
  assert(controlIds().includes(ALONG) && controlIds().includes(END));
});

Deno.test("the snapshot's held feature takes its command and its menu row away", () => {
  withHeld([COMMAND_FEATURE], () => {
    assertFalse(commandIsShown(HELD));
    assertFalse(pageFeatureIsOn(COMMAND_FEATURE));
    const rows = [row("reverse", "board.connector.reverse"), row("near", HELD)];
    assertEquals(shownRows(rows).map((one) => one.id), ["reverse"]);
    assert(commandIsShown("board.connector.reverse"), "a command no feature owns");
  });
});

Deno.test("the held Insert into the line goes from the bar while Add object at the end and the rest stay", () => {
  const all = controlIds();
  withHeld([FEATURE], () => {
    assertFalse(pageFeatureIsOn(FEATURE));
    // The command stays: Add object at the end runs it, and the connectors' own check refuses
    // the middle while the feature is held.
    assert(commandIsShown(INSERT));
    const shown = controlIds();
    assertFalse(shown.includes(ALONG));
    assert(shown.includes(END));
    // Everything else on the line's bar stays, in its order.
    assertEquals(shown, all.filter((id) => id !== ALONG));
  });
  assertEquals(controlIds(), all, "the core opened it again");
});

Deno.test("hostile: a crafted snapshot holds back no plugin, prototype word or look-alike", () => {
  const lookAlike = `connectors.insertBl${String.fromCodePoint(0x43e)}ck`;
  withHeld(["connectors", "insertBlock", lookAlike, ...PROTOTYPE_WORDS], () => {
    assert(commandIsShown(HELD));
    assert(controlIds().includes(ALONG));
    assertEquals(PAGE_PLUGINS.snapshot().features.unreleased, []);
  });
});

Deno.test("a choice no feature names is always on, whatever its kind", () => {
  withHeld([FEATURE], () => {
    for (const id of ["rectangle", "copy", ...PROTOTYPE_WORDS]) {
      assert(featureChoiceIsOn("outline", id));
      assert(featureChoiceIsOn("row", id));
    }
  });
});

Deno.test("the rows of a version are kept: asking twice gives the same array, a change gives a new one", () => {
  const rows = [row("reverse", "board.connector.reverse"), row("near", HELD)];
  applyPagePlugins(undefined);
  const open = shownRows(rows);
  assert(open === rows && shownRows(rows) === open);
  withHeld([COMMAND_FEATURE], () => {
    const held = shownRows(rows);
    assert(held !== rows && shownRows(rows) === held);
  });
});
