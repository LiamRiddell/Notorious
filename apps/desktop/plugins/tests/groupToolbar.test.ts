/**
 * @module
 * A group's context toolbar is its members' bar (#1794, fiveStars 59, parity kinds/group.md): the
 * sections every kind among its members shares, acting on the members, beside the group's own
 * Ungroup, Select contents and Lock, as the reference whiteboard's group bar is. Mixed members
 * share less; an open edit, or several blocks selected, add no member sections.
 */
import "#plugin-words";
import "../modelJoin.ts";
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  barWidth,
  composeToolbar,
  fitSections,
  shownSections,
  toolbarWidthCap,
  viewsInOrder,
} from "@notorious/app";
import { composePage } from "@notorious/app/page";
import { PAGE_PLUGIN_PACKAGES } from "../page.ts";

composePage(PAGE_PLUGIN_PACKAGES);

/**
 * One block of `kind`, inside `parent` when given.
 */
function blockOf(id: string, kind: string, parent: string | null = null): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text: "",
    parent,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
  };
}

/**
 * A kind's shown sections, as its instance hands them to the bar.
 */
function sectionsOf(kind: string) {
  const view = viewsInOrder().find((each) => each.kind === kind);
  assert(view !== undefined, kind);
  return shownSections(view.toolbar);
}

/**
 * The control ids of the bar for one group whose members are `members`, by kind.
 */
function groupBar(members: Record<string, number>, editing = false): string[] {
  const offers = Object.entries(members).map(([kind, count]) => ({
    kind,
    sections: sectionsOf(kind),
    blocks: Array.from({ length: count }, (_, index) => blockOf(`${kind}${index}`, kind, "g")),
  }));
  const sections = composeToolbar(
    [{
      kind: "group",
      sections: sectionsOf("group"),
      blocks: [blockOf("g", "group")],
      members: offers,
    }],
    { editing, covers: true, lockedBy: () => undefined },
  );
  return sections.flatMap((section) => section.controls.map((each) => each.control.id));
}

Deno.test("group toolbar: a group of stickies offers the stickies' bar with Ungroup and Select contents", () => {
  const ids = groupBar({ sticky: 2 });
  for (const id of ["ungroup", "select", "lock"]) assert(ids.includes(id), id);
  // The stickies' own controls act on the members.
  // Shape is the menu's row, not a cell of the sticky's bar, as the reference whiteboard's has none
  // (#2250); Size is.
  assert(ids.includes("size"), ids.join(" "));
  assertFalse(ids.includes("shape"), ids.join(" "));
  assert(ids.includes("bold"), ids.join(" "));
  // The group's own Lock, never the members' twice.
  assertEquals(ids.filter((id) => id === "lock").length, 1);
});

Deno.test("group toolbar: mixed members share only what every kind offers", () => {
  const stickies = groupBar({ sticky: 2 });
  const mixed = groupBar({ sticky: 1, shape: 1 });
  assertFalse(
    mixed.includes("shape") && !stickies.includes("type"),
    "sticky-only shape choice gone",
  );
  assert(mixed.length <= stickies.length, "a mixed group shares less");
  for (const id of ["ungroup", "select"]) assert(mixed.includes(id), id);
});

Deno.test("group toolbar: no members, an open edit or a second selected block add no member sections", () => {
  const bare = groupBar({});
  assert(!bare.includes("bold"), bare.join(" "));
  assert(!groupBar({ sticky: 2 }, true).includes("shape"), "an edit shows the edit's bar");
  const two = composeToolbar([
    {
      kind: "group",
      sections: sectionsOf("group"),
      blocks: [blockOf("g", "group")],
      members: [{
        kind: "sticky",
        sections: sectionsOf("sticky"),
        blocks: [blockOf("s", "sticky", "g")],
      }],
    },
    { kind: "sticky", sections: sectionsOf("sticky"), blocks: [blockOf("t", "sticky")] },
  ], { editing: false, covers: true, lockedBy: () => undefined });
  // Several blocks selected: the bar shares what all share, so no member's own control shows.
  const ids = two.flatMap((section) => section.controls.map((each) => each.control.id));
  assertFalse(ids.includes("bold"), ids.join(" "));
});

Deno.test("group toolbar: a group of stickies is held to the sticky's cap, with no Edit (parity pass 8)", () => {
  const offers = [{
    kind: "sticky",
    sections: sectionsOf("sticky"),
    blocks: [blockOf("s0", "sticky", "g"), blockOf("s1", "sticky", "g")],
    widthCap: 672,
  }];
  const group = [{
    kind: "group",
    sections: sectionsOf("group"),
    blocks: [blockOf("g", "group")],
    members: offers,
  }];
  const cap = toolbarWidthCap(group);
  assertEquals(cap, 672, "the members' kind's cap");
  const sections = composeToolbar(group, {
    editing: false,
    covers: true,
    lockedBy: () => undefined,
  });
  const { shown, folded } = fitSections(sections, cap);
  assert(barWidth(shown) <= cap, `${barWidth(shown)} wide over ${cap}`);
  const onBar = shown.flatMap((section) => section.controls.map((each) => each.control.id));
  const inMore = folded.flatMap((section) => section.controls.map((each) => each.control.id));
  assertFalse([...onBar, ...inMore].includes("edit"), "no Edit on a group's bar");
  // The marks after Bold and Font style go to More, as on a sticky's own bar.
  for (const id of ["italic", "underline", "strike", "fontStyle"]) {
    assertFalse(onBar.includes(id), `${id} on the bar: ${onBar.join(" ")}`);
  }
  // A member kind with a hostile cap leaves the others' cap in force.
  const hostile = { kind: "note", sections: sectionsOf("note"), blocks: [], widthCap: Number.NaN };
  assertEquals(
    toolbarWidthCap([{
      kind: "group",
      sections: sectionsOf("group"),
      blocks: [],
      members: [...offers, hostile],
    }]),
    672,
  );
  assertEquals(
    toolbarWidthCap([{
      kind: "group",
      sections: sectionsOf("group"),
      blocks: [],
      members: [{ ...hostile, widthCap: -5 }],
    }]),
    Number.POSITIVE_INFINITY,
  );
});
