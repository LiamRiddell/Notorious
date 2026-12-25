/// <reference lib="dom" />
/**
 * @module
 * The checks of the composer stories (agent chat step 5): the chips follow the selection once it
 * settles and not during a drag, a chip is pinned and removed by the keyboard and by the pointer,
 * the overflow chip folds the rest, the See popover is a non-modal dialog that Escape closes before
 * the chat, a block deleted under a pinned chip reads as removed, the field's counter, notes and cut
 * paste, and the draft that survives every shape in the same element. Each play reads only what a
 * person or a screen reader meets: the page's elements, their boxes and the focus.
 */
import { SIZE } from "@notorious/ui";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { chatStore } from "../../packages/plugin-ai-agent/src/chatStore.ts";
import { runChatCommand } from "../../packages/plugin-ai-agent/src/chatRun.ts";
import { expectEqual, expectNear, expectTrue } from "./assertions.ts";
import { field, host, settledIn, shapeOf, until } from "./chatPlays.ts";
import type { ChatStoryArgs } from "./chatStory.tsx";
import { withReducedMotion } from "./storyMotion.ts";
import type { PlayContext } from "./storyTypes.ts";

type Context = PlayContext<ChatStoryArgs>;

/**
 * The selection the composer stories start with: two notes and a sticky, all in the one frame.
 */
export const THREE: readonly string[] = ["note-budget", "note-days", "sticky-pack"];

/**
 * How long the chips take to settle after a selection changes: `duration-base`, then a beat.
 */
const SETTLE = 400;

/**
 * Waits `milliseconds`.
 */
function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * The chips drawn now, not counting one that is leaving.
 */
function chips(context: Context): HTMLElement[] {
  return [...context.canvasElement.querySelectorAll<HTMLElement>("[data-context-chip]")].filter(
    (chip) => !chip.hasAttribute("data-leaving"),
  );
}

/**
 * The chip with `id`, or null.
 */
function chip(context: Context, id: string): HTMLElement | null {
  return chips(context).find((one) => one.getAttribute("data-context-chip") === id) ?? null;
}

/**
 * The keyboard in the field draws the kit's one ring round the card, 2 pixels wide after a gap of 2,
 * and the field draws none of its own (#4181). A button in the card draws its own ring, so the card
 * draws none for it.
 */
export async function keyboardRing(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the chat floats");
  const card = context.canvasElement.querySelector<HTMLElement>("[data-chat-composer]");
  const area = field(context);
  expectTrue(card !== null && area !== null, "the chat has a composer");
  const probe = context.canvasElement.ownerDocument.createElement("span");
  probe.style.color = "var(--ring)";
  context.canvasElement.append(probe);
  const ring = getComputedStyle(probe).color;
  probe.remove();
  const drawn = () => {
    const style = getComputedStyle(card);
    return `${style.outlineStyle} ${style.outlineWidth} ${style.outlineOffset} ${style.outlineColor}`;
  };
  area.focus({ focusVisible: true });
  await until(() => drawn() === `solid 2px 2px ${ring}`);
  expectEqual(drawn(), `solid 2px 2px ${ring}`, "the card's ring");
  expectEqual(getComputedStyle(area).outlineStyle, "none", "the field draws no ring of its own");
  const button = card.querySelector<HTMLButtonElement>("button:not(:disabled)");
  expectTrue(button !== null, "the card has a button");
  button.focus({ focusVisible: true });
  await until(() => getComputedStyle(card).outlineStyle === "none");
  expectEqual(getComputedStyle(card).outlineStyle, "none", "the card draws no ring for a button");
  area.focus({ focusVisible: true });
}

/**
 * The body button of a chip.
 */
function body(from: HTMLElement | null): HTMLButtonElement | null {
  return from?.querySelector<HTMLButtonElement>("[data-chip-body]") ?? null;
}

/**
 * The names of the chips, in order.
 */
function names(context: Context): (string | null)[] {
  return chips(context).map((one) => body(one)?.getAttribute("aria-label") ?? null);
}

/**
 * Presses `key` on the element that has the keyboard, as a keyboard does.
 */
