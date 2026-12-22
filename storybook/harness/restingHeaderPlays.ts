/// <reference lib="dom" />
/**
 * @module
 * Play steps for the headers that show only while their block is selected or hovered (design
 * specification §3.6, ADR-0455): a picture's and a group's. At rest the board draws no header over
 * them; selecting the block draws it, 32 pixels high above the block, with its More button; taking
 * the selection away takes it away again.
 */
import { GROUP } from "@notorious/model/blocks";
import { expectDefined, expectNear, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey } from "./gestures.ts";

/**
 * The header's pill the board draws for block `id`, or null when it draws none.
 */
function headerOf(id: string): HTMLElement | null {
  const element = document.querySelector(
    `[data-name-of="${CSS.escape(id)}"][data-block-header="true"]`,
  );
  return element instanceof HTMLElement ? element : null;
}

/**
 * Block `id` has no header at rest, shows one reading `text` with a More button while selected,
 * and none again once the selection is cleared.
 */
export async function headerOnlyWhenSelected(
  id: string,
  text: string,
): Promise<void> {
  const state = await settledHarness();
  // At rest, with nothing selected, the board draws no header over the block.
  state.select([]);
  await animationFrames(4);
  expectTrue(headerOf(id) === null, `no header on ${id} at rest`);
  // Selected, its header is drawn above it with its title and More.
  state.select([id]);
  await waitUntil(
    () => headerOf(id) !== null,
    `the header of ${id} once selected`,
  );
  const pill = expectDefined(headerOf(id) ?? undefined, `the header of ${id}`);
  const title = expectDefined(
    pill.querySelector("[data-header-title]") ?? undefined,
    "the header's title",
  );
  expectSameList([title.textContent], [text], "the title drawn");
  expectNear(
    pill.getBoundingClientRect().height,
    32,
    0.5,
    "the header 32 pixels high",
  );
  expectTrue(
    document.querySelector(
      `[data-header-actions="${CSS.escape(id)}"] [data-header-action="more"]`,
    ) !==
      null,
    "the More button",
  );
  // Taking the selection away takes the header away.
  state.select([]);
  await waitUntil(
    () => headerOf(id) === null,
    `the header of ${id} gone with the selection`,
  );
}

/**
 * The three stickies grouped by Ctrl+G: the new group has no header until it is selected, and
 * the header then reads "Group".
 */
export async function groupHeaderOnlyWhenSelected(): Promise<void> {
  const state = await settledHarness();
  state.select(["sticky-a", "sticky-b", "sticky-c"]);
  await animationFrames(2);
  await pressKey("g", { ctrlKey: true });
  await waitUntil(
    () => state.blocks().some((block) => block.kind === GROUP.kind),
    "the new group",
  );
  const group = expectDefined(
    state.blocks().find((block) => block.kind === GROUP.kind),
    "the group",
  );
  await headerOnlyWhenSelected(group.id, "Group");
}

/**
 * The width of block `id`'s header on screen, or null when it draws none.
 */
function headerWidth(id: string): number | null {
  return headerOf(id)?.getBoundingClientRect().width ?? null;
}

/**
 * Two notes whose headers would collide (design specification §3.2, check 11): "Hotels" is moved
 * to start 60 units right of "Flights" on the same row. The one painted lower shows the 32 pixel
 * chip and the other keeps its title; selecting the lower one gives it back its title, and the
 * other yields.
 */
export async function collidingHeadersResolve(): Promise<void> {
  const state = await settledHarness();
  expectTrue(
    state.remote([{
      command: "board.block.move",
      input: { id: "note-folded", x: 60, y: 0 },
    }]),
    "the move ran",
  );
  await state.settled();
  // The block glides to its place; the headers settle with it. Its place is 60 units right of the
  // other note's, measured from that note's header, so where the board sits in the page (which
  // depends on the viewport's width) does not matter.
  const gap = () => {
    const open = headerOf("note-open")?.getBoundingClientRect().left;
    const moved = headerOf("note-folded")?.getBoundingClientRect().left;
    return open === undefined || moved === undefined ? Number.NaN : moved - open;
  };
  await waitUntil(
    () => Math.abs(gap() - 60 * state.camera().zoom) < 2,
    "the header of the moved note 60 units right of the other note's",
  );
  await animationFrames(8);
  const widths = ["note-open", "note-folded"].map((id) => headerWidth(id));
  const chips = widths.filter((width) => width !== null && width <= 33);
  const fulls = widths.filter((width) => width !== null && width > 33);
  expectSameList(
    [chips.length, fulls.length],
    [1, 1],
    `one chip and one full title (${widths}; ${
      JSON.stringify(
        ["note-open", "note-folded"].map((id) => state.block(id)?.x),
      )
    }; left ${
      ["note-open", "note-folded"].map((id) => headerOf(id)?.getBoundingClientRect().left)
    })`,
  );
  const first = widths[0] ?? null;
  const lower = first !== null && first <= 33 ? "note-open" : "note-folded";
  state.select([lower]);
  await waitUntil(
    () => (headerWidth(lower) ?? 0) > 33,
    "the selected block's header in full",
  );
}
