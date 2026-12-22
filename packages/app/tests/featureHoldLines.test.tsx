/**
 * @module
 * The line row the MVP holds back (ADR-0421, docs/mvp.md section 8, #1787), on the page: with the
 * core's snapshot holding it, Set as default line is absent from the registry, the palette, the
 * keys and the shortcuts sheet, while the line commands beside it stay. A snapshot that holds
 * nothing (the developer switch) brings it back. Hostile names hold and open nothing.
 */
import "#every-plugin-page";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { featureOf, featureOfCommand, FEATURES, PLUGIN_IDS } from "@notorious/plugins";
import { applyPagePlugins } from "../src/pagePlugins.ts";
import { commandIsShown } from "../src/blocks/pluginRows.ts";
import { PAGE_REGISTRY } from "../src/pageCommands/pageCommands.ts";
import { paletteRows } from "../src/commandPalette.ts";
import { sheetRows } from "../src/keyboard/shortcutSheet.ts";
import { connectorMenu } from "../src/blocks/selectionMenu.ts";
import type { SceneConnector } from "@notorious/canvas";

const COMMAND = "app.connector.set_default";

/**
 * Runs `body` with every plugin on and every feature held back (`held`), or none, as the shipped
 * core says and as a development run does.
 */
function withFeatures(held: boolean, body: () => void): void {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: held ? FEATURES.map((feature) => feature.id) : [] },
  });
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

Deno.test("the table holds Set as default line as its own entry, a one line revert", () => {
  const row = featureOf("connectors.defaultLine");
  assertEquals(row?.commands, [COMMAND]);
  assertEquals(row?.release, "unreleased");
  assertEquals(featureOfCommand(COMMAND)?.id, "connectors.defaultLine");
  assertEquals(featureOfCommand("app_connector_set_default")?.id, "connectors.defaultLine");
});

Deno.test("open, the command is registered, shown and in the palette", () => {
  withFeatures(false, () => {
    assert(PAGE_REGISTRY.get(COMMAND) !== undefined, "registered");
    assert(commandIsShown(COMMAND), "shown");
    assert(
      paletteRows(PAGE_REGISTRY, () => true, "windows").some((row) => row.name === COMMAND),
      "in the palette",
    );
  });
});

Deno.test("held, it is not registered, shown or in the palette", () => {
  withFeatures(true, () => {
    assertEquals(PAGE_REGISTRY.get(COMMAND), undefined);
    assertFalse(commandIsShown(COMMAND));
    assertFalse(
      paletteRows(PAGE_REGISTRY, () => true, "windows").some((row) => row.name === COMMAND),
    );
    // The command has no key, so the keys and the sheet never listed it: those two are proven
    // only by the controls in the next test, which show both lists are not empty.
    // The line commands beside it stay.
    assert(PAGE_REGISTRY.get("app.line.label") !== undefined, "Add text to a line stays");
    assertFalse(featureOfCommand("app.line.label") !== undefined, "no row holds the label");
  });
});

Deno.test("hostile names hold nothing and open nothing while the row is held", () => {
  withFeatures(true, () => {
    for (
      const name of [
        "__proto__",
        "constructor",
        "toString",
        `${COMMAND} `,
        "App.Connector.Set_Default",
      ]
    ) {
      assertEquals(featureOfCommand(name), undefined, name);
      assert(commandIsShown(name), name);
    }
  });
});

/**
 * A connector between two blocks.
 */
function line(id: string): SceneConnector {
  return { id, from: "a", to: "b", label: "", z: "", fromAnchor: "auto", toAnchor: "auto" };
}

Deno.test("no line menu carries the Set as default row, open or held, and the lists are not empty", () => {
  for (const held of [false, true]) {
    withFeatures(held, () => {
      for (const lines of [[], [line("c1")], [line("c1"), line("c2")]]) {
        const ids = connectorMenu(lines).sections.flat().map((row) => row.id);
        assertFalse(ids.includes("set-line-default"), `${lines.length} lines, held ${held}`);
        // Positive control: the menu is not empty, so the check above could have failed.
        assert(ids.includes("delete"), "Delete is in the menu");
      }
      // Controls for the keys and the sheet: both list rows, and neither lists this command,
      // which never had a key.
      assert(PAGE_REGISTRY.bindings().length > 0, "the keys are not empty");
      assert(sheetRows().length > 0, "the sheet is not empty");
      assertFalse(PAGE_REGISTRY.bindings().some((one) => one.command === COMMAND));
      assertFalse(sheetRows().some((row) => row.id.split(":")[0] === COMMAND));
    });
  }
});
