/**
 * @module
 * The group block kind (#188, ADR-0126): a box with no content of its own around the blocks that
 * name it as their `parent`, its members. A click on a member selects the group, and the members
 * move, resize and stack as one, each keeping its own content. Groups nest: a group may be a member
 * of another. The box is always its members' bounds, fitted by the collaboration server after
 * every change, and a group left with fewer than two members dissolves in the same change.
 *
 * It is written to JSON Canvas as a `group` node with no label, tagged so an import reads it back
 * as a group, its members naming it as `notoriousGroup`; to Markdown and CSV as nothing of its own,
 * since each member is written where its kind writes it.
 *
 * ```mermaid
 * flowchart TD
 *   GROUP["group (no content)"] --> MEMBER1["sticky: parent = group"]
 *   GROUP --> MEMBER2["shape: parent = group"]
 *   GROUP --> INNER["group: parent = group"]
 *   INNER --> MEMBER3["note: parent = inner group"]
 * ```
 */
import { defineBlock } from "./definition.ts";
import { canvasKind } from "./exportParts.ts";
import type { StyleDeclarations } from "./style.ts";

/**
 * The most blocks one group gathers when it is made (#188).
 */
export const MAX_GROUP_MEMBERS = 5_000;

/**
 * The most groups one inside the other: a group nested deeper is refused.
 */
export const MAX_GROUP_DEPTH = 32;

/**
 * A group takes no style: it draws nothing of its own.
 */
const GROUP_STYLE: StyleDeclarations = Object.freeze({});

/**
 * The group's nouns.
 */
const GROUP_NOUN = Object.freeze({ bare: "group", indefinite: "a group", plural: "groups" });

/**
 * The group's definition.
 */
export const GROUP = defineBlock({
  kind: "group",
  noun: GROUP_NOUN,
  // A group is always its members' bounds; these only answer for a group made empty.
  defaultSize: { w: 1, h: 1 },
  minimumSize: { w: 1, h: 1 },
  resize: "keep-ratio",
  layer: "card",
  marquee: "touch",
  fields: { title: "none", body: false, collapsible: false, target: false, members: true },
  style: GROUP_STYLE,
  canContain: false,
  rotatable: false,
  flips: false,
  solve: false,
  // A group is the size of its members; there is no other size to go back to.
  originalSize: () => null,
  defaultTitle: () => "",
  // Its row of the interaction model (design specification §4.23.21, ADR-0417).
  interaction: Object.freeze({
    textInPlace: "none",
    typing: "none",
    activation: "step-in",
    onCreate: "select",
    drawToAdd: "none",
    dots: "none",
    handles: "all",
    kindRows: Object.freeze(["ungroup", "select-members", "enter-group"]),
    // A group draws nothing at rest: its header shows only while it is selected or hovered
    // (design specification §3.6, ADR-0455).
    header: Object.freeze({ icon: "square-dashed-mouse-pointer", atRest: false }),
  }),
  formats: {
    jsonCanvas: {
      // Other tools draw a box around the members; Notorious reads it back as a group.
      write: () => ({ type: "group", label: "", notorious: { kind: "group", style: {} } }),
      read: (node, place) =>
        node.type === "group" && canvasKind(node, undefined) === "group"
          ? { ...place, kind: "group" }
          : null,
    },
    markdown: { none: "a group has no content of its own; each member is written as its kind is" },
    csv: { none: "a group has no content of its own; each member is a row of its kind's table" },
  },
});
