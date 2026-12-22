/// <reference lib="dom" />
/**
 * @module
 * The plays of the block state stories (#3454): a block whose plugin is off draws as the read only
 * placeholder, naming the plugin and offering Open Labs, in its stored box with none of its own
 * content drawn, and a shape holding almost the most text it may hold keeps its box and clips the
 * text with a fade.
 */
import { expectDefined, expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { longShapeText } from "./shapeTextFixture.ts";

/**
 * Checks the block `id` is drawn as the placeholder of the plugin `plugin`, and that none of the
 * kind's own content is drawn in its card: no text, no picture, no ink.
 */
export async function placeholderOfPlugin(id: string, plugin: string): Promise<void> {
  const state = await settledHarness();
  const selector = `[data-block="${CSS.escape(id)}"] [data-placeholder-card]`;
  await waitUntil(() => document.querySelector(selector) !== null, `the placeholder of ${id}`);
  const card = expectDefined(document.querySelector<HTMLElement>(selector) ?? undefined, id);
  expectEqual(card.dataset["placeholderPlugin"], plugin, "it names the plugin that owns the kind");
  const text = card.textContent ?? "";
  expectTrue(text.includes("is turned off"), `it says the plugin is off, read "${text}"`);
  expectTrue(text.includes("Open Labs"), "it offers Labs");
  expectEqual(card.querySelector("[data-shape-text],img,canvas"), null, "no content of the kind");
  const stored = expectDefined(state.block(id), id);
  const outer = expectDefined(card.closest<HTMLElement>("[data-block]") ?? undefined, "the block");
  expectNear(
    outer.getBoundingClientRect().width,
    stored.w * state.camera().zoom,
    0.6,
    "at the block's stored width",
  );
}

/**
 * A shape holding 5,999 characters keeps its stored box, holds the whole text and clips what does
 * not fit inside its own edge.
 */
export async function longShapeTextStaysInItsBox(): Promise<void> {
  const state = await settledHarness();
  const id = "shape-long-text";
  const selector = `[data-block="${id}"] [data-shape-text]`;
  await waitUntil(() => document.querySelector(selector) !== null, "the text of the long shape");
  const text = expectDefined(document.querySelector<HTMLElement>(selector) ?? undefined, id);
  const block = expectDefined(state.block(id), id);
  expectEqual(block.text.length, longShapeText().length, "the whole text is kept");
  const outer = expectDefined(
    text.closest<HTMLElement>("[data-block]") ?? undefined,
    "the shape's card",
  );
  const box = outer.getBoundingClientRect();
  expectNear(box.width, 320 * state.camera().zoom, 0.6, "the card keeps its stored width");
  expectNear(box.height, 240 * state.camera().zoom, 0.6, "the card keeps its stored height");
  const inside = text.getBoundingClientRect();
  expectTrue(
    inside.left >= box.left - 1 && inside.right <= box.right + 1 &&
      inside.top >= box.top - 1 && inside.bottom <= box.bottom + 1,
    "the text box stays inside the card",
  );
  expectEqual(text.getAttribute("data-fit"), "clipped", "text this long is clipped, not grown");
}
