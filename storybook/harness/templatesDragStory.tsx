/// <reference lib="dom" />
/**
 * @module
 * A template card dragged out of the Templates dialog onto a board (#3431, design specification
 * 4.22): the real dialog, the real board part and the real `app.template.place` handler over a
 * plain stand-in board that draws a template where it is placed, at the zoom of one half so the
 * ghost's size at the board's zoom can be read. The stand-in board keeps the app's own shape (the
 * lifted card in the board's workspace) since the drop finds the board by it.
 */
import { type ReactNode, useEffect, useState } from "react";
import { useAppStore, useBoardStore } from "@notorious/app/plugin";
import { BUILT_IN_TEMPLATES } from "@notorious/model/fragment";
import { read } from "@notorious/validation";
import type { AppSnapshot } from "../../packages/app/src/types.ts";
import { TemplateBoardDialogs } from "../../packages/plugin-templates/src/templateBoardDialogs.tsx";
import { TEMPLATE_HANDLERS } from "../../packages/plugin-templates/src/templateHandlers.ts";
import { TemplatesBoardPart } from "../../packages/plugin-templates/src/templatesBoardPart.ts";
import { pluginPortStandIn } from "../../tools/testComposition/pluginPort.ts";

/**
 * The stand-in board's zoom: one board unit is this many pixels.
 */
export const DRAG_STORY_ZOOM = 0.5;

/**
 * The id of the template the story's vault holds.
 */
export const DRAG_STORY_TEMPLATE = "retro";

/**
 * The template fragment the vault answers: a built-in template's blocks, whose bounds size the ghost.
 */
const FRAGMENT = BUILT_IN_TEMPLATES[0]?.fragment;

/**
 * What the story's vault holds.
 */
const STORY_APP: AppSnapshot = {
  vault: {
    id: "01JB8Q00000000000000000VLT",
    name: "My vault",
    path: "C:\Vaults\v",
    templates: [{
      id: DRAG_STORY_TEMPLATE,
      name: "Retro",
      description: "Went well, to change, actions",
      blocks: FRAGMENT?.blocks.length ?? 0,
    }],
  },
  entries: [],
  recent: [],
  defaultLocation: "C:\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system", language: "auto" },
  agentEndpoint: null,
  version: "0.3.0",
};

/**
 * One copy of the template the story's board drew, with its top start in board units.
 */
interface Placed {
  readonly x: number;
  readonly y: number;
}

/**
 * The stand-in board and the dialog over it, opened as the story draws.
 */
export function TemplatesDragStory(): ReactNode {
  const [placed, setPlaced] = useState<readonly Placed[]>([]);
  const [board, setBoard] = useState<HTMLElement | null>(null);
  const bounds = FRAGMENT?.origin.bounds ?? { x: 0, y: 0, w: 1, h: 1 };
  useEffect(() => {
    if (board === null) return;
    const fromBoard = (client: { x: number; y: number }) => {
      const box = board.getBoundingClientRect();
      return {
        x: (client.x - box.left) / DRAG_STORY_ZOOM,
        y: (client.y - box.top) / DRAG_STORY_ZOOM,
      };
    };
    const made = new TemplatesBoardPart({
      now: () => 0,
      send: () => {},
      self: () => ({ session: "s1", name: "Sam" }),
      board: () => "01JB8Q00000000000000000STY",
      blocks: () => [],
      selection: () => [],
      say: () => {},
      call: () => new Promise<never>(() => {}),
      camera: () => null,
      viewport: () => ({ width: 0, height: 0 }),
      glide: () => {},
      blockRect: () => undefined,
      pointer: () => null,
      menuPoint: () => null,
      toWindow: (at) => at,
      busy: () => false,
      allowsBringing: () => true,
      redrawCursors: () => {},
      fromScreen: fromBoard,
      request: (_command, _input, answer) =>
        Promise.resolve(read(answer, { fragment: JSON.stringify(FRAGMENT) }, "answer")),
      // The keyboard route has no point: the copy goes to the middle of the board.
      paste: (_fragment, start) => {
        const box = board.getBoundingClientRect();
        const middle = {
          x: box.width / 2 / DRAG_STORY_ZOOM - bounds.w / 2,
          y: box.height / 2 / DRAG_STORY_ZOOM - bounds.h / 2,
        };
        setPlaced((all) => [...all, start ?? middle]);
        return Promise.resolve();
      },
    });
    const port = pluginPortStandIn({ part: (plugin) => plugin === "templates" ? made : undefined });
    useAppStore.getState().setApp(STORY_APP);
    // The dialog's drop and Place run the same command through the board's runner.
    useBoardStore.getState().setRunner({
      snapToGrid: false,
      run: (call) => void TEMPLATE_HANDLERS[call.command]?.run(call.input, port),
    });
    made.openList();
    return () => {
      made.close();
      useBoardStore.getState().setRunner(null);
    };
  }, [board, bounds.w, bounds.h]);
  return (
    <div className="nui-app nui-root" style={{ height: "100vh" }}>
      <div className="nui-workspace" data-surface="board">
        <main className="nui-lifted" style={{ position: "relative", flex: 1 }}>
          <div
            ref={setBoard}
            data-story-board=""
            style={{ position: "absolute", inset: 0, background: "var(--canvas)" }}
          >
            {placed.map((one, at) => (
              <div
                key={at}
                data-placed-template=""
                style={{
                  position: "absolute",
                  left: one.x * DRAG_STORY_ZOOM,
                  top: one.y * DRAG_STORY_ZOOM,
                  width: bounds.w * DRAG_STORY_ZOOM,
                  height: bounds.h * DRAG_STORY_ZOOM,
                  background: "var(--selection-fill)",
                  border: "1px solid var(--selection)",
                  borderRadius: "var(--radius-md)",
                }}
              />
            ))}
          </div>
        </main>
        <TemplateBoardDialogs />
      </div>
    </div>
  );
}
