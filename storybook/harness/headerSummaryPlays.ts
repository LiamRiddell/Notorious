/// <reference lib="dom" />
/**
 * @module
 * The block header's summary slot on the real board (design specification §3.4, #1742): a note's
 * Total after its title in `text-mono-small` and `muted-foreground`, absent with its gap when Solve
 * worked none out, held to half the title's room with an ellipsis of its own, and absent from the
 * chip a narrow block shows.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";

/**
 * The note's id in the per-kind board.
 */
const NOTE_ID = "kind-note";

/**
 * The header pill of the note, or null while none draws.
 */
function pill(): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-name-of="${NOTE_ID}"][data-block-header="true"]`,
  );
}

/**
 * The pill's summary part.
 */
function summaryOf(): HTMLElement {
  const part = pill()?.querySelector<HTMLElement>("[data-header-summary]");
  return expectDefined(part ?? undefined, "the summary slot");
}

/**
 * The number a CSS length or color token comes to on this page, read through a probe.
 */
function probed(property: "color" | "fontSize", value: string): string {
  const probe = document.createElement("span");
  probe.style.setProperty(property === "color" ? "color" : "font-size", value);
  document.body.append(probe);
  const read = getComputedStyle(probe)[property];
  probe.remove();
  return read;
}

/**
 * A note whose Solve worker worked a Total out shows it after its title, in the summary slot's
 * type and color, after the title in reading order; with no Total the slot is gone and the pill
 * is as narrow as it was.
 */
export async function noteHeaderShowsItsTotal(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(() => pill() !== null, "the note's header");
  const before = expectDefined(pill() ?? undefined, "the pill").getBoundingClientRect().width;
  expectEqual(summaryOf().style.display, "none", "no Total, no summary");
  state.setResults(NOTE_ID, [], "1,515.00");
  await waitUntil(() => summaryOf().textContent === "Total 1,515.00", "the Total in the header");
  const part = summaryOf();
  expectEqual(part.style.display, "", "the slot is drawn");
  const title = expectDefined(
    pill()?.querySelector<HTMLElement>("[data-header-title]") ?? undefined,
    "the title",
  );
  expectTrue(
    (title.compareDocumentPosition(part) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    "the summary follows the title",
  );
  const style = getComputedStyle(part);
  expectEqual(style.fontSize, probed("fontSize", "var(--text-mono-small-size, 12px)"), "type size");
  expectTrue(
    style.fontFamily.toLowerCase().includes("mono"),
    `a mono face, not ${style.fontFamily}`,
  );
  expectEqual(style.color, probed("color", "var(--muted-foreground)"), "muted-foreground");
  const wider = expectDefined(pill() ?? undefined, "the pill").getBoundingClientRect().width;
  expectTrue(
    wider > before + 40,
    `the pill grew by the summary and its gap: ${before} to ${wider}`,
  );
  // Solve takes the Total away: the slot and its gap go.
  state.setResults(NOTE_ID, []);
  await waitUntil(() => summaryOf().style.display === "none", "the summary gone with its Total");
  await animationFrames(2);
  const after = expectDefined(pill() ?? undefined, "the pill").getBoundingClientRect().width;
  expectTrue(Math.abs(after - before) < 1, `the pill is as narrow as before: ${before}, ${after}`);
}

/**
 * A Total of sixty digits is held to half the title's room, ending in an ellipsis of its own, and
 * the title keeps its own room.
 */
export async function longTotalEndsInItsOwnEllipsis(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(() => pill() !== null, "the note's header");
  state.setResults(NOTE_ID, [], "9".repeat(60));
  await waitUntil(() => summaryOf().style.display === "", "the long Total");
  const part = summaryOf();
  const room = Number.parseFloat(probed("fontSize", "calc(var(--block-header-title-max) / 2)"));
  expectTrue(part.getBoundingClientRect().width <= room + 0.5, "at most half the title's room");
  expectTrue(part.scrollWidth > part.clientWidth, "the rest ends in an ellipsis");
  expectEqual(getComputedStyle(part).textOverflow, "ellipsis", "an ellipsis of its own");
}

/**
 * A block narrow on screen shows its header as the chip, its icon alone: no summary beside it.
 */
export async function chipShowsNoSummary(): Promise<void> {
  const state = await settledHarness();
  await waitUntil(() => pill() !== null, "the note's header");
  state.setResults(NOTE_ID, [], "1,515.00");
  await waitUntil(() => summaryOf().style.display === "", "the full header's summary");
  const camera = state.camera();
  state.setCamera({ ...camera, zoom: 0.2 });
  await animationFrames(6);
  await waitUntil(() => summaryOf().style.display === "none", "no summary on the chip");
}
