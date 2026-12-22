/// <reference lib="dom" />
/**
 * @module
 * The board for screen readers (#229), on the whole chrome over the small board (one frame, Lisbon
 * trip, holding the rest). The mirror is drawn in sight for the story, a panel over the board, so
 * the picture shows what a screen reader finds. The play steps with the keyboard and checks what
 * the live region says, and that the board's stop points at the selected block's group.
 */
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { railReady } from "./railPlays.ts";
import { pressOnFocus } from "./regionPlays.ts";

/**
 * Draws the mirror and the live region in sight, for the story's picture only.
 */
function showReader(): void {
  if (document.getElementById("reader-debug") !== null) return;
  const style = document.createElement("style");
  style.id = "reader-debug";
  style.textContent = `
    [data-board-mirror], [data-board-announcer] {
      position: fixed !important; width: 300px !important; height: auto !important;
      clip: auto !important; clip-path: none !important; overflow: visible !important;
      white-space: normal !important; margin: 0 !important; z-index: 60;
      right: 16px; padding: 8px 12px !important; border-radius: 8px;
      background: var(--popover); color: var(--popover-foreground);
      border: 1px solid var(--border); font-size: 12px;
    }
    [data-board-mirror] { top: 64px; }
    [data-board-mirror] [role=group]::before { content: attr(aria-roledescription) ": " attr(aria-label) " - "; font-weight: 600; }
    [data-board-announcer] { top: 24px; }
  `;
  document.head.append(style);
}

/**
 * What the live region says now.
 */
const spoken = () => document.querySelector("[data-board-announcer]")?.textContent ?? "";

/**
 * Waits until the live region says `words`.
 */
async function hears(words: string): Promise<void> {
  await waitUntil(
    () => spoken().includes(words),
    `the board to say "${words}", not "${spoken()}"`,
  );
}

/**
 * Tab to the frame and Ctrl+Shift+Down into it, hearing each; the board's stop points at the
 * selected block's group, named and described.
 */
export async function readerAnnounces(): Promise<void> {
  await settledHarness();
  await railReady();
  showReader();
  const stop = expectDefined(
    document.querySelector<HTMLElement>("[data-board-focus]") ?? undefined,
    "the board's stop",
  );
  stop.focus();
  await pressOnFocus("Tab");
  await hears("Frame, Lisbon trip, selected");
  // The stop points at the frame's group, inside it.
  const active = stop.getAttribute("aria-activedescendant") ?? "";
  const group = expectDefined(
    document.getElementById(active) ?? undefined,
    "the active group",
  );
  expectTrue(stop.contains(group), "the group is inside the board's stop");
  expectEqual(group.getAttribute("role"), "group", "a group");
  expectEqual(group.getAttribute("aria-roledescription"), "frame", "its kind");
  // Every kind reads in one order: its kind, its name, then its counts (#1888).
  expectEqual(group.getAttribute("aria-label"), "Frame, Lisbon trip, 5 blocks", "its name");
  // The place is the group's first text; a header kind's buttons (Fold, More) follow it.
  expectEqual(group.firstChild?.textContent, "1 of 1 on the board", "its place");
  // Into the frame: how many, said once the half second has passed.
  await pressOnFocus("ArrowDown", { ctrlKey: true, shiftKey: true });
  await hears("blocks selected");
  const groups = stop.querySelectorAll("[role=group]");
  expectTrue(
    groups.length > 1 && groups.length <= 50,
    `${groups.length} groups mirrored`,
  );
  // One step on: that block, by its kind and name.
  await pressOnFocus("Tab");
  await waitUntil(
    () => /^\w[\w ]*, .+, selected$/.test(spoken()),
    `one block said: ${spoken()}`,
  );
}
