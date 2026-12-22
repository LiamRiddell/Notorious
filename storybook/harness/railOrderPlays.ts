/// <reference lib="dom" />
/**
 * @module
 * Play steps for arranging the pinned tools inside the More tools panel (ADR-0465), on the rail
 * story: the "On the rail" list shows the pinned tools in rail order with a grip each; Space,
 * the arrows and Space move a tool with every step said in the live region and one change to
 * the rail; Escape puts it back and changes nothing; a drag shows the insertion line and a drop
 * moves the tool; and Ctrl+Z in the list takes the move back. Each runs in both themes.
 */
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { keyOnFocus, railButtons, railReady } from "./railPlays.ts";

/**
 * The open More tools panel, or null.
 */
function panel(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-tools-panel]");
}

/**
 * The ids of the rail's tools, top to bottom.
 */
function railOrder(): string[] {
  return railButtons().map((button) => button.dataset["tool"] ?? "");
}

/**
 * The ids of the panel's "On the rail" list, top to bottom.
 */
function listOrder(): string[] {
  return [...(panel()?.querySelectorAll<HTMLElement>("[data-tool-order-row]") ?? [])]
    .map((row) => row.dataset["toolOrderRow"] ?? "");
}

/**
 * The grip of a tool in the list.
 */
function grip(tool: string): HTMLButtonElement {
  const found = panel()?.querySelector<HTMLButtonElement>(`[data-tool-order-grip="${tool}"]`);
  if (found === null || found === undefined) throw new StoryCheckError(`no grip for ${tool}`);
  return found;
}

/**
 * What the live region last said.
 */
function said(): string {
  return panel()?.querySelector("[data-tools-order-said]")?.textContent ?? "";
}

/**
 * Presses the rail's + and waits for the panel with its list.
 */
async function openPanel(): Promise<HTMLElement> {
  await railReady();
  const more = document.querySelector<HTMLElement>("[data-slot='tool-rail'] [data-more]");
  if (more === null) throw new StoryCheckError("no + on the rail");
  more.click();
  await waitUntil(() => panel()?.querySelector("[data-tools-order]") !== null, "the list");
  const open = panel();
  if (open === null) throw new StoryCheckError("the panel closed again");
  return open;
}

/**
 * The list holds the pinned tools in the rail's order, Select and Hand left out, each with a grip
 * named for it and a live region.
 */
export async function orderListShows(): Promise<void> {
  const open = await openPanel();
  expectEqual(
    listOrder().join(","),
    railOrder().filter((id) => id !== "select").join(","),
    "the list follows the rail",
  );
  for (const id of listOrder()) {
    const label = grip(id).getAttribute("aria-label") ?? "";
    expectTrue(label.startsWith("Move "), `the grip of ${id} is named`);
  }
  expectTrue(
    open.querySelector("[data-tools-order-said][aria-live='polite']") !== null,
    "a polite live region says each step",
  );
  expectTrue(open.querySelector("[data-tool-order-grip='select']") === null, "Select has no grip");
}

/**
 * Space picks the first tool up, Down moves it one place and says so, Space drops it: the rail
 * has the two tools swapped and the keyboard is still on the grip.
 */
export async function orderKeyboardMove(): Promise<void> {
  await openPanel();
  const before = railOrder();
  const [first, second] = before.slice(1);
  if (first === undefined || second === undefined) throw new StoryCheckError("too few tools");
  grip(first).focus();
  await keyOnFocus(" ");
  expectTrue(said().includes("picked up"), "picking up is said");
  expectEqual(
    panel()?.querySelector("[data-tools-order]")?.getAttribute("data-tools-holding"),
    first,
    "held",
  );
  await keyOnFocus("ArrowDown");
  expectTrue(said().includes("place 2"), "the move is said with its place");
  expectEqual(railOrder().join(","), before.join(","), "nothing reaches the rail until the drop");
  await keyOnFocus(" ");
  await waitUntil(() => railOrder()[1] === second, "the rail to follow the drop");
  expectEqual(railOrder()[2], first, "the first tool is now second");
  expectTrue(said().includes("dropped"), "the drop is said");
  await animationFrames(2);
  expectEqual(document.activeElement, grip(first), "the keyboard stays on the grip");
}

/**
 * Escape after two moves puts the tool back: the rail is as it was, the panel stays open and the
 * live region says it was canceled.
 */
export async function orderKeyboardCancel(): Promise<void> {
  await openPanel();
  const before = railOrder();
  const first = before[1] ?? "";
  grip(first).focus();
  await keyOnFocus(" ");
  await keyOnFocus("ArrowDown");
  await keyOnFocus("ArrowDown");
  await keyOnFocus("Escape");
  expectEqual(railOrder().join(","), before.join(","), "the rail is as it was");
  expectTrue(panel() !== null, "Escape while holding does not close the panel");
  expectTrue(said().includes("canceled"), "the cancel is said");
  expectEqual(listOrder().join(","), before.slice(1).join(","), "the list is as it was");
}

/**
 * A drag over a row shows the insertion line under it; a drop moves the tool to the line.
 */
export async function orderDragShowsLine(): Promise<void> {
  await openPanel();
  const before = railOrder();
  const [first, , third] = before.slice(1);
  if (first === undefined || third === undefined) throw new StoryCheckError("too few tools");
  const source = panel()?.querySelector<HTMLElement>(`[data-tool-order-row="${first}"]`);
  const target = panel()?.querySelector<HTMLElement>(`[data-tool-order-row="${third}"]`);
  if (source === null || source === undefined || target === null || target === undefined) {
    throw new StoryCheckError("no rows to drag");
  }
  // Pick the first tool up and carry it over the lower half of the third tool's row.
  const transfer = new DataTransfer();
  source.dispatchEvent(
    new DragEvent("dragstart", { bubbles: true, cancelable: true, dataTransfer: transfer }),
  );
  const box = target.getBoundingClientRect();
  target.dispatchEvent(
    new DragEvent("dragover", {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
      clientX: box.left + 10,
      clientY: box.bottom - 2,
    }),
  );
  // The insertion line shows under the row the pointer is over.
  await waitUntil(
    () => target.querySelector("[data-tools-insertion='after']") !== null,
    "the insertion line under the row",
  );
  // Let go: the tool lands after the third and the line goes.
  target.dispatchEvent(
    new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }),
  );
  source.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer: transfer }));
  await waitUntil(() => railOrder()[3] === first, "the dragged tool to land after the third");
  expectEqual(railOrder().slice(1, 4).join(","), [before[2], before[3], first].join(","), "order");
  expectTrue(panel()?.querySelector("[data-tools-insertion]") === null, "the line is gone");
}

/**
 * Ctrl+Z in the list takes the last move back: one move, one undo.
 */
export async function orderUndoesAMove(): Promise<void> {
  await openPanel();
  const before = railOrder();
  const first = before[1] ?? "";
  grip(first).focus();
  await keyOnFocus(" ");
  await keyOnFocus("ArrowDown");
  await keyOnFocus(" ");
  await waitUntil(() => railOrder().join(",") !== before.join(","), "the move");
  await keyOnFocus("z", { ctrlKey: true });
  await waitUntil(() => railOrder().join(",") === before.join(","), "the move to be undone");
  expectTrue(said().includes("undone"), "the undo is said");
}