function key(context: Context, name: string, modifiers: KeyboardEventInit = {}): KeyboardEvent {
  const target = context.canvasElement.ownerDocument.activeElement ?? context.canvasElement;
  const event = new KeyboardEvent("keydown", {
    key: name,
    bubbles: true,
    cancelable: true,
    ...modifiers,
  });
  target.dispatchEvent(event);
  return event;
}

/**
 * Selects `ids` on the board as a click does, and waits for the chips to settle.
 */
async function select(ids: readonly string[]): Promise<void> {
  useBoardStore.setState({ selection: ids });
  await wait(SETTLE);
}

/**
 * Opens the chat floating, with the chips drawn for the selection.
 */
async function floatingWithChips(context: Context, chipCount: number): Promise<boolean> {
  if (!await settledIn(context, "floating")) return false;
  // The board clears the selection as it mounts, so the story's selection is made once it is up.
  await select(THREE);
  return await until(() => chips(context).length >= chipCount);
}

/**
 * The chips follow the selection: live and dashed, one name per kind, board, project and vault
 * after it, three drawn and the rest folded; a drag changes nothing until the pointer is up.
 */
export async function chipsFollowTheSelection(context: Context): Promise<void> {
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  const row = context.canvasElement.querySelector("[data-chip-row]");
  expectEqual(row?.getAttribute("role"), "toolbar", "the row is a toolbar");
  expectEqual(row?.getAttribute("aria-label"), "Context", "named Context");
  expectEqual(
    names(context).join(" | "),
    "2 notes, 1 sticky | 1 frame | Lisbon",
    "the first three",
  );
  expectTrue(
    chip(context, "selection")?.hasAttribute("data-live") === true,
    "the selection is live",
  );
  const more = context.canvasElement.querySelector("[data-chip-more]");
  expectEqual(more?.textContent, "+2", "the board's project and the vault are folded");
  // A drag in progress changes nothing; the pointer going up settles it once.
  const press = new PointerEvent("pointerdown", { bubbles: true });
  globalThis.dispatchEvent(press);
  useBoardStore.setState({ selection: ["note-plan"] });
  await wait(SETTLE + 200);
  expectEqual(names(context)[0], "2 notes, 1 sticky", "nothing changed during the drag");
  globalThis.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  expectTrue(
    await until(() => names(context)[0] === "1 note"),
    "it settled after the pointer went up",
  );
  await select([]);
  expectEqual(names(context)[0], "Lisbon, 6 blocks", "with nothing selected the board comes first");
}

/**
 * The keyboard: arrows move along the row, P pins, Delete removes and puts the keyboard on the next
 * chip, and with every chip gone the keyboard goes to the field.
 */
export async function chipsByKeyboard(context: Context): Promise<void> {
  // Follow the first chip with the arrows, remove it with Delete, then empty the row.
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  const first = body(chip(context, "selection"));
  first?.focus();
  expectTrue(first?.getAttribute("tabindex") === "0", "the first chip is the row's tab stop");
  key(context, "p");
  expectTrue(
    await until(() => body(chip(context, "pin-1"))?.getAttribute("aria-pressed") === "true"),
    "P pinned it",
  );
  expectEqual(
    context.canvasElement.ownerDocument.activeElement === first || first?.isConnected === false,
    true,
    "the keyboard stayed on the row",
  );
  const frame = body(chip(context, "frame"));
  frame?.focus();
  key(context, "ArrowRight");
  expectEqual(
    context.canvasElement.ownerDocument.activeElement?.getAttribute("aria-label"),
    "Lisbon",
    "ArrowRight moved from the frame to the next chip, the board",
  );
  key(context, "ArrowLeft");
  key(context, "Home");
  expectEqual(
    context.canvasElement.ownerDocument.activeElement?.getAttribute("aria-label"),
    body(chips(context)[0] ?? null)?.getAttribute("aria-label"),
    "Home went to the first chip",
  );
  const removedId = chips(context)[0]?.getAttribute("data-context-chip") ?? "";
  key(context, "Delete");
  expectTrue(await until(() => chip(context, removedId) === null), "Delete removed the chip");
  expectTrue(
    context.canvasElement.ownerDocument.activeElement?.closest("[data-context-chip]") !== null,
    "the keyboard moved to the next chip",
  );
  // Take every chip away: the keyboard ends in the field.
  for (let guard = 0; guard < 12 && chips(context).length > 0; guard++) {
    const target = body(chips(context)[0] ?? null);
    target?.focus();
    key(context, "Delete");
    await wait(250);
  }
  expectEqual(chips(context).length, 0, "no chip is left");
  expectTrue(
    field(context)?.ownerDocument.activeElement === field(context),
    "the keyboard is in the field",
  );
  expectEqual(
    field(context)?.getAttribute("placeholder"),
    "Ask the board agent",
    "nothing to ask about",
  );
}

