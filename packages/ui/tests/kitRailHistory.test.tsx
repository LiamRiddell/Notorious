/**
 * @module
 * The kit rail's Undo and Redo name their step and why they are off (#1738, the patch in
 * tools/kitPatches.ts): an enabled Undo with a step reads "Undo Add a block" as its tooltip and its
 * name, and a disabled one reads its reason, "Nothing to undo" unless the host gives one.
 */
import { assert, assertStringIncludes } from "@std/assert";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { Nui, type ToolRailProps } from "../kit.ts";

/**
 * The rail drawn with `props`, as markup.
 */
function rail(props: ToolRailProps): string {
  return renderToStaticMarkup(createElement(Nui.ToolRail, props));
}

/**
 * The accessible name of the history button with value `value`, from the markup.
 */
function nameOf(markup: string, value: "undo" | "redo"): string {
  // Each history button is the one holding its icon (`undo-2`, `redo-2`).
  const buttons = markup.split("<button").slice(1);
  const button = buttons.find((part) => part.includes(`data-icon="${value}-2"`)) ?? "";
  return button.match(/aria-label="([^"]*)"/)?.[1] ?? "";
}

Deno.test("kit rail history: an enabled Undo and Redo read the step they take", () => {
  const markup = rail({ undoStep: "Add a block", redoStep: "Move 3 blocks" });
  assertStringIncludes(nameOf(markup, "undo"), "Undo Add a block");
  assertStringIncludes(nameOf(markup, "redo"), "Redo Move 3 blocks");
  // With no step they read their plain names, as before.
  const plain = rail({});
  assertStringIncludes(nameOf(plain, "undo"), "Undo");
  assertStringIncludes(nameOf(plain, "redo"), "Redo");
});

Deno.test("kit rail history: a disabled Undo and Redo read why they are off", () => {
  const markup = rail({ canUndo: false, canRedo: false, undoStep: "Add a block" });
  assertStringIncludes(nameOf(markup, "undo"), "Nothing to undo");
  assertStringIncludes(nameOf(markup, "redo"), "Nothing to redo");
  assert(!nameOf(markup, "undo").includes("Add a block"), "a step never reads on a disabled Undo");
  const given = rail({ canUndo: false, undoDisabledReason: "Board is read only" });
  assertStringIncludes(nameOf(given, "undo"), "Board is read only");
});

Deno.test("kit rail history: hostile: a step or reason is plain text, at most 80 characters", () => {
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES]) {
    const markup = rail({ undoStep: word, canRedo: false, redoDisabledReason: word });
    assert(!markup.includes("<script"), word);
    assert(nameOf(markup, "undo").startsWith("Undo"), word);
  }
  const long = rail({ undoStep: "x".repeat(10_000) });
  assert(nameOf(long, "undo").length <= "Undo ".length + 80, "cut to 80 characters");
});

/**
 * The opening tag of the history button with value `value`, from the markup.
 */
function tagOf(markup: string, value: "undo" | "redo"): string {
  const buttons = markup.split("<button").slice(1);
  const button = buttons.find((part) => part.includes(`data-icon="${value}-2"`)) ?? "";
  return button.slice(0, button.indexOf(">"));
}

Deno.test("kit rail history: an off Undo and Redo are unavailable, not disabled, so they stay reachable (#1715)", () => {
  const off = rail({ canUndo: false, canRedo: false });
  for (const value of ["undo", "redo"] as const) {
    const tag = tagOf(off, value);
    assertStringIncludes(tag, 'aria-disabled="true"');
    assertStringIncludes(tag, 'data-unavailable="true"');
    // A native disabled attribute would take it from the pointer and the keyboard.
    assert(!/\sdisabled(=|\s|$)/.test(tag), `${value} is not natively disabled`);
  }
  const on = rail({ canUndo: true, canRedo: true });
  for (const value of ["undo", "redo"] as const) {
    assert(!tagOf(on, value).includes("aria-disabled"), `${value} on says nothing`);
  }
});

Deno.test("kit rail history: Undo and Redo announce the key the host gives them (#1715)", () => {
  const given = rail({ undoKbd: "Ctrl Z", redoKbd: "Ctrl Shift Z" });
  assertStringIncludes(tagOf(given, "undo"), 'aria-keyshortcuts="Control+Z"');
  assertStringIncludes(tagOf(given, "redo"), 'aria-keyshortcuts="Control+Shift+Z"');
  // With none given they keep the kit's own keys.
  const plain = rail({});
  assertStringIncludes(tagOf(plain, "undo"), 'aria-keyshortcuts="Control+Z"');
  assertStringIncludes(tagOf(plain, "redo"), 'aria-keyshortcuts="Control+Y"');
  // Hostile: markup and prototype names never reach the page as markup.
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "x".repeat(10_000)]) {
    const markup = rail({ undoKbd: word, redoKbd: word });
    assert(!markup.includes("<script"), word);
  }
});
