/**
 * @module
 * The board the built-in templates story starts from (#1008, ADR-0242): every built-in template
 * placed once, side by side with room between, each block and line under an id that starts with
 * its template's, so the story can find each template's blocks.
 */
import type { SceneConnector } from "@notorious/canvas";
import { BUILT_IN_TEMPLATES } from "@notorious/model/fragment";
import { type HarnessBoard, note } from "./fixtures/baseBoards.ts";

/**
 * The room between two templates on the board, in board units.
 */
const GAP = 400;

/**
 * Every built-in template on one board, left to right in the order the Templates list shows them.
 */
export function builtInTemplatesBoard(): HarnessBoard {
  let left = 0;
  const parts = BUILT_IN_TEMPLATES.map((template) => {
    // Each template moved so its left edge is where the last one ended, plus the gap.
    const { bounds } = template.fragment.origin;
    const dx = left - bounds.x;
    const dy = -bounds.y;
    left += bounds.w + GAP;
    const id = (part: string) => `${template.id}-${part}`;
    // Its blocks, renamed under its id, a frame's stickies still in that frame.
    const blocks = template.fragment.blocks.map((block) =>
      note({
        id: id(block.id),
        kind: block.kind,
        x: block.x + dx,
        y: block.y + dy,
        w: block.w,
        h: block.h,
        title: block.title ?? "",
        text: block.text ?? "",
        parent: block.parent === null || block.parent === undefined ? null : id(block.parent),
        ...(block.style === undefined ? {} : { style: block.style }),
      })
    );
    // Its lines between its own blocks; a line with a free end has none in a template.
    const connectors = template.fragment.connectors.flatMap((
      line,
    ): SceneConnector[] =>
      typeof line.from === "string" && typeof line.to === "string"
        ? [{
          id: id(line.id),
          from: id(line.from),
          to: id(line.to),
          label: line.label,
          ...(line.style === undefined ? {} : { style: line.style }),
        }]
        : []
    );
    return { blocks, connectors };
  });
  return {
    blocks: parts.flatMap((part) => part.blocks),
    connectors: parts.flatMap((part) => part.connectors),
    results: [],
  };
}