/**
 * The pointer: a press on a chip pins it and again unpins it, the remove button is a hit target of
 * `hit-target-min`, removing the live selection turns following off and putting it back follows.
 */
export async function chipsByPointer(context: Context): Promise<void> {
  // Pointer: press to pin, press to unpin, remove with the button, follow to bring it back.
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  const selection = body(chip(context, "selection"));
  selection?.click();
  expectTrue(await until(() => chip(context, "pin-1") !== null), "a press pinned the selection");
  expectEqual(body(chip(context, "pin-1"))?.getAttribute("aria-pressed"), "true", "it is pressed");
  expectTrue(chip(context, "selection") === null, "the pin took the live chip's place");
  expectEqual(chip(context, "pin-1")?.hasAttribute("data-live"), false, "the pin is not live");
  body(chip(context, "pin-1"))?.click();
  expectTrue(
    await until(() => chip(context, "pin-1") === null && chip(context, "selection") !== null),
    "a second press unpinned it and following came back",
  );
  const remove = chip(context, "selection")?.querySelector<HTMLElement>("[data-chip-remove]");
  const box = remove?.getBoundingClientRect();
  expectTrue(
    (box?.width ?? 0) >= SIZE["hit-target-min"] && (box?.height ?? 0) >= SIZE["hit-target-min"],
    "the remove button is a hit target",
  );
  remove?.click();
  expectTrue(await until(() => chip(context, "selection") === null), "Remove took the chip away");
  expectEqual(chatStore.snapshot().context.follow, false, "following is off");
  runChatCommand("app.chat.context.follow", { on: true });
  expectTrue(await until(() => chip(context, "selection") !== null), "Follow brings the chip back");
}

/**
 * The "+N" chip lists the folded chips with Pin and Remove, the arrows move in the menu, Escape closes
 * it and gives the keyboard back, and Remove in it takes a chip away.
 */
export async function overflowMenu(context: Context): Promise<void> {
  // The +N chip opens a menu of the folded chips: the arrows move in it, Escape closes it.
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  const more = context.canvasElement.querySelector<HTMLElement>("[data-chip-more]");
  expectEqual(more?.getAttribute("aria-label"), "2 more", "named by its count");
  expectEqual(more?.getAttribute("aria-haspopup"), "menu", "it opens a menu");
  more?.focus();
  more?.click();
  await until(() => context.canvasElement.querySelector("[data-chip-menu]") !== null);
  const menu = context.canvasElement.querySelector<HTMLElement>("[data-chip-menu]");
  expectTrue(menu !== null, "the menu is open");
  expectEqual(menu?.getAttribute("role"), "menu", "a menu");
  const items = [...(menu?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
  expectEqual(
    items.map((one) => one.textContent).join(", "),
    "Pin, Remove, Pin, Remove",
    "Pin and Remove for each folded chip",
  );
  expectTrue(items[0]?.ownerDocument.activeElement === items[0], "the keyboard went into the menu");
  key(context, "ArrowDown");
  expectTrue(items[0]?.ownerDocument.activeElement === items[1], "ArrowDown moved down");
  key(context, "Escape");
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-chip-menu]") === null),
    "Escape closed the menu",
  );
  expectTrue(more?.ownerDocument.activeElement === more, "the keyboard went back to +N");
  expectEqual(shapeOf(context), "floating", "the chat stayed open");
  more?.click();
  await until(() => context.canvasElement.querySelector("[data-chip-menu]") !== null);
  context.canvasElement.querySelectorAll<HTMLElement>("[data-chip-menu] [role=menuitem]")[1]
    ?.click();
  expectTrue(
    await until(() =>
      chip(context, "project") === null &&
      context.canvasElement.querySelector("[data-chip-more]")?.textContent === "+1"
    ),
    "Remove in the menu took the project away",
  );
}

