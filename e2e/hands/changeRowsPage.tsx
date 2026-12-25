/**
 * @module
 * The rows for what changed (`Nui.ChangeRow`, `Nui.WriterLine`, `Nui.ReturnPill`, #4328), drawn over
 * the app's real page for their scenarios, since nothing in the app draws them yet. It is bundled for
 * the browser by `changeRows.ts` and gives the page `notoriousChangeRows`, which draws what it is
 * handed and answers nothing: the scenario's hands read the page themselves. The rows stand in the
 * app's own list and under its own tooltip, which the ground they are on is kept below.
 */
import { type ReactElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Nui } from "@notorious/ui/kit";
import { VirtualRows } from "../../packages/app/src/virtualRows.tsx";
import type { DrawnPill, DrawnRow, DrawnWriterLine, ListWidth } from "./changeRows.ts";

/**
 * A row's height before it is measured.
 */
const ROW_HEIGHT = 76;

/**
 * How wide each list is: a side panel at its narrowest, or what the board's side panel leaves its
 * list between its paddings.
 */
const WIDTHS: Readonly<Record<ListWidth, string>> = {
  narrowest: "var(--sidebar-width)",
  panel: "calc(var(--inspector-width) - 2 * var(--panel-padding))",
};

const ground = document.createElement("div");
ground.setAttribute("data-change-rows", "");
ground.style.cssText = "position: fixed; inset: 0; z-index: calc(var(--z-tooltip) - 1); " +
  "display: grid; place-content: start center; padding: var(--space-8); background: var(--background);";
ground.tabIndex = -1;
document.body.append(ground);
const root = createRoot(ground);

/**
 * Draws `scene` at `width`. The focus waits on the ground around it, so the next Tab goes to its
 * first stop.
 */
function draw(scene: ReactElement, width: ListWidth = "narrowest"): void {
  flushSync(() => root.render(<div style={{ width: WIDTHS[width] }}>{scene}</div>));
  ground.focus();
}

/**
 * A button to come from, and under it the pill until it is put away.
 */
function PillScene({ text, openLabel, closeLabel, before }: DrawnPill): ReactElement {
  const [isShown, setShown] = useState(true);
  return (
    <>
      <Nui.Button>{before}</Nui.Button>
      {isShown
        ? (
          <Nui.ReturnPill
            text={text}
            openLabel={openLabel}
            onOpen={() => {}}
            closeLabel={closeLabel}
            onClose={() => setShown(false)}
          />
        )
        : null}
    </>
  );
}

Reflect.set(globalThis, "notoriousChangeRows", {
  /**
   * Draws a list of change rows, `width` wide.
   */
  rows({ rows, width }: { rows: readonly DrawnRow[]; width: ListWidth }): void {
    draw(
      <VirtualRows
        rows={rows}
        keyOf={(row) => row.name}
        estimate={() => ROW_HEIGHT}
        label="Changes"
        name="changes"
        render={({ undo, ...row }) => (
          <Nui.ChangeRow
            {...row}
            undo={undo === undefined ? undefined : { ...undo, onClick: () => {} }}
            onClick={() => {}}
          />
        )}
      />,
      width,
    );
  },
  /**
   * Draws a writer's line.
   */
  writerLine({ writer, count, undoAll, unavailable }: DrawnWriterLine): void {
    draw(
      <Nui.WriterLine
        writer={writer}
        count={count}
        undoAll={{ label: undoAll, onClick: () => {}, unavailable }}
      />,
    );
  },
  /**
   * Draws a return pill under a button to come from.
   */
  returnPill(pill: DrawnPill): void {
    draw(<PillScene {...pill} />);
  },
});
