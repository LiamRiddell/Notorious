/**
 * @module
 * The connectors' rows the alpha holds back (ADR-0421, fiveStars 30), on the page: with the
 * core's snapshot holding them, the line bar has no flow picker, the block menu has no Collapse
 * flow, Expand flow, Delete and reconnect or Connect row, the board menu's Preferences have no
 * Connect near, and moving blocks joins nothing. Everything else on those surfaces stays, and the
 * developer switch (a snapshot that holds nothing) brings each back.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { CONNECTOR_SECTION_IDS, CONNECTOR_SECTIONS, proximityCalls } from "#connectors-page";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { FEATURES, PLUGIN_IDS } from "@notorious/plugins";
import type { NuiMenuItem } from "@notorious/ui/kit";
import { applyPagePlugins } from "../src/pagePlugins.ts";
import { commandIsShown, shownRows, shownSections } from "../src/blocks/pluginRows.ts";
import type { MenuRow } from "../src/blocks/shared/contract.ts";
import { boardMenuItems, type BoardMenuView } from "../src/titleBarMenu.ts";

/**
 * The connectors' features this change holds back.
 */
const HELD = FEATURES.filter((feature) => feature.plugin === "connectors").map((one) => one.id);

/**
 * Runs `body` with every plugin on and `held` held back, as the core says, and puts the page back.
 */
function withHeld(held: readonly string[], body: () => void): void {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: [...held] },
  });
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

/**
 * The block menu's rows this change holds, as the menu builds them, and one it keeps.
 */
const ROWS: readonly MenuRow[] = [
  { id: "fold", label: "Collapse flow", does: { command: "board.block.fold", input: {} } },
  { id: "unfold", label: "Expand flow", does: { command: "board.block.fold", input: {} } },
  { id: "delete.reconnect", label: "Delete", does: { command: "board.block.remove", input: {} } },
  {
    id: "connect.many",
    label: "Connect",
    does: { command: "board.connector.add_many", input: {} },
  },
  { id: "duplicate", label: "Duplicate", does: { command: "board.block.duplicate", input: {} } },
];

/**
 * Every value in a board menu's rows, submenus included.
 */
function values(items: readonly NuiMenuItem[]): string[] {
  return items.flatMap((item) =>
    typeof item === "string" ? [] : [
      ...(typeof item.value === "string" ? [item.value] : []),
      ...(Array.isArray(item.items) ? values(item.items) : []),
    ]
  );
}

const VIEW: BoardMenuView = {
  grid: "dots",
  snap: false,
  minimap: true,
  canUndo: false,
  canRedo: false,
  selected: 0,
  theme: "system",
};

/**
 * The line bar's controls as shown, each as its section and its id.
 */
function lineControls(): string[] {
  return shownSections(CONNECTOR_SECTIONS).flatMap((section) =>
    section.controls.map((control) => `${section.id}/${control.id}`)
  );
}

/**
 * A sticky that moved.
 */
const STICKY: SceneBlock = {
  id: "s1",
  kind: "sticky",
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  title: "",
  text: "",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: NO_STYLE,
};

Deno.test("the connectors hold seven line features for 0.39.0, and two for later", () => {
  assertEquals(
    HELD.length,
    9,
    "with Insert block into a line, the mind maps and Set as default line",
  );
  for (const feature of FEATURES.filter((one) => one.plugin === "connectors")) {
    assertEquals(
      feature.returnsIn,
      feature.id === "connectors.mindMap" || feature.id === "connectors.defaultLine"
        ? "later"
        : "0.39.0",
      feature.id,
    );
  }
});

Deno.test("held, the line bar loses the flow picker and keeps every other control", () => {
  const all = lineControls();
  withHeld(HELD, () => {
    const shown = lineControls();
    assertFalse(shown.includes(`${CONNECTOR_SECTION_IDS.style}/flow`));
    assertEquals(
      shown,
      // Insert into the line goes with Insert block's hold; Add object at the end, the reference
      // whiteboard's, stays (ADR-0459).
      all.filter((id) =>
        id !== `${CONNECTOR_SECTION_IDS.style}/flow` &&
        id !== `${CONNECTOR_SECTION_IDS.insert}/along`
      ),
    );
  });
  assert(lineControls().includes(`${CONNECTOR_SECTION_IDS.style}/flow`), "opened again");
});

Deno.test("held, the block menu loses its four rows and keeps Duplicate", () => {
  withHeld(HELD, () => {
    assertEquals(shownRows(ROWS).map((row) => row.id), ["duplicate"]);
    assert(commandIsShown("board.block.fold"), "the core's fold command stays for agents");
    assert(commandIsShown("board.connector.add_many"), "the many connect command stays");
  });
  assertEquals(shownRows(ROWS).length, ROWS.length);
});

Deno.test("held, Preferences lose Connect near, and moving blocks joins nothing", () => {
  assert(values(boardMenuItems(VIEW)).includes("preferences.proximity"));
  assertEquals(proximityCalls([{ id: "s1" }], [STICKY]).length, 1);
  withHeld(HELD, () => {
    const shown = values(boardMenuItems(VIEW));
    assertFalse(shown.includes("preferences.proximity"));
    assert(shown.includes("preferences.spelling"), "Check spelling stays");
    assertEquals(proximityCalls([{ id: "s1" }], [STICKY]), []);
    assertFalse(commandIsShown("board.block.connect_near"));
    assertFalse(commandIsShown("app.view.connector_preview_style"));
  });
});