/**
 * The See popover: a non-modal dialog above the composer with three groups, lines made from the
 * chips, the keyboard inside it, Escape closing it before the chat, a press outside closing it.
 */
export async function seePopover(context: Context): Promise<void> {
  // Open the popover, read its three groups, close it with Escape and with a press outside.
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  const button = context.canvasElement.querySelector<HTMLElement>(
    "[data-chat-see] button, button[data-chat-see]",
  );
  expectEqual(
    button?.getAttribute("aria-label"),
    "What the agent can see",
    "the eye button's name",
  );
  expectEqual(button?.getAttribute("aria-expanded"), "false", "closed");
  button?.click();
  await until(() => context.canvasElement.querySelector("[data-see-popover]") !== null);
  const dialog = context.canvasElement.querySelector<HTMLElement>("[data-see-popover]");
  expectTrue(dialog !== null, "the popover opened");
  expectEqual(dialog?.getAttribute("role"), "dialog", "a dialog");
  expectEqual(dialog?.getAttribute("aria-modal"), "false", "not modal");
  expectTrue(dialog?.ownerDocument.activeElement === dialog, "the keyboard went into it");
  const headings = [...(dialog?.querySelectorAll("h3") ?? [])].map((one) => one.textContent);
  expectEqual(
    headings.join(" | "),
    "Sent with your next message | What it may do | Never sent",
    "three groups",
  );
  const lines = [...(dialog?.querySelectorAll("[data-see-line]") ?? [])].map((one) =>
    one.textContent ?? ""
  );
  expectTrue(
    lines.some((line) => line === "The selected blocks: 2 notes, 1 sticky."),
    `the selection line: ${lines.join(" | ")}`,
  );
  expectTrue(lines.some((line) => line.startsWith("Change blocks on Lisbon")), "what it may do");
  const composer = context.canvasElement.querySelector("[data-chat-composer]")
    ?.getBoundingClientRect();
  const placed = dialog?.getBoundingClientRect();
  expectTrue(
    (placed?.bottom ?? 1e9) <= (composer?.top ?? 0) + 1,
    "it sits above the composer's top edge area",
  );
  key(context, "Escape");
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-see-popover]") === null),
    "Escape closed the popover",
  );
  expectEqual(shapeOf(context), "floating", "the chat stayed open for the first Escape");
  expectTrue(button?.ownerDocument.activeElement === button, "the keyboard went back to the eye");
  button?.click();
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-see-popover]") !== null),
    "opened again",
  );
  field(context)?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-see-popover]") === null),
    "a press outside closed it",
  );
}

/**
 * A block deleted under a pinned chip reads as removed with the rest still counted, and all of them
 * gone is a warning chip that sends nothing.
 */
export async function removedBlocks(context: Context): Promise<void> {
  // Take blocks away from the board as another person deleting them does, and read the chips again.
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  body(chip(context, "selection"))?.click();
  expectTrue(await until(() => chip(context, "pin-1") !== null), "pinned");
  const set = Reflect.get(globalThis, "notoriousChatBlocks");
  expectTrue(typeof set === "function", "the story lets a play delete blocks");
  const field1 = field(context);
  // Someone deletes the sticky: the next read of the board says so.
  Reflect.apply(set, undefined, [[
    { id: "note-budget", kind: "note", x: 40, y: 60, w: 320, h: 260 },
    { id: "note-days", kind: "note", x: 400, y: 60, w: 300, h: 220 },
  ]]);
  field1?.blur();
  field1?.focus();
  expectTrue(
    await until(() => names(context).some((name) => name === "2 notes, 1 removed")),
    `one removed: ${names(context).join(" | ")}`,
  );
  Reflect.apply(set, undefined, [[]]);
  field1?.blur();
  field1?.focus();
  expectTrue(
    await until(() => chip(context, "pin-1")?.hasAttribute("data-warning") === true),
    "all removed is a warning",
  );
  expectEqual(body(chip(context, "pin-1"))?.getAttribute("aria-label"), "Removed blocks", "named");
}

