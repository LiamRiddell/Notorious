/// <reference lib="dom" />
/**
 * @module
 * The image toolbar's plays (#180, ADR-0124): Alt text opens a field beside its button holding the
 * image's text alternative, and Enter keeps what was typed as one change, which the picture's
 * `alt` then carries; Replace swaps the picture for the one chosen, keeping the image's corner and
 * width, following the new picture's proportions and clearing the alt text, which described the
 * picture that went.
 */
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
} from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { menuRow, openMenu } from "./connectorToolbarPlays.ts";
import { runsSince, selectAndSeeToolbar, toolbarControl } from "./toolbarPlays.ts";

/**
 * The open alt text field, or null.
 */
function altTextField(): HTMLTextAreaElement | null {
  return document.querySelector<HTMLTextAreaElement>(
    "textarea[aria-label='Alt text']",
  );
}

/**
 * Types `text` into a field as the keyboard does, replacing what it held.
 */
function typeInto(field: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    "value",
  )?.set;
  setter?.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * The words of the page's one tooltip, or null while none shows.
 */
function pageTooltip(): string | null {
  return document.querySelector("[data-document-tooltip]")?.textContent ?? null;
}

/**
 * The toolbar's tooltip is the page's one (design 4.6, #1698): none before the delay, then the
 * control's name and why it asks for attention, never a native `title`; it goes when the pointer
 * leaves and on a press.
 */
export async function toolbarTooltipSaysWhy(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "image-bare");
  const control = toolbarControl("picture.alt-text");
  expectEqual(control.getAttribute("title"), null, "no native title on the control");
  control.dispatchEvent(
    new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
  );
  await new Promise((resolve) => setTimeout(resolve, 200));
  expectEqual(pageTooltip(), null, "no tooltip before the delay");
  await waitUntil(() => pageTooltip() !== null, "the tooltip after the delay");
  const said = pageTooltip() ?? "";
  expectTrue(said.includes("Alt text"), `its name: ${said}`);
  expectTrue(said.includes("No alt text yet"), `and why it asks for attention: ${said}`);
  control.dispatchEvent(
    new PointerEvent("pointerout", { bubbles: true, relatedTarget: null, pointerType: "mouse" }),
  );
  await waitUntil(() => pageTooltip() === null, "the tooltip gone when the pointer leaves");
  control.dispatchEvent(
    new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }),
  );
  await waitUntil(() => pageTooltip() !== null, "the tooltip again");
  control.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "mouse" }));
  await waitUntil(() => pageTooltip() === null, "the tooltip gone on a press");
}

/**
 * Alt text on an image with none: marked with a warning dot, the field opens empty beside its button, script-shaped text is
 * kept as plain text, and Enter keeps it as one change the picture's `alt` carries.
 */
export async function altTextFromToolbar(): Promise<void> {
  const state = await settledHarness();
  await selectAndSeeToolbar(state, "image-bare");
  const from = state.log().length;
  const marked = () =>
    toolbarControl("picture.alt-text").querySelector("[data-attention]") !==
      null;
  expectTrue(marked(), "a warning dot while it has no alt text");
  expectTrue(
    toolbarControl("picture.alt-text").getAttribute("data-tip-note")?.includes(
      "No alt text yet",
    ) === true,
    "said too",
  );
  toolbarControl("picture.alt-text").click();
  await waitUntil(() => altTextField() !== null, "the alt text field");
  const field = expectDefined(altTextField() ?? undefined, "the field");
  expectEqual(field.value, "", "empty, as the image has none");
  // The kit places the field beside its button once laid out: below it, or above where the
  // window has no room below, never over it.
  const button = toolbarControl("picture.alt-text").getBoundingClientRect();
  const beside = () => {
    const box = field.getBoundingClientRect();
    return box.top > button.bottom || box.bottom < button.top;
  };
  await waitUntil(beside, "the field beside its button");
  expectNear(
    field.getBoundingClientRect().left,
    button.left,
    24,
    "hung from its button",
  );
  const text = "A gate <script>alert(1)</script> at dusk";
  typeInto(field, text);
  await animationFrames(2);
  expectEqual(
    document.querySelector("[data-alt-text-count]")?.textContent,
    `${text.length}/1000`,
  );
  field.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    }),
  );
  await waitUntil(
    () => state.block("image-bare")?.text === text,
    "the alt text kept",
  );
  expectEqual(altTextField(), null, "the field closed");
  expectSameList(
    runsSince(state, from),
    ["board.image.alt_text"],
    "one change",
  );
  await expectPictureAltAsPlainText(text);
  await waitUntil(() => !marked(), "the warning dot gone once it has alt text");
}

