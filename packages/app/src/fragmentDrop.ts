/**
 * @module
 * A fragment dropped on the board from a plugin's panel (#3431): a template's card dragged out of
 * the Templates dialog. Unlike a paste it lands with its top start at the point the person chose,
 * so it ignores the selected frame and the step a repeated paste takes, and goes into the innermost
 * frame under its middle. It runs the one `board.blocks.paste` a paste runs and selects and shows
 * what it added.
 */
import { failure } from "./boardMessage.ts";
import { readFragment } from "@notorious/model/fragment";
import type { Point } from "@notorious/canvas";
import type { ClipboardPorts } from "./boardClipboard.ts";
import { frameAt } from "./edits.ts";
import { pasteLines } from "./lineClipboard.ts";

/**
 * Pastes `value`, a fragment read from outside, with its top start at the board point `start`
 * through `ports`, by `command` (the paste's own). A value that is not a fragment this version
 * reads, or a newer one, is said and nothing is added.
 */
export async function dropFragment(
  ports: ClipboardPorts,
  command: string,
  value: unknown,
  start: Point,
): Promise<void> {
  const read = readFragment(value);
  if (!read.ok) return ports.say(failure(read.message));
  const { w, h } = read.fragment.origin.bounds;
  // The paste is centered on its point, so the middle of the copy is half its size from the start.
  const at = { x: start.x + w / 2, y: start.y + h / 2 };
  const parent = frameAt(ports.blocks(), at);
  const calls = [{
    command,
    input: { fragment: read.fragment, at, ...(parent === null ? {} : { parent }) },
  }];
  // A copy of lines alone selects the lines it adds, as a paste of them does (ADR-0447).
  if (read.fragment.blocks.length === 0) return await pasteLines(ports, calls);
  const created = await ports.run(calls);
  if (created !== null && created.length > 0) ports.selectAndShow(created);
}
