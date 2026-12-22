/// <reference lib="dom" />
/**
 * @module
 * Play steps for tags on stickies (#231, ADR-0123): the chips a sticky with none, one and eight
 * tags shows; the Tags popover open over a sticky; two stickies tagged Launch from the popover's
 * field and the tag renamed Release from Edit tags, both stickies' chips following; and Filter
 * keeping the selected stickies tagged Risk.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { typeInto } from "./canvasControlsPlays.ts";
import { waitForList, waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { selectAndSeeToolbar, toolbarAtRest, toolbarControl } from "./toolbarPlays.ts";

/**
 * The names on the chips of block `id`'s card, left to right.
 */
export function chipNames(id: string): string[] {
  const card = document.querySelector(`[data-block="${CSS.escape(id)}"]`);
  return [...(card?.querySelectorAll<HTMLElement>("[data-tag-chip]") ?? [])]
    .map((chip) => chip.textContent ?? "");
}

/**
 * The chips of the tags board: none, Risk, and all eight in the board's order.
 */
export async function tagsOnStickies(): Promise<void> {
  await settledHarness();
  await waitUntil(
    () => chipNames("sticky-one").length === 1,
    "the chip on the tagged sticky",
  );
  // Zero, one and eight tags show as zero, one and eight chips, in the board's order.
  expectSameList(
    chipNames("sticky-none"),
    [],
    "no chips on a sticky with no tags",
  );
  expectSameList(
    chipNames("sticky-one"),
    ["Risk"],
    "Risk on the tagged sticky",
  );
  expectEqual(
    chipNames("sticky-eight").length,
    8,
    "eight chips on the sticky with eight tags",
  );
  expectEqual(
    chipNames("sticky-eight")[0],
    "Blocked",
    "the board's order, by name",
  );
}

/**
 * Selects `ids` and opens the Tags popover, answering its panel.
 */
async function openTags(
  state: HarnessState,
  ids: readonly string[],
): Promise<HTMLElement> {
  await selectAndSeeToolbar(state, expectDefined(ids[0], "a sticky"));
  if (ids.length > 1) {
    state.select(ids);
    await waitForList(() => state.selection(), ids, "the stickies selected");
    await toolbarAtRest();
  }
  toolbarControl("sticky.tags.tags").click();
  await waitUntil(
    () => document.querySelector('[data-part="tags-panel"]') !== null,
    "the popover",
  );
  return expectDefined(
    document.querySelector<HTMLElement>('[data-part="tags-panel"]') ??
      undefined,
    "the tags popover",
  );
}

/**
 * The Tags popover open over the sticky tagged Risk: Risk checked, every tag listed.
 */
export async function tagsPopoverOpen(): Promise<void> {
  const state = await settledHarness();
  const panel = await openTags(state, ["sticky-one"]);
  const rows = [
    ...panel.querySelectorAll<HTMLElement>('[role="menuitemcheckbox"]'),
  ];
  expectEqual(rows.length, 8, "every tag of the board");
  const risk = expectDefined(
    rows.find((row) => row.textContent?.includes("Risk")),
    "Risk",
  );
  expectEqual(risk.getAttribute("aria-checked"), "true", "Risk checked");
}

/**
 * Two stickies tagged Launch from the popover's field, then the tag renamed Release from Edit
 * tags: both stickies' chips read Launch, then Release.
 */
export async function tagTwoAndRename(): Promise<void> {
  const state = await settledHarness();
  const pair = ["sticky-plain", "sticky-other"];
  const panel = await openTags(state, pair);
  const field = expectDefined(
    panel.querySelector<HTMLInputElement>("input") ?? undefined,
    "the search field",
  );
  typeInto(field, "Launch");
  // React takes the typing before the key reads it.
  await animationFrames(2);
  field.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  await waitUntil(
    () => pair.every((id) => chipNames(id).includes("Launch")),
    "Launch on both stickies",
  );
  // Edit tags, then the Launch field renamed.
  const edit = expectDefined(
    panel.querySelector<HTMLButtonElement>('[data-part="edit-tags"]') ??
      undefined,
    "Edit tags",
  );
  edit.click();
  await waitUntil(
    () => document.querySelector('[data-part="tags-editor"]') !== null,
    "the editor",
  );
  const launch = expectDefined(
    [...document.querySelectorAll<HTMLInputElement>(
      '[data-part="tags-editor"] input',
    )].find(
      (input) => input.value === "Launch",
    ),
    "the Launch field",
  );
  typeInto(launch, "Release");
  await animationFrames(2);
  launch.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
  );
  await waitUntil(
    () => pair.every((id) => chipNames(id).includes("Release")),
    "Release on both stickies",
  );
  expectTrue(
    pair.every((id) => !chipNames(id).includes("Launch")),
    "Launch renamed everywhere",
  );
}

/**
 * Filter over three stickies, two of them tagged Risk: Tagged Risk keeps those two.
 */
export async function filterByTag(): Promise<void> {
  const state = await settledHarness();
  const three = ["sticky-one", "sticky-eight", "sticky-none"];
  await selectAndSeeToolbar(state, "sticky-one");
  state.select(three);
  await waitForList(() => state.selection(), three, "three stickies selected");
  await toolbarAtRest();
  toolbarControl("filter.filter").click();
  await animationFrames(2);
  const row = await waitForRow("Tagged Risk 2");
  row.click();
  await waitForList(
    () => [...state.selection()].sort(),
    ["sticky-eight", "sticky-one"],
    "the stickies tagged Risk",
  );
}

/**
 * The menu row whose words begin `label`, once it is on the page.
 */
async function waitForRow(label: string): Promise<HTMLElement> {
  const find = () =>
    [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find((
      row,
    ) => row.textContent?.trim().startsWith(label) === true);
  await waitUntil(() => find() !== undefined, label);
  return expectDefined(find(), label);
}

/**
 * Whether block `id` is drawn faint: its card's opacity under 1 where the kit draws the cards, as
 * it does at this zoom.
 */
function faint(id: string): boolean {
  const card = document.querySelector<HTMLElement>(`[data-block="${id}"]`);
  return card !== null && Number(getComputedStyle(card).opacity) < 1;
}

/**
 * Highlights the stickies tagged Risk (#987): they stay as they were and the others are drawn
 * faint; clearing it draws everything whole again.
 */
export async function highlightByTag(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(() => state.kitCardsDrawn(), "the stickies drawn as cards");
  expectTrue(
    !faint("sticky-none") && !faint("sticky-one"),
    "every sticky whole at first",
  );
  state.run("app.view.highlight_tags", { tags: ["t-risk"] });
  await waitForList(
    () => state.highlighted() ?? [],
    ["sticky-eight", "sticky-one"],
    "Risk's stickies kept",
  );
  await waitUntil(
    () => faint("sticky-none") && faint("sticky-plain"),
    "the others drawn faint",
  );
  expectTrue(
    !faint("sticky-one") && !faint("sticky-eight"),
    "Risk's stickies drawn whole",
  );
  // An empty pick ends it; everything is drawn whole again.
  state.run("app.view.highlight_tags", { tags: [] });
  await waitUntil(() => state.highlighted() === null, "the highlight ended");
  await waitUntil(() => !faint("sticky-none"), "drawn whole again");
}
