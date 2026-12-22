/**
 * @module
 * The board's background in the page (#222, ADR-0254): the eleven names agree across the protocol
 * and the interface; a name becomes a ground, grid dots and an ink in the theme on screen; the
 * scene takes the ground as its canvas; the host takes and gives back its custom properties; the
 * board menu offers Default and the eleven as radio rows that run `board.background.set`; contrast
 * warnings and image themes measure against the ground; and hostile names draw nothing.
 */
import { contrastRatio } from "@notorious/common";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { FALLBACK_THEME } from "@notorious/canvas";
import { BOARD_BACKGROUND_NAMES } from "@notorious/protocol";
import { BOARD_BACKGROUND_KEYS, BOARD_BACKGROUNDS, color } from "@notorious/ui";
import {
  BOARD_GROUND_CSS,
  GROUND_PROPERTIES,
  groundLook,
  groundValues,
  paintGround,
  sceneWithGround,
} from "../src/boardBackground.ts";
import {
  backgroundCalls,
  backgroundRows,
  backgroundValue,
  DEFAULT_BACKGROUND_VALUE,
} from "../src/boardBackgroundMenu.ts";
import {
  backgroundOf,
  borderContrast,
  contrastWarning,
  textContrast,
} from "../src/contrastChecks.ts";
import { mergePatches } from "../src/eventFrames.ts";
import { imageTheme } from "../src/imageTheme.ts";
import { boardMenuAction, boardMenuItems, type BoardMenuView } from "../src/titleBarMenu.ts";
import type { SceneBlock } from "@notorious/canvas";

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
 * A note or text block at the origin.
 */
function block(kind: string, style: SceneBlock["style"] = {}): SceneBlock {
  return {
    id: "b1",
    kind,
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style,
  };
}

Deno.test("background: the protocol's names are the interface's, in one order", () => {
  assertEquals([...BOARD_BACKGROUND_NAMES], [...BOARD_BACKGROUND_KEYS]);
});

Deno.test("background: a name is a ground, dots and an ink in the theme asked for", () => {
  assertEquals(groundLook("black", "light"), { ground: "#0a0a0b", dot: "#3a3a40", ink: "#ffffff" });
  assertEquals(groundLook("black", "dark")?.ground, "#000000");
  assertEquals(groundLook("light_yellow", "light")?.ink, "#000000");
  // Every background reads: its ink is black or white and contrasts 4.5:1 or better with it.
  for (const theme of ["light", "dark"] as const) {
    for (const name of BOARD_BACKGROUND_KEYS) {
      const look = groundLook(name, theme);
      assert(look !== null, name);
      assertEquals(look.ground, BOARD_BACKGROUNDS[theme][name].ground);
      assert(contrastRatio(look.ink, look.ground) >= 4.5, `${theme} ${name}`);
    }
  }
});

Deno.test("background: none, and names that are none, draw the theme's own ground", () => {
  for (const name of [null, undefined, "", "Black", "mauve", 7, ["black"], ...PROTOTYPE_WORDS]) {
    assertEquals(groundLook(name, "light"), null, String(name));
  }
  assertEquals(sceneWithGround(FALLBACK_THEME, null), FALLBACK_THEME);
});

Deno.test("background: the scene takes the ground as its canvas and the ink for the ground", () => {
  const look = groundLook("dark_gray", "light");
  assert(look !== null);
  const theme = sceneWithGround(FALLBACK_THEME, look);
  assertEquals(theme.canvas, 0x52525b);
  assertEquals(theme.groundInk, 0xffffff);
  assertEquals(theme.card, FALLBACK_THEME.card, "what sits on a fill of its own is untouched");
  assertEquals(theme.cardForeground, FALLBACK_THEME.cardForeground);
});

Deno.test("background: the host takes the ground's properties and gives them back", () => {
  const style = new Map<string, string>();
  const attributes = new Map<string, string>();
  const host = {
    style: {
      setProperty: (name: string, value: string) => void style.set(name, value),
      removeProperty: (name: string) => void style.delete(name),
    },
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    removeAttribute: (name: string) => void attributes.delete(name),
  };
  const look = groundLook("light_blue", "dark");
  assert(look !== null);
  paintGround(host, look, "light_blue");
  assertEquals([...style.keys()].sort(), [...GROUND_PROPERTIES].sort());
  assertEquals(Object.fromEntries(style), groundValues(look));
  assertEquals(attributes.get("data-ground"), "light_blue");
  paintGround(host, null, null);
  assertEquals(style.size, 0);
  assertEquals(attributes.size, 0);
  assert(BOARD_GROUND_CSS.includes("[data-ground]") && BOARD_GROUND_CSS.includes("--ground-ink"));
});

