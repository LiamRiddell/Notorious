/**
 * @module
 * The group's view (#188, ADR-0126): a group has no tool on the rail, since it is made from a
 * selection by `board.block.group`, and no text, so a double click and Enter do nothing of their
 * own. Its card draws nothing; its toolbar is Ungroup and Lock, or Unlock alone on a group locked
 * in place, and its menu opens with Ungroup, Select members and Enter group (#1822). The groups plugin hands it to the page with the group's
 * drawing; the group's definition is the model's (ADR-0392).
 */
import {
  ALIGN_SECTION,
  type BlockKindView,
  GROUP_SECTION,
  LOCK_SECTION,
  type MenuRow,
  plainInstance,
  SECTION_GROUP,
  SECTION_ORDER,
  type ToolbarControl,
  type ToolbarSection,
  UNLOCK_SECTION,
  worded,
} from "@notorious/app/plugin";
import { GROUP } from "@notorious/model/blocks";
import { GroupCard } from "./groupCard.tsx";

/**
 * The group's kind rows at the top of its menu (#1822, design specification §4.23.15): Ungroup,
 * Select members, which selects every member so a person can act on them one by one, and Enter
 * group, which is what Enter does. They are the `kindRows` the group's definition declares.
 */
export const GROUP_MENU_ROWS: readonly MenuRow[] = Object.freeze([
  worded<MenuRow>("bar.ungroup", {
    id: "ungroup",
    icon: "ungroup",
    kbd: "Ctrl Shift G",
    does: Object.freeze({ command: "app.selection.ungroup", input: Object.freeze({}) }),
  }),
  worded<MenuRow>("bar.group.selectMembers", {
    id: "select-members",
    icon: "square-dashed-mouse-pointer",
    does: Object.freeze({ command: "app.selection.contents", input: Object.freeze({}) }),
  }),
  worded<MenuRow>("bar.group.enter", {
    id: "enter-group",
    icon: "enter",
    kbd: "Enter",
    does: Object.freeze({ command: "app.selection.enter_group", input: Object.freeze({}) }),
  }),
]);

/**
 * Taking the selected groups apart (#188, ADR-0126): one button on a group's bar runs
 * `app.selection.ungroup` as Ctrl+Shift+G does.
 */
export const UNGROUP_SECTION: ToolbarSection = Object.freeze({
  id: "ungroup",
  order: SECTION_ORDER.group,
  priority: 24,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.ungroup", {
      id: "ungroup",
      kind: "button",
      icon: "ungroup",
      shortcut: "Ctrl Shift G",
      action: Object.freeze({ command: "app.selection.ungroup", inputs: () => [{}] }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});

/**
 * Selecting the group's members (#1794, fiveStars 59), as the reference whiteboard's group bar
 * offers, through the same `app.selection.contents` a frame's Select contents runs.
 */
export const GROUP_SELECT_SECTION: ToolbarSection = Object.freeze({
  id: "group.select",
  order: SECTION_ORDER.selectContents,
  priority: 16,
  group: SECTION_GROUP.contents,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("bar.group.selectContents", {
      id: "select",
      kind: "button",
      icon: "square-dashed-mouse-pointer",
      action: Object.freeze({ command: "app.selection.contents", inputs: () => [{}] }),
      state: () => undefined,
      enabled: () => true,
    }),
  ]),
});

/**
 * The group's toolbar: the sections its members share (the bar composes them, #1794), Ungroup,
 * Select contents and Lock, with Align and Group when other blocks are selected with it; Unlock
 * alone on a group locked in place.
 */
const GROUP_TOOLBAR = Object.freeze([
  ALIGN_SECTION,
  GROUP_SECTION,
  UNGROUP_SECTION,
  GROUP_SELECT_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);

/**
 * The group's view.
 */
export const GROUP_VIEW: BlockKindView<"group"> = Object.freeze({
  kind: "group",
  definition: GROUP,
  tool: null,
  card: Object.freeze({ Body: GroupCard, offsetTop: 0, measuresHeight: false }),
  editing: null,
  opens: null,
  makes: Object.freeze([]),
  toolbar: GROUP_TOOLBAR,
  mount: () => plainInstance(GROUP_MENU_ROWS, GROUP_TOOLBAR),
});
