/**
 * @module
 * What the groups plugin hands the page (#1544, ADR-0364 addendum, ADR-0392): the group kind, whole,
 * as one drawing and one view of the kind its manifest owns, the view holding the core's definition;
 * its four commands, every one a command its manifest owns; and the handlers of its two view
 * commands. It hands the model nothing: the group's definition is the core's. The drawing draws
 * nothing and is never hit, and the view has no tool, nothing to edit and Ungroup on its toolbar.
 * Hostile: the plugin is no other kind's owner, and no command it hands in belongs to another
 * plugin.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { createRegistry } from "@notorious/commands";
import { canvasWords, FALLBACK_THEME } from "@notorious/canvas/plugin";
import { BLOCK_KINDS, blockDefinition, GROUP, NO_STYLE } from "@notorious/model/blocks";
import { kindsOf, pluginOf, pluginOfCommand, pluginOfKind } from "@notorious/plugins";
import { composePage } from "@notorious/app/page";
import {
  GROUP_DRAWING,
  GROUP_HANDLERS,
  GROUP_KIND,
  GROUP_MENU_ROWS,
  GROUP_VIEW,
  GROUPS_COMMANDS,
  GROUPS_PAGE,
  PACKAGE_NAME,
  UNGROUP_SECTION,
} from "../module.ts";

Deno.test("the groups plugin hands the page the group kind, whole, its commands and handlers", () => {
  assertEquals(GROUPS_PAGE.plugin, "groups");
  assert(GROUPS_PAGE.commands === GROUPS_COMMANDS);
  assert(GROUPS_PAGE.handlers === GROUP_HANDLERS);
  assertEquals(GROUPS_PAGE.blockKinds, [GROUP_KIND]);
  assert(GROUP_KIND.drawing === GROUP_DRAWING && GROUP_KIND.view === GROUP_VIEW);
  assertEquals([GROUP_KIND.kind, GROUP_DRAWING.kind, GROUP_VIEW.kind], ["group", "group", "group"]);
  // Its selection box stands off its members, as the reference whiteboard pads a group's (parity
  // pass 9).
  assertEquals(GROUP_DRAWING.selectionOffset, "outset");
  assert(GROUP_VIEW.definition === GROUP, "the core's definition, not a copy");
  assert(blockDefinition("group") === GROUP, "the model knows the group with no part joined");
  assertEquals(GROUPS_PAGE.model, undefined, "the group's definition is the core's");
  for (const part of ["boardPart", "boardViews", "viewMenu", "editMenu"] as const) {
    assertEquals(GROUPS_PAGE[part], undefined, part);
  }
  assert(Object.isFrozen(GROUPS_PAGE) && Object.isFrozen(GROUP_KIND));
});

Deno.test("the groups plugin's commands and handlers are its own, each once", () => {
  for (const command of GROUPS_COMMANDS.commands) {
    assertEquals(pluginOfCommand(command.name), "groups", command.name);
  }
  assertEquals(GROUPS_COMMANDS.commands.map((command) => command.kind), [
    "edit",
    "edit",
    "view",
    "view",
  ]);
  const views = GROUPS_COMMANDS.commands.filter((command) => command.kind === "view");
  assertEquals(Object.keys(GROUP_HANDLERS), views.map((command) => command.name));
  assert(Object.isFrozen(GROUPS_COMMANDS) && Object.isFrozen(GROUP_HANDLERS));
});

Deno.test("the manifest names this package and owns the group, and only the group", () => {
  assertEquals(pluginOf("groups")?.codePackage, PACKAGE_NAME);
  assertEquals(kindsOf("groups"), ["group"]);
  const owned = BLOCK_KINDS.filter((kind) => pluginOfKind(kind) === "groups");
  assertEquals(owned, (GROUPS_PAGE.blockKinds ?? []).map((part) => part.kind));
  for (const word of PROTOTYPE_WORDS) assertEquals(pluginOfKind(word), undefined, word);
});

Deno.test("the group draws nothing, is never hit and leaves the minimap's look plain", () => {
  const group = {
    id: "g",
    kind: "group",
    x: 0,
    y: 0,
    w: 400,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
  // No grip and no edit on a click: the members draw and take the presses. Its header shows only
  // while it is selected or hovered, and reads "Group" (ADR-0455).
  assertEquals([GROUP_DRAWING.grip, GROUP_DRAWING.clickEdits], [null, false]);
  assertEquals(GROUP_DRAWING.nameLabel?.atRest, false);
  assertEquals(GROUP_DRAWING.nameLabel?.icon, "square-dashed-mouse-pointer");
  assertEquals(GROUP_DRAWING.nameLabel?.text({ ...group, title: "<b>x</b>" }).text, "Group");
  // The word is the canvas's, read when the header is drawn, so the page's catalog changes it.
  assertEquals(GROUP_DRAWING.nameLabel?.text(group).text, canvasWords().groupName());
  assertEquals(GROUP_DRAWING.textLook(group, FALLBACK_THEME), { title: null, body: null });
  assertEquals(GROUP_DRAWING.originalSize(group), null);
  assertEquals(GROUP_DRAWING.hits?.(group, { x: 10, y: 10 }, 4), false);
  assertEquals(GROUP_DRAWING.mapLook(group, FALLBACK_THEME).outline, false);
});

Deno.test("the group's view has no tool and nothing to edit, and Ungroup on its bar", () => {
  assertEquals([GROUP_VIEW.tool, GROUP_VIEW.editing, GROUP_VIEW.opens], [null, null, null]);
  assertEquals(GROUP_VIEW.makes, []);
  assert(GROUP_VIEW.toolbar.includes(UNGROUP_SECTION));
  const [control] = UNGROUP_SECTION.controls;
  assert(control !== undefined && "command" in control.action);
  assertEquals(control.action.command, "app.selection.ungroup");
  assertEquals(control?.shortcut, "Ctrl Shift G");
});

Deno.test("composing the page with the groups plugin leaves nothing out, and twice changes nothing", () => {
  assertEquals(composePage([GROUPS_PAGE]), { handlers: [], repeated: [], kinds: [] });
  assertEquals(composePage([GROUPS_PAGE]), { handlers: [], repeated: ["groups"], kinds: [] });
});

Deno.test("the group's menu opens with Ungroup, Select members and Enter group (#1822, R5)", () => {
  const declared = GROUP.interaction.kindRows;
  assertEquals(declared, ["ungroup", "select-members", "enter-group"]);
  assertEquals(GROUP_MENU_ROWS.map((row) => row.id), declared, "the rows are the declared ones");
  const known = new Set(
    [...createRegistry().list(), ...GROUPS_COMMANDS.commands].map((command) => command.name),
  );
  for (const row of GROUP_MENU_ROWS) {
    assert("command" in row.does, `${row.id} runs a command`);
    assert(known.has(row.does.command), `${row.id} runs ${row.does.command}, a registered command`);
  }
  // Ungroup has its own glyph, not Select contents'.
  const glyphs = GROUP_MENU_ROWS.map((row) => row.icon);
  assert(glyphs[0] === "ungroup" && glyphs[0] !== glyphs[1]);
  assert(Object.isFrozen(GROUP_MENU_ROWS));
});
