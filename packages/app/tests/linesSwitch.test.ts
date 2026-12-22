/**
 * @module
 * The line's editing view follows the connectors plugin's switch (ADR-0397): with the plugin on, a
 * selected line offers the plugin's toolbar and menu rows, a label opens for typing, a dropped
 * line opens the picker and blocks brought close are joined; with it off, none of them is there,
 * the line tool and the gestures' commands are refused by name, and a dropped line is let go. The
 * same board's editors open again once the plugin is turned back on, with no reload. A plugin
 * whose line toolbar is malformed is refused when the page is composed, and the plugin composed
 * first keeps the board's lines.
 */
import "#every-plugin-model";
import { CONNECTOR_SECTIONS, LINES_VIEW } from "#connectors-page";
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { PLUGIN_IDS } from "@notorious/plugins";
import type { PluginsView } from "@notorious/protocol";
import { applyPagePlugins, toolIsOn } from "../src/pagePlugins.ts";
import { connectorMenu } from "../src/blocks/selectionMenu.ts";
import { commandIsShown } from "../src/blocks/pluginRows.ts";
import { ConnectorOffers } from "../src/connectorOffers.ts";
import {
  composePage,
  makeLabelEdits,
  makeLineDrops,
  shownLines,
} from "../src/plugins/pageComposition.ts";
import type { LabelEditHost, LabelEditor, LineDropHost } from "../src/plugins/linesPart.ts";
import type { ToolbarSection } from "../src/blocks/shared/contract.ts";

/**
 * Every plugin on but `off`.
 */
function view(off: readonly string[]): PluginsView {
  const enabled = PLUGIN_IDS.map((id) => [id, !off.includes(id)]);
  return { enabled: Object.fromEntries(enabled), pinned: [] };
}

/**
 * Runs `body` with the connectors plugin off, turning every plugin back on after.
 */
function withLinesOff(body: () => void): void {
  applyPagePlugins(view(["connectors"]));
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

/**
 * A stored line between two blocks.
 */
const LINE: SceneConnector = { id: "c1", from: "a", to: "b", label: "" };

/**
 * A sticky the dropped line starts from.
 */
const START: SceneBlock = {
  id: "a",
  kind: "sticky",
  x: 0,
  y: 0,
  w: 220,
  h: 200,
  title: "",
  text: "",
  parent: null,
  collapsed: false,
  style: NO_STYLE,
  z: "V",
  locked: false,
  lockedBy: null,
};

/**
 * A drawn label that only keeps its text.
 */
class FakeLabel implements LabelEditor {
  textContent: string | null = "";
  focus(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
  contains(): boolean {
    return false;
  }
}

/**
 * A label edit host over one line, logging what opened.
 */
function labelHost(log: string[]): LabelEditHost {
  return {
    open: (connector) => {
      log.push(`open ${connector}`);
      return new FakeLabel();
    },
    close: () => void log.push("close"),
    labels: () => [],
    run: () => Promise.resolve({ ok: true, seq: 1 }),
    later: () => () => {},
    refusal: (outcome) => outcome.code,
    say: (message) => void log.push(`say ${message}`),
    leaveBlockEdit: () => {},
    focusBoard: () => {},
    caret: () => {},
    copy: () => {},
    newLabelId: () => "l1",
  };
}

/**
 * A drop picker host over one start block, logging what it is asked.
 */
function dropHost(log: string[]): LineDropHost {
  return {
    block: (id) => id === START.id ? START : undefined,
    blocks: () => [START],
    run: (calls) => {
      log.push(`run ${calls.map((call) => call.command).join(" ")}`);
      return Promise.resolve(true);
    },
    endDroppedLine: () => void log.push("end"),
    select: () => {},
    selectConnectors: () => {},
    editAdded: () => {},
    say: (message) => void log.push(`say ${message}`),
    focusBoard: () => {},
    pick: () => void log.push("pick"),
    newId: (letter) => `${letter}1`,
  };
}

const DROP = { from: "a", fromAnchor: "bottom", point: { x: 100, y: 500 } } as const;

Deno.test("lines switch: with the plugin on, a line offers its toolbar, rows, label and picker", async () => {
  assertEquals(shownLines(), LINES_VIEW);
  const rows = connectorMenu([LINE]).sections.flat().map((row) => row.id);
  assert(rows.includes("line-label") && rows.includes("line-type"), rows.join(" "));
  const offers = new ConnectorOffers({ connectorSelection: () => ["c1"], connector: () => LINE });
  assertEquals(offers.offer()?.sections, CONNECTOR_SECTIONS);
  const log: string[] = [];
  assert(makeLabelEdits(labelHost(log)).enter("c1", null, 0.5));
  const drops = makeLineDrops(dropHost(log));
  drops.dropped(DROP, { x: 1, y: 1 });
  assertEquals(drops.entries(DROP).length > 0, true, "the picker offers kinds");
  await drops.closed(DROP);
  assertEquals(log, ["open c1", "pick", "run board.connector.add", "end"]);
  assertEquals(shownLines()?.nearCalls([{ id: "a" }], [START]).length, 1);
});

Deno.test("lines switch: with the plugin off, nothing on a line can be edited", async () => {
  const log: string[] = [];
  const labels = makeLabelEdits(labelHost(log));
  const drops = makeLineDrops(dropHost(log));
  const offers = new ConnectorOffers({ connectorSelection: () => ["c1"], connector: () => LINE });
  withLinesOff(() => {
    assertEquals(shownLines(), undefined);
    assertEquals(connectorMenu([LINE]).sections, [], "no menu rows");
    assertEquals(connectorMenu([{ ...LINE, locked: true }]).sections, [], "no Unlock either");
    assertEquals(offers.offer(), null, "no toolbar");
    assertFalse(labels.enter("c1", null, 0.5), "no label editor");
    drops.dropped(DROP, { x: 1, y: 1 });
    assertEquals(drops.entries(DROP), [], "no picker");
    assertFalse(toolIsOn("connect"), "no line tool");
    // The canvas's gestures stay the core's and name the plugin's commands, refused by name.
    for (
      const command of [
        "board.connector.add",
        "board.connector.reconnect",
        "board.connector.waypoints.set",
        "board.connector.label",
        "board.block.connect_near",
      ]
    ) assertFalse(commandIsShown(command), command);
  });
  await Promise.resolve();
  assertEquals(log, ["end"], "a dropped line is let go: nothing opened, nothing run");
  // Turned back on, the same board's editors open again with no reload.
  assert(labels.enter("c1", null, 0.5));
  assertEquals(log.at(-1), "open c1");
});

Deno.test("lines switch: a malformed line toolbar is refused, and the first plugin keeps the lines", () => {
  const [first] = CONNECTOR_SECTIONS;
  assert(first !== undefined);
  // One id, a prototype name, declared twice: once with its controls and once with none. A
  // plugin is composed once, so one composition is checked.
  const word = "__proto__";
  const malformed: ToolbarSection[] = [{ ...first, id: word }, {
    ...first,
    id: word,
    controls: [],
  }];
  const refusals = composePage([{
    plugin: "tags",
    commands: { plugin: "tags", commands: [] },
    lines: { ...LINES_VIEW, toolbar: malformed },
  }]);
  assert(refusals.kinds.includes("connector"), JSON.stringify(refusals));
  assertEquals(shownLines(), LINES_VIEW);
});