/**
 * Waits for the bare image's picture to carry `text` as its `alt`, and checks no script came of it.
 */
async function expectPictureAltAsPlainText(text: string): Promise<void> {
  const picture = () =>
    document.querySelector<HTMLImageElement>(
      "[data-block='image-bare'] [data-image-card] img",
    );
  await waitUntil(
    () => picture()?.alt === text,
    "the picture's text alternative, as plain text",
  );
  expectEqual(
    document.querySelector("[data-block='image-bare'] script"),
    null,
    "nothing runs",
  );
}

/**
 * Replace swaps the picture for the chosen one: the corner and width kept, the height following
 * its proportions, and the alt text cleared.
 */
export async function replaceFromToolbar(): Promise<void> {
  const state = await settledHarness();
  const before = expectDefined(state.block("image-alt"), "the image");
  expectTrue(before.text !== "", "it has alt text first");
  await selectAndSeeToolbar(state, "image-alt");
  // Replace is a menu of the picture's two sources (#1896); From this computer takes the chosen
  // picture, so compare its asset with the one before.
  await openMenu("picture.replace");
  expectSameList(
    menuRows(),
    ["From this computer", "From the clipboard"],
    "Replace's two sources",
  );
  menuRow("From this computer").click();
  await waitUntil(
    () => state.block("image-alt")?.image?.asset !== before.image?.asset,
    "the picture replaced",
  );
  const after = expectDefined(state.block("image-alt"), "the image");
  expectSameList(
    [after.x, after.y, after.w],
    [before.x, before.y, before.w],
    "corner and width",
  );
  expectNear(
    after.h,
    (before.w * 900) / 600,
    1,
    "the tall picture's proportions",
  );
  expectEqual(
    after.text,
    "",
    "its alt text cleared with the picture it described",
  );
  expectEqual(after.image?.crop, undefined, "no crop");
}

/**
 * Opens the bare image's alt text field from its toolbar and types `text` into it.
 */
async function typeAltText(
  state: Awaited<ReturnType<typeof settledHarness>>,
  text: string,
): Promise<HTMLTextAreaElement> {
  await selectAndSeeToolbar(state, "image-bare");
  toolbarControl("picture.alt-text").click();
  await waitUntil(() => altTextField() !== null, "the alt text field");
  const field = expectDefined(altTextField() ?? undefined, "the field");
  typeInto(field, text);
  await animationFrames(2);
  return field;
}

/**
 * The buttons under someone else's alt text, by their words, in the order they are drawn.
 */
function theirButtons(): string[] {
  return [...document.querySelectorAll("[data-alt-text-theirs] button")].map((button) =>
    button.textContent?.trim() ?? ""
  );
}

/**
 * Someone else changes the alt text while the field is open (#1327): typed into, the field keeps
 * the person's text and shows theirs under it, Keep mine last as the primary; Use theirs takes it
 * into the field, and Enter then saves what the field holds as one change.
 */
