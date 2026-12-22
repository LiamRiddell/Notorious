/**
 * @module
 * The shape's right-click menu as the app composes it (#1895, shape.md §7): its three rows (Edit,
 * Change shape, Reset size) then Flip on top, then every shared group in the one order every kind
 * shares. That each row is one undo step is `apps/desktop/tests/shapeMenuUndo.test.ts`.
 */
import "#every-plugin-model";
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import { selectionMenu } from "@notorious/app";
import { composePage } from "@notorious/app/page";
import type { MenuRow } from "@notorious/app/plugin";
import { shapeMenuRows } from "@notorious/plugin-shapes";
import { PAGE_PLUGIN_PACKAGES } from "../page.ts";

// The menu reads the shape's definition and its plugins through the page's composition.
composePage(PAGE_PLUGIN_PACKAGES);

/**
 * A shape `w` by `h`, a rectangle unless `style` names another outline.
 */
function shape(w = 240, h = 160, style: SceneBlock["style"] = NO_STYLE): SceneBlock {
  return {
    id: "a",
    kind: "shape",
    x: 100,
    y: 100,
    w,
    h,
    title: "",
    text: "Plan",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style,
  };
}

/**
 * The ids of every section's rows, submenus left closed.
 */
function sectionIds(blocks: readonly SceneBlock[]): string[][] {
  const menu = selectionMenu(shapeMenuRows(blocks), blocks, {
    lockedBy: () => undefined,
    covers: true,
  });
  return menu.sections.map((rows) => rows.map((row) => row.id));
}

Deno.test("shape menu composed: its three rows and Flip on top, then the shared order", () => {
  // The whole menu of one shape, submenus closed: its own rows on top, then the shared groups
  // every kind shares (rule N1) in their one order.
  assertEquals(sectionIds([shape()]), [
    ["edit", "shape-type", "shape-reset-size", "flip"],
    ["copy", "cut", "paste", "copy-link", "copy-image", "duplicate", "delete"],
    ["comment"],
    ["copy-style", "clear-content"],
    ["arrange"],
    ["link-to", "lock", "frame"],
    ["save-template", "export"],
    ["info"],
  ]);
  // Two shapes: no Edit, which opens one, and the rest stay in order.
  const two = sectionIds([shape(), { ...shape(), id: "b" }])[0];
  assertEquals(two, ["shape-type", "shape-reset-size", "flip"]);
  // Flip holds both flips, as its own submenu.
  const menu = selectionMenu(shapeMenuRows([shape()]), [shape()], {
    lockedBy: () => undefined,
    covers: true,
  });
  const flip = menu.sections[0]?.find((row) => row.id === "flip");
  const does = flip?.does;
  assert(does !== undefined && "items" in does);
  assertEquals(does.items.map((row: MenuRow) => row.id), ["flip-horizontal", "flip-vertical"]);
});
