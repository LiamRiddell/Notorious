/// <reference lib="dom" />
/**
 * @module
 * Play steps for the face a note's prose is drawn in (#2885): on the note faces board every note
 * names a typeface of the closed list, and the computed face of its paragraph, heading and
 * checklist label is that face, while its Solve line keeps the mono face and a note that names no
 * face draws its prose as the kit does.
 */
import { FONT_FAMILIES, fontStack } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";

/**
 * The first family a stack names, without quotes: the name the computed face must start with.
 */
function firstFamily(stack: string): string {
  return (stack.split(",")[0] ?? "").replaceAll('"', "").trim();
}

/**
 * The computed face of the first element under `card` matching `selector` (and holding `text`,
 * when given), without quotes.
 */
function faceOf(card: Element, selector: string, text?: string): string {
  const found = [...card.querySelectorAll<HTMLElement>(selector)].find((element) =>
    text === undefined || (element.textContent ?? "").includes(text)
  );
  return getComputedStyle(expectDefined(found, `${selector} in the card`)).fontFamily
    .replaceAll('"', "");
}

/**
 * The face a kit token resolves to inside `card`, without quotes: what the kit draws when the note
 * names none.
 */
function tokenFace(card: Element, token: string): string {
  const probe = document.createElement("span");
  probe.style.fontFamily = `var(${token})`;
  card.append(probe);
  const face = getComputedStyle(probe).fontFamily.replaceAll('"', "");
  probe.remove();
  return face;
}

/**
 * A note's card on the board.
 */
function cardOf(id: string): Element {
  return expectDefined(
    document.querySelector(`[data-block="${CSS.escape(id)}"]`) ?? undefined,
    `the card of ${id}`,
  );
}

/**
 * Every note names a face and its prose draws in it: the paragraph, the heading and the
 * checklist label read the face the style names; the Solve line reads the mono face in each.
 */
export async function noteProseDrawsInItsFace(): Promise<void> {
  await settledHarness();
  // Each note is drawn at 60%, so its checklist label is on screen when the note is.
  const mono = firstFamily(fontStack("mono"));
  for (const family of FONT_FAMILIES) {
    const id = `note-font-${family}`;
    await waitUntil(
      () =>
        document.querySelector(`[data-block="${CSS.escape(id)}"] .nui-note-check-label`) !== null,
      `${id} drawn with its checklist`,
    );
    const card = cardOf(id);
    const named = firstFamily(fontStack(family));
    for (
      const [part, face] of [
        ["the paragraph", faceOf(card, ".nui-note-text", "Plain words")],
        ["the heading", faceOf(card, ".nui-note-heading")],
        ["the checklist label", faceOf(card, ".nui-note-check-label")],
      ] as const
    ) {
      expectTrue(face.startsWith(named), `${id}: ${part} reads ${named}, not ${face}`);
    }
    expectTrue(
      faceOf(card, ".nui-note-line__expr").startsWith(mono),
      `${id}: the Solve line keeps ${mono}`,
    );
  }
}

/**
 * A note that names no face draws as the kit does: the prose in the page's sans and the Solve line
 * in its mono.
 */
export async function noteWithoutAFaceIsAsBefore(): Promise<void> {
  await settledHarness();
  await waitUntil(
    () => document.querySelector('[data-block="note-font-none"] .nui-note-check-label') !== null,
    "the plain note drawn",
  );
  const card = cardOf("note-font-none");
  const sans = tokenFace(card, "--font-sans");
  const mono = tokenFace(card, "--font-mono");
  expectEqual(faceOf(card, ".nui-note-text", "Plain words"), sans, "the paragraph in the sans");
  expectEqual(faceOf(card, ".nui-note-check-label"), sans, "the checklist label in the sans");
  expectEqual(faceOf(card, ".nui-note-line__expr"), mono, "the Solve line in the mono");
}