export async function altTextChangedBySomeoneElse(): Promise<void> {
  const state = await settledHarness();
  const field = await typeAltText(state, "Mine");
  // Someone else sets the alt text while the person's typing is in the field.
  expectTrue(
    state.remote([{
      command: "board.image.alt_text",
      input: { id: "image-bare", text: "A temple gate, from Ana" },
    }]),
    "the remote change taken",
  );
  await waitUntil(
    () => document.querySelector("[data-alt-text-theirs]") !== null,
    "their alt text shown",
  );
  expectEqual(field.value, "Mine", "the person's text kept");
  expectTrue(
    document.querySelector("[data-alt-text-theirs]")?.textContent?.includes(
      "A temple gate, from Ana",
    ) === true,
    "their text under the field",
  );
  expectSameList(theirButtons(), ["Use theirs", "Keep mine"], "Keep mine last, on the right");
  const useTheirs = [...document.querySelectorAll<HTMLButtonElement>(
    "[data-alt-text-theirs] button",
  )].find((button) => button.textContent?.trim() === "Use theirs");
  // Use theirs takes their text into the field, and the person goes on from it.
  expectDefined(useTheirs, "Use theirs").click();
  await waitUntil(() => altTextField()?.value === "A temple gate, from Ana", "theirs taken");
  expectEqual(document.querySelector("[data-alt-text-theirs]"), null, "the notice gone");
  const from = state.log().length;
  typeInto(field, "A temple gate at dusk");
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await waitUntil(
    () => state.block("image-bare")?.text === "A temple gate at dusk",
    "the alt text kept",
  );
  expectSameList(runsSince(state, from), ["board.image.alt_text"], "one change");
}

/**
 * The image is removed by someone else while its alt text field is open (#1327): the field
 * closes, nothing is written, and the message offers the typed text back with Copy text.
 */
export async function altTextImageRemoved(): Promise<void> {
  const state = await settledHarness();
  await typeAltText(state, "Typed while it went");
  const from = state.log().length;
  expectTrue(
    state.remote([{ command: "board.block.remove", input: { id: "image-bare" } }], "Ana"),
    "the remote removal taken",
  );
  await waitUntil(() => altTextField() === null, "the field closed");
  await waitUntil(
    () =>
      state.log().slice(from).some((entry) =>
        entry.kind === "say" &&
        entry.message === "The image was removed, so the alt text was not saved"
      ),
    "the image gone said",
  );
  expectEqual(state.lastAction()?.label, "Copy text", "the text offered back");
  // The only change since is the removal itself: no alt text was written.
  expectSameList(runsSince(state, from), ["board.block.remove"], "no alt text written");
}

/**
 * The words of every row of the open menu, in order.
 */
function menuRows(): string[] {
  return [...document.querySelectorAll<HTMLElement>("[role^='menuitem']")].map((row) =>
    (row.getAttribute("aria-label") ?? row.textContent ?? "").trim().replace(/Ctrl.*$/, "").trim()
  );
}

/**
 * Size is a menu of Original size (1x) and Half of original size (0.5x): Half sets the image to
 * half its picture's size about its middle as one change, Original sets it back (#1896).
 */
export async function sizeFromToolbar(): Promise<void> {
  const state = await settledHarness();
  const id = "image-alt";
  await selectAndSeeToolbar(state, id);
  await openMenu("picture.size");
  expectSameList(
    menuRows(),
    ["Original size (1x)", "Half of original size (0.5x)"],
    "Size's two choices",
  );
  const from = state.log().length;
  menuRow("Half of original size (0.5x)").click();
  await waitUntil(() => runsSince(state, from).length > 0, "the size set");
  expectSameList(runsSince(state, from), ["board.image.size"], "one change");
  const half = expectDefined(state.block(id), "the image");
  expectTrue(half.w > 0 && half.h > 0, "a size left");
  await selectAndSeeToolbar(state, id);
  await openMenu("picture.size");
  menuRow("Original size (1x)").click();
  await waitUntil(() => (state.block(id)?.w ?? 0) > half.w, "back to the original size");
  expectNear(state.block(id)?.w ?? 0, half.w * 2, 2, "twice the half: the original width");
}