/**
 * The field's limits and notes: the counter past 3,600, the keys the field leaves alone (Shift+Enter
 * and an input method's Enter) that send nothing, a paste cut to 4,000 that says so.
 */
export async function limitsAndNotes(context: Context): Promise<void> {
  // The counter shows past 3,600, the keys left alone send nothing, a long paste is cut to 4,000.
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  const input = field(context);
  chatStore.setDraft("a".repeat(3_700));
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-composer-counter]") !== null),
    "the counter shows",
  );
  expectEqual(
    context.canvasElement.querySelector("[data-composer-counter]")?.textContent,
    "300 characters left",
    "its words",
  );
  input?.focus();
  expectEqual(
    key(context, "Enter", { shiftKey: true }).defaultPrevented,
    false,
    "Shift+Enter adds a line",
  );
  expectEqual(
    key(context, "Enter", { isComposing: true }).defaultPrevented,
    false,
    "an input method's Enter is left alone",
  );
  expectEqual(chatStore.snapshot().session.lines.length, 0, "neither sent anything");
  chatStore.setDraft("");
  input?.focus();
  const data = new DataTransfer();
  data.setData("text/plain", "b".repeat(5_000));
  input?.dispatchEvent(
    new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
  );
  expectTrue(
    await until(() => chatStore.snapshot().draft.length === 4_000),
    "the paste was cut to the limit",
  );
  expectTrue(
    await until(() =>
      (context.canvasElement.querySelector("[data-composer-note]")?.textContent ?? "") ===
        "The pasted text was cut to fit."
    ),
    "and says so",
  );
  expectEqual(
    context.canvasElement.querySelector("[data-composer-counter]")?.textContent,
    "0 characters left",
    "the counter is at zero",
  );
}

/**
 * The draft is kept, and the field is the same element, through every shape; the chips are in the
 * panel, the column and full screen and not in the bar; the bar asks about the selection.
 */
export async function draftSurvivesEveryShape(context: Context): Promise<void> {
  // Take the chat through every shape with the draft in the field, waiting for each to settle.
  expectTrue(await settledIn(context, "bar"), "starts as the bar");
  await select(THREE);
  const input = field(context);
  expectTrue(
    await until(() => input?.getAttribute("placeholder") === "Ask about 2 notes, 1 sticky"),
    `the bar asks about the selection: ${input?.getAttribute("placeholder")}`,
  );
  expectTrue(
    context.canvasElement.querySelector("[data-chip-row]") === null,
    "the bar has no chips",
  );
  chatStore.setDraft("keep this");
  // Each command and the shape it settles in; leaving full screen goes back to where it came from.
  const steps: readonly (readonly [string, string])[] = [
    ["app.chat.float", "floating"],
    ["app.chat.dock", "docked"],
    ["app.chat.full_screen", "fullScreen"],
    ["app.chat.full_screen", "docked"],
    ["app.chat.float", "floating"],
    ["app.chat.collapse", "bar"],
  ];
  for (const [command, shape] of steps) {
    runChatCommand(command, {});
    expectTrue(await settledIn(context, shape), `${command} settled in ${shape}`);
    expectTrue(field(context) === input, `the field is the same element after ${command}`);
    expectEqual(input?.value, "keep this", `the draft is kept after ${command}`);
    expectEqual(
      context.canvasElement.querySelector("[data-chip-row]") !== null,
      shape !== "bar",
      `the chips are in ${shape} only`,
    );
  }
  expectEqual(host(context)?.getAttribute("data-shape"), "bar", "back to the bar");
}

/**
 * Under reduced motion a chip is there or gone at once, with nothing left over.
 */
export async function reducedMotionChips(context: Context): Promise<void> {
  await withReducedMotion(async () => {
    expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
    chip(context, "board")?.querySelector<HTMLElement>("[data-chip-remove]")?.click();
    await wait(60);
    expectEqual(
      context.canvasElement.querySelectorAll("[data-leaving]").length,
      0,
      "no chip lingers",
    );
    expectTrue(chip(context, "board") === null, "the chip is gone at once");
  });
}

