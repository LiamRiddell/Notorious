/// <reference lib="dom" />
/**
 * @module
 * Play steps for links in the editors (#170, ADR-0121): Ctrl+K over selected words opens the link
 * field under them, an address typed and Enter links the words on the board with the edit still
 * open; `javascript:` is refused in the field by name and nothing is stored; Ctrl+K with the caret
 * in a link opens the field filled with its address and offers Remove; and a web address typed
 * and followed by a space links itself.
 */
import { LINK_REFUSAL } from "@notorious/protocol";
import type { TextMark } from "@notorious/model/blocks";
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, letTypingSend, pressOn, typeText, waitUntil } from "./editSteps.ts";
import { animationFrames, doubleClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { MARKED_STICKY, PLAIN_STICKY } from "./richTextFixtures.ts";

/**
 * Opens an edit on block `id` with a double click, as a person does, and answers its text's
 * editor.
 */
async function openEditor(state: HarnessState, id: string) {
  await doubleClickOnCanvas(
    state.canvas,
    expectDefined(state.blockOnScreen(id), id),
  );
  return await editorOf(id);
}

/**
 * The link field's address box once it is open.
 */
async function linkInput(): Promise<HTMLInputElement> {
  const selector = "[data-link-field] input";
  await waitUntil(
    () => document.querySelector(selector) instanceof HTMLInputElement,
    "the link field",
  );
  return expectDefined(
    document.querySelector<HTMLInputElement>(selector) ?? undefined,
    "the link field's address",
  );
}

/**
 * Types `text` into the link field as the keyboard fills a field.
 */
function fill(input: HTMLInputElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Presses a key in the link field.
 */
async function press(input: HTMLInputElement, key: string): Promise<void> {
  input.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
  await animationFrames(2);
}

/**
 * The link runs a block holds on the board.
 */
function linksOf(state: HarnessState, id: string): TextMark[] {
  return (state.block(id)?.marks ?? []).filter((mark) => mark.mark === "link");
}

/**
 * In an open sticky reading "hello world", "world" selected, Ctrl+K, "example.com" and Enter link
 * "world" to https://example.com on the board; the field closes and the edit stays open.
 */
export async function ctrlKLinksSelection(): Promise<void> {
  const state = await settledHarness();
  const view = await openEditor(state, PLAIN_STICKY);
  // "world" chosen, then Ctrl+K.
  view.dispatch({ selection: { anchor: 6, head: 11 } });
  await pressOn(view, "k", { ctrlKey: true });
  const input = await linkInput();
  expectTrue(input.value === "", "an empty field over plain words");
  // The address typed and Enter: the field goes and the board holds the link.
  fill(input, "example.com");
  await press(input, "Enter");
  await waitUntil(
    () => document.querySelector("[data-link-field]") === null,
    "the field closed",
  );
  await letTypingSend();
  await waitUntil(
    () =>
      JSON.stringify(linksOf(state, PLAIN_STICKY)) ===
        JSON.stringify([{
          from: 6,
          to: 11,
          mark: "link",
          value: "https://example.com",
        }]),
    "world linked on the board",
  );
  expectTrue(state.edit().phase === "editing", "the edit still open");
}

/**
 * `javascript:alert(1)` entered in the link field is refused with the documented words, the field
 * staying open; Escape closes it with nothing stored and the edit still open.
 */
export async function ctrlKRefusesScripts(): Promise<void> {
  const state = await settledHarness();
  const view = await openEditor(state, PLAIN_STICKY);
  view.dispatch({ selection: { anchor: 0, head: 5 } });
  await pressOn(view, "k", { ctrlKey: true });
  const input = await linkInput();
  fill(input, "javascript:alert(1)");
  await press(input, "Enter");
  await waitUntil(
    () =>
      document.querySelector("[data-link-field] [role='alert']")
        ?.textContent === LINK_REFUSAL,
    "the refusal under the field",
  );
  await press(input, "Escape");
  await waitUntil(
    () => document.querySelector("[data-link-field]") === null,
    "the field closed",
  );
  await letTypingSend();
  expectTrue(linksOf(state, PLAIN_STICKY).length === 0, "no link stored");
  expectTrue(state.edit().phase === "editing", "the edit still open");
}

/**
 * Ctrl+K with the caret in the sticky's link opens the field with its address and Remove; the
 * field is left open for the story's picture.
 */
export async function ctrlKOnALink(): Promise<void> {
  const state = await settledHarness();
  const view = await openEditor(state, MARKED_STICKY);
  const at = view.state.doc.toString().indexOf("link") + 2;
  view.dispatch({ selection: { anchor: at } });
  await pressOn(view, "k", { ctrlKey: true });
  const input = await linkInput();
  expectTrue(
    input.value === "https://notorious.app",
    "the link's own address in the field",
  );
  const remove = [...document.querySelectorAll("[data-link-field] button")]
    .some((button) => button.textContent?.trim() === "Remove");
  expectTrue(remove, "Remove offered for a link");
}

/**
 * A web address typed in an open sticky and followed by a space links itself on the board.
 */
export async function typedAddressLinksItself(): Promise<void> {
  const state = await settledHarness();
  const view = await openEditor(state, PLAIN_STICKY);
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  typeText(view, " https://notorious.app");
  typeText(view, " ");
  await letTypingSend();
  await waitUntil(
    () => linksOf(state, PLAIN_STICKY).some((mark) => mark.value === "https://notorious.app"),
    "the typed address linked on the board",
  );
}
