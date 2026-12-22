/**
 * @module
 * The checks a template is held to before the vault writes any of it (ADR-0232, #1685): its
 * fragment reads as one within JSON's limits and holds the blocks it says, and its preview, when it
 * has one, is a PNG by its bytes.
 */
import { ignoreExpected } from "@notorious/validation/errors";
import { TreeError } from "@notorious/model";
import { checkFile, readImageHeader } from "@notorious/model/blocks";
import { readFragment } from "@notorious/model/fragment";

/**
 * Checks what a template is saved from before anything is written: its fragment reads as one and
 * holds `blocks` blocks, and its preview, when it has one, is a PNG. Refused with `bad_template`.
 */
export function readTemplateParts(
  fragment: string,
  blocks: number,
  preview: Uint8Array | null,
): void {
  // The strict checks first (#1685): a fragment nested past JSON's limits is never parsed.
  const strict = checkFile(new TextEncoder().encode(fragment), "fragment.json");
  if (!strict.ok || strict.type !== "application/json") {
    throw new TreeError("bad_template", "a template's fragment is not JSON within its limits");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(fragment);
  } catch (error) {
    // Text that is not JSON is refused by name.
    ignoreExpected(error, SyntaxError);
    throw new TreeError("bad_template", "a template's fragment is not JSON");
  }
  const read = readFragment(parsed);
  if (!read.ok) throw new TreeError("bad_template", `a template's fragment: ${read.message}`);
  if (read.fragment.blocks.length !== blocks) {
    throw new TreeError("bad_template", "a template's count of blocks does not match its fragment");
  }
  if (preview === null) return;
  const header = readImageHeader(preview);
  const previewCheck = checkFile(preview, "preview.png");
  if (!header.ok || header.format !== "png" || !previewCheck.ok) {
    throw new TreeError("bad_template", "a template's preview is a PNG");
  }
}