/**
 * With no model set up the composer shows no chips and no field to type in, and says why.
 */
export async function setupShowsNoChips(context: Context): Promise<void> {
  expectTrue(await settledIn(context, "floating"), "the panel is open");
  expectTrue(
    context.canvasElement.querySelector("[data-chip-row]") === null,
    "no chips before a model",
  );
  expectEqual(field(context)?.readOnly, true, "the field is read only");
  expectEqual(
    field(context)?.getAttribute("placeholder"),
    "Set up the built-in agent to start",
    "the words",
  );
}

/**
 * A ninth pinned item is refused, and the refusal is said where the person looks.
 */
export async function ninthPinIsRefused(context: Context): Promise<void> {
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  for (let at = 0; at < 8; at++) {
    runChatCommand("app.chat.context.add", { kind: "block", ids: ["note-plan"] });
  }
  expectTrue(
    await until(() => chatStore.snapshot().context.pinned.length === 8),
    "eight are pinned",
  );
  const live = body(chips(context).find((one) => one.hasAttribute("data-live")) ?? null);
  live?.focus();
  key(context, "p");
  expectTrue(
    await until(() =>
      (context.canvasElement.querySelector("[data-composer-note]")?.textContent ?? "") ===
        "A chat holds up to 8 pinned items. Remove one first."
    ),
    "the refusal is in the field's note",
  );
  expectEqual(chatStore.snapshot().context.pinned.length, 8, "nothing was added");
}

/**
 * In the mirrored language the row reads from the right: the first chip is the rightmost, the arrow
 * keys follow the reading direction, and nothing is clipped by the composer's edges.
 */
export async function mirroredChips(context: Context): Promise<void> {
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  expectEqual(context.canvasElement.ownerDocument.dir, "rtl", "the page is mirrored");
  const boxes = chips(context).map((one) => one.getBoundingClientRect());
  expectTrue(boxes.length >= 3, "three chips are drawn");
  expectTrue(
    (boxes[0]?.left ?? 0) > (boxes[1]?.left ?? 1e9),
    "the first chip is at the start, the right",
  );
  const composer = context.canvasElement.querySelector("[data-chat-composer]")
    ?.getBoundingClientRect();
  expectTrue(
    boxes.every((box) => box.left >= (composer?.left ?? 0) && box.right <= (composer?.right ?? 0)),
    "no chip is clipped by the composer's edges",
  );
  body(chips(context)[0] ?? null)?.focus();
  key(context, "ArrowLeft");
  expectTrue(
    context.canvasElement.ownerDocument.activeElement === body(chips(context)[1] ?? null),
    "ArrowLeft moves to the next chip in a mirrored page",
  );
}

/**
 * In the mirrored language the See popover opens over the composer's own width and stays inside it.
 */
export async function mirroredSee(context: Context): Promise<void> {
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  context.canvasElement.querySelector<HTMLElement>("[data-chat-see] button, button[data-chat-see]")
    ?.click();
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-see-popover]") !== null),
    "the popover opened",
  );
  await wait(350);
  const dialog = context.canvasElement.querySelector("[data-see-popover]")?.getBoundingClientRect();
  const composer = context.canvasElement.querySelector("[data-chat-composer]")
    ?.getBoundingClientRect();
  // It fills the composer's padding box, so it is within the one-pixel edge of the card.
  expectNear(dialog?.left ?? 0, composer?.left ?? 1e9, 2, "it starts at the composer's edge");
  expectNear(dialog?.width ?? 0, composer?.width ?? 1e9, 3, "and is as wide as the composer");
}

/**
 * The panel at rest with its chips: the three first chips named, the "+N" chip and the eye button
 * after them, the field below, and nothing else moving. A recording starts here.
 */
