/**
 * @module
 * Every floating part open at once over the 10,000 block board (#1693, #1694): the board's own
 * chrome (the rail, who else is here, the zoom card with the minimap, the context toolbar) and,
 * over it, the parts that open on demand: a menu, the find bar, a toast, a banner over the board,
 * the tool flyout and the style popover's host. The screenshot sweep reads them in the one
 * material, and the material probe (storybook/scripts/materialProbe.ts) pans and zooms under
 * them at each backdrop blur it weighs.
 */
import type { ReactNode } from "react";
import { Nui } from "@notorious/ui/kit";
import { BoardStory } from "./boardStory.tsx";
import { MAX_GENERATED_BLOCKS } from "./fixtures/baseBoards.ts";

/**
 * A handler that does nothing, for the props a part needs but the story never presses.
 */
const nothing = (): void => {};

/**
 * Where a floating part sits over the board, by the shared inset from its edges.
 */
function at(place: Readonly<Record<string, string>>, part: ReactNode): ReactNode {
  return <div style={{ position: "absolute", ...place }}>{part}</div>;
}

/**
 * The parts that open on demand, laid over the board where the app opens them.
 */
function OnDemandParts(): ReactNode {
  const inset = "var(--chrome-inset)";
  return (
    <div data-floating-parts="" style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      {at(
        { top: inset, left: "50%", transform: "translateX(-50%)" },
        <Nui.FindBar query="budget" current={3} total={12} autoFocus={false} onClose={nothing} />,
      )}
      {at(
        { top: "calc(var(--chrome-inset) * 9)", left: "calc(var(--chrome-inset) * 9)" },
        <Nui.Menu
          label="Board"
          autoFocus={false}
          items={[{ label: "Add note", value: "note" }, { label: "Export board", value: "export" }]}
          onSelect={nothing}
          onClose={nothing}
        />,
      )}
      {at(
        { bottom: inset, left: "50%", transform: "translateX(-50%)" },
        <Nui.Toast tone="success" title="Exported Trip budget to Documents" action="Undo" />,
      )}
      {at(
        { top: "calc(var(--chrome-inset) * 9)", right: "calc(var(--chrome-inset) * 9)" },
        <Nui.Banner tone="info" placement="canvas" title="Viewing an earlier version" />,
      )}
    </div>
  );
}

/**
 * The 10,000 block board with every floating part open over it.
 */
export function FloatingMaterialStory(): ReactNode {
  return (
    <BoardStory
      fixture="generated"
      count={MAX_GENERATED_BLOCKS}
      zoom={0.5}
      chrome
      contextUi
      aside={<OnDemandParts />}
    />
  );
}

/**
 * The floating parts the story draws, with the elevation each takes: the resting islands and the
 * raised parts that open over them.
 */
export const FLOATING_PARTS: readonly (readonly [string, "resting" | "raised"])[] = Object.freeze([
  [".nui-toolbar[data-variant='card']", "resting"],
  [".nui-find-bar", "resting"],
  [".nui-banner[data-placement='canvas']", "resting"],
  [".nui-menu", "raised"],
  [".nui-toast", "raised"],
]);
