/**
 * @module
 * A template's name and description as the page checks them before saving (#228, ADR-0232): the
 * reason each cannot be saved as typed, in words the dialog shows, and the name a template of a
 * selection starts with. The vault checks both again; these say why before the person presses
 * Save.
 */
import {
  MAX_TEMPLATE_DESCRIPTION,
  MAX_TEMPLATE_NAME,
  TEMPLATE_DESCRIPTION,
  TEMPLATE_NAME,
} from "@notorious/protocol";
import { check } from "@notorious/validation";

/**
 * Why a name cannot be saved as typed, or null when it can.
 */
export function templateNameProblem(name: string): string | null {
  if (name.trim() === "") return "Give the template a name";
  if (name.length > MAX_TEMPLATE_NAME) return `Names are at most ${MAX_TEMPLATE_NAME} characters`;
  if (name.trim() !== name) return "Take the spaces off the ends of the name";
  return check(TEMPLATE_NAME, name).ok ? null : "The name has characters that do not show";
}

/**
 * Why a description cannot be saved as typed, or null when it can.
 */
export function templateDescriptionProblem(description: string): string | null {
  if (description.length > MAX_TEMPLATE_DESCRIPTION) {
    return `Descriptions are at most ${MAX_TEMPLATE_DESCRIPTION} characters`;
  }
  if (description.trim() !== description) return "Take the spaces off the ends";
  return check(TEMPLATE_DESCRIPTION, description).ok
    ? null
    : "The description has characters that do not show";
}

/**
 * The name a template of a selection starts with: the frame's title when it is one named frame,
 * else the first line of the first block's title or text, cut to fit, else "Template".
 */
export function suggestedTemplateName(
  first: { readonly title?: string; readonly text?: string } | undefined,
): string {
  const line = [first?.title ?? "", first?.text ?? ""]
    .map((each) => each.split(/\r?\n/)[0]?.trim() ?? "")
    .find((each) => each !== "");
  if (line === undefined) return "Template";
  // Cut by characters, never through one, then trimmed so the cut leaves no space at the end.
  return Array.from(line).slice(0, MAX_TEMPLATE_NAME).join("").trim();
}