export async function chipsAtRest(context: Context): Promise<void> {
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  expectEqual(
    names(context).join(" | "),
    "2 notes, 1 sticky | 1 frame | Lisbon",
    "the first three",
  );
  expectEqual(
    context.canvasElement.querySelector("[data-chip-more]")?.textContent,
    "+2",
    "the rest are folded",
  );
  expectTrue(
    context.canvasElement.querySelector("[data-chat-see]") !== null,
    "the eye button is at the end of the row",
  );
}

/**
 * The See popover left open over the composer, with the three groups read: a picture of it.
 */
export async function seePopoverOpen(context: Context): Promise<void> {
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  context.canvasElement.querySelector<HTMLElement>("[data-chat-see] button, button[data-chat-see]")
    ?.click();
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-see-popover]") !== null),
    "the popover opened",
  );
  await wait(350);
  expectEqual(
    context.canvasElement.querySelectorAll("[data-see-popover] h3").length,
    3,
    "three groups",
  );
}

/**
 * The See popover belongs to the chips: opened, then the chat collapsed to the bar and grown again,
 * it is shut and has not pulled the keyboard from where it was.
 */
export async function seeDoesNotReturn(context: Context): Promise<void> {
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  context.canvasElement.querySelector<HTMLElement>("[data-chat-see] button, button[data-chat-see]")
    ?.click();
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-see-popover]") !== null),
    "the popover opened",
  );
  runChatCommand("app.chat.collapse", {});
  expectTrue(await settledIn(context, "bar"), "collapsed to the bar");
  runChatCommand("app.chat.expand", {});
  expectTrue(await settledIn(context, "floating"), "grown again");
  await wait(500);
  expectTrue(
    context.canvasElement.querySelector("[data-see-popover]") === null,
    "the popover is shut",
  );
  const active = context.canvasElement.ownerDocument.activeElement;
  expectTrue(
    active === field(context) || active?.closest("[data-see-popover]") === null,
    "the keyboard was not pulled into a popover",
  );
}

/**
 * A press elsewhere closes the popover without taking the keyboard back to the eye button.
 */
export async function seeOutsidePressKeepsFocus(context: Context): Promise<void> {
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  context.canvasElement.querySelector<HTMLElement>("[data-chat-see] button, button[data-chat-see]")
    ?.click();
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-see-popover]") !== null),
    "the popover opened",
  );
  const input = field(context);
  input?.focus();
  input?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  expectTrue(
    await until(() => context.canvasElement.querySelector("[data-see-popover]") === null),
    "a press outside closed it",
  );
  expectTrue(input?.ownerDocument.activeElement === input, "the keyboard stayed in the field");
  // Opening it again at once, while it was leaving, keeps it open.
  const eye = context.canvasElement.querySelector<HTMLElement>(
    "[data-chat-see] button, button[data-chat-see]",
  );
  eye?.click();
  await until(() => context.canvasElement.querySelector("[data-see-popover]") !== null);
  eye?.click();
  // A person's second press comes in a later task, while the first one's exit is still running.
  await wait(40);
  eye?.click();
  await wait(500);
  expectTrue(
    context.canvasElement.querySelector("[data-see-popover]") !== null,
    "a quick reopen leaves it open",
  );
}

/**
 * Undo in the middle of an edit: text typed into the field, a chip removed, then Undo. The field's own
 * undo takes the text back and never touches the chips, and removing a chip never touches the text.
 */
export async function undoMidEdit(context: Context): Promise<void> {
  expectTrue(await floatingWithChips(context, 3), "the chips are drawn");
  const input = field(context);
  input?.focus();
  const page = context.canvasElement.ownerDocument;
  page.execCommand("insertText", false, "first words");
  expectTrue(await until(() => chatStore.snapshot().draft === "first words"), "typed");
  body(chip(context, "board"))?.focus();
  key(context, "Delete");
  expectTrue(await until(() => chip(context, "board") === null), "the chip was removed");
  expectEqual(chatStore.snapshot().draft, "first words", "removing a chip left the text alone");
  input?.focus();
  page.execCommand("undo");
  expectTrue(await until(() => chatStore.snapshot().draft === ""), "Undo took the text back");
  expectTrue(chip(context, "board") === null, "and left the removed chip removed");
  expectTrue(chip(context, "selection") !== null, "and the other chips as they were");
}
