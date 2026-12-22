/// <reference lib="dom" />
/**
 * @module
 * Play steps for the next sticky (#205): typing in a sticky, then Tab, Shift+Tab or Ctrl with D,
 * makes an empty sticky of its color and size 20 units to its right or below it and opens it for
 * typing; typing there and Escape leave two stickies, each with its own text.
 */
import { STICKY } from "@notorious/plugin-stickies/model";
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, letTypingSend, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { doubleClickOnCanvas } from "./gestures.ts";

/**
 * The key that makes the next sticky, and where it goes.
 */
export type NextKey = "Tab" | "Shift+Tab" | "Ctrl+D";

/**
 * Types in sticky `id`, presses `key`, types in the sticky it makes, and leaves: two stickies of
 * one color and size, the new one beside the first, each holding what was typed in it.
 */
export async function typeTabType(id: string, key: NextKey): Promise<void> {
  const state = await settledHarness();
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), id),
  );
  const first = await editorOf(id);
  // The sticky's text all chosen, so typing replaces it.
  first.dispatch({ selection: { anchor: 0, head: first.state.doc.length } });
  typeText(first, "First");
  const before = new Set(state.blocks().map((block) => block.id));
  if (key === "Ctrl+D") await pressOn(first, "d", { ctrlKey: true });
  else await pressOn(first, "Tab", { shiftKey: key === "Shift+Tab" });
  await waitUntil(
    () => state.blocks().length === before.size + 1,
    "the next sticky",
  );
  const made = expectDefined(
    state.blocks().find((block) => !before.has(block.id)),
    "the next sticky",
  );
  const source = expectDefined(
    state.blocks().find((block) => block.id === id),
    id,
  );
  const right = key !== "Shift+Tab";
  expectSameList(
    [made.kind, made.x, made.y, made.w, made.h, made.style.fill, made.text],
    [
      STICKY.kind,
      right ? source.x + source.w + 20 : source.x,
      right ? source.y : source.y + source.h + 20,
      source.w,
      source.h,
      source.style.fill,
      "",
    ],
    `the sticky ${key} makes`,
  );
  // Its editor is open with the keyboard in it; typing there is its own.
  const second = await editorOf(made.id);
  expectTrue(
    document.activeElement === second.contentDOM,
    "the keyboard in the next sticky",
  );
  typeText(second, "Second");
  await letTypingSend();
  await pressOn(second, "Escape");
  await waitUntil(() => state.edit().phase === "idle", "the edit ended");
  const texts = state.blocks()
    .filter((block) => block.id === id || block.id === made.id)
    .map((block) => block.text);
  expectSameList(
    texts.toSorted(),
    ["First", "Second"],
    "two stickies, each with its text",
  );
}