Deno.test("background: the board menu offers Default and the eleven, one checked, each a command", () => {
  const rows = backgroundRows("dark_gray", "light");
  const labels = rows.map((row) => typeof row === "string" ? row : String(row.label));
  assertEquals(labels.length, 12);
  assertEquals(labels[0], "Default");
  assertEquals(labels[4], "Dark gray");
  const checked = rows.flatMap((row) =>
    typeof row !== "string" && row.checked === true ? [String(row.label)] : []
  );
  assertEquals(checked, ["Dark gray"]);
  // None, and a name no build knows, check Default.
  for (const current of [null, undefined, "mauve", "__proto__"]) {
    const only = backgroundRows(current, "dark").flatMap((row) =>
      typeof row !== "string" && row.checked === true ? [String(row.label)] : []
    );
    assertEquals(only, ["Default"], String(current));
  }
  // It sits under Board, and a chosen row runs the registered command.
  const board = boardMenuItems({ ...VIEW, background: "black" }).find((item) =>
    typeof item !== "string" && item.value === "board"
  );
  assert(typeof board !== "string" && Array.isArray(board?.items));
  assert(board.items.some((item) => typeof item !== "string" && item.label === "Background color"));
  assertEquals(
    boardMenuAction({ value: backgroundValue("dark_gray"), checked: true }, VIEW),
    {
      kind: "page",
      call: { command: "board.background.set", input: { name: "dark_gray" } },
    },
  );
  assertEquals(
    boardMenuAction({ value: DEFAULT_BACKGROUND_VALUE, checked: true }, VIEW),
    { kind: "page", call: { command: "board.background.set", input: { name: null } } },
  );
  assertEquals(backgroundCalls().size, 12);
});

Deno.test("background: a hostile row value runs nothing", () => {
  for (
    const value of ["board.background.__proto__", "board.background.", "board.background.Black"]
  ) {
    assertEquals(boardMenuAction({ value, checked: true }, VIEW), null, value);
  }
});

Deno.test("background: contrast is measured against the background in each theme", () => {
  // A text block has no fill, so its words sit on the ground.
  assertEquals(backgroundOf(block("textBlock"), "light"), color("canvas", "light"));
  assertEquals(backgroundOf(block("textBlock"), "light", "black"), "#0a0a0b");
  assertEquals(backgroundOf(block("textBlock"), "dark", "black"), "#000000");
  // A note keeps its own fill whatever the ground.
  assertEquals(backgroundOf(block("note"), "light", "black"), backgroundOf(block("note"), "light"));
  // Black text is fine in light on the theme's ground and has nothing under it on a black one.
  assert((textContrast([block("textBlock")], "#000000")?.light ?? 0) >= 4.5);
  const onBlack = textContrast([block("textBlock")], "#000000", "black");
  assert((onBlack?.light ?? 99) < 1.1 && (onBlack?.dark ?? 99) < 1.1, JSON.stringify(onBlack));
  assert(
    contrastWarning("textColor", "#000000", [block("textBlock")], "black")
      ?.includes("1.0:1 in light") === true,
  );
  // The same text color on the light yellow ground reads in light.
  const light = textContrast([block("textBlock")], "#000000", "light_yellow");
  assert((light?.light ?? 0) >= 4.5);
  // A border too.
  const faint = borderContrast("#52525b", "dark_gray");
  assert((faint?.light ?? 99) < 1.05, "the same color as the ground is invisible");
  assert(contrastWarning("border", "#52525b", [], "dark_gray")?.includes("A border") === true);
  // A name that is no background is the theme's ground.
  assertEquals(backgroundOf(block("textBlock"), "light", "__proto__"), color("canvas", "light"));
});

Deno.test("background: an image in a named theme is painted on the background in that theme", () => {
  const screen = FALLBACK_THEME;
  assertEquals(imageTheme("current", screen, "black"), screen, "the screen's theme has it already");
  assertEquals(imageTheme("light", screen, "black").canvas, 0x0a0a0b);
  assertEquals(imageTheme("dark", screen, "black").canvas, 0x000000);
  assertEquals(imageTheme("dark", screen, "black").groundInk, 0xffffff);
  // With none, or a name that is none, the theme's own ground and no ground ink.
  for (const name of [null, undefined, "mauve", "__proto__"]) {
    const plain = imageTheme("dark", screen, name);
    assertEquals(plain.groundInk, undefined, String(name));
    assertEquals(plain.canvas, imageTheme("dark", screen).canvas, String(name));
  }
});

Deno.test("background: patches merged in one frame keep the last background any carried", () => {
  const patch = (seq: number, fields: Record<string, unknown>) => ({
    board: "01JB8Q00000000000000000BRD",
    seq,
    blocks: [],
    removed: [],
    connectors: [],
    disconnected: [],
    ...fields,
  });
  // A first patch sets it, a second says nothing, a third clears it: the last word is none.
  const merged = mergePatches([
    patch(2, { background: "black" }),
    patch(3, {}),
    patch(4, { background: null }),
  ]);
  assertEquals(merged?.background, null);
  assertEquals(merged?.seq, 4);
  // Set, then silence: it stays set, and with no patch naming it, it is left out.
  assertEquals(mergePatches([patch(2, { background: "gray" }), patch(3, {})])?.background, "gray");
  assertEquals(
    Object.hasOwn(mergePatches([patch(2, {}), patch(3, {})]) ?? {}, "background"),
    false,
  );
});
