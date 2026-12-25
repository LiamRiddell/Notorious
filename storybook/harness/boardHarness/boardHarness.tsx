/// <reference lib="dom" />
/**
 * @module
 *
 * The board harness: the real `BoardScene` from `@notorious/canvas` with the app's real kit card layer and kit cards, laid out as the app's board screen lays them out, fed by an in-memory fake board instead of the Deno core.
 */
import { stickyTone, StickyToneContext } from "@notorious/plugin-stickies";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OpenAltTextField } from "../../../packages/app/src/altTextField.tsx";
import { DEFAULT_PEN_PRESETS, type PenPresets } from "@notorious/protocol";
import { connectPenPresets } from "../../../packages/app/src/blocks/shared/penPresets.ts";
import { fakePenCommand } from "../fakePenPresets.ts";
import { RailColumn } from "../../../packages/app/src/railColumn.tsx";
import { SkipToBoard } from "../../../packages/app/src/boardStop.tsx";
import { LinkField, LinkQuestion } from "../../../packages/app/src/linkField.tsx";
import { PresetDialog } from "../../../packages/app/src/presetDialog.tsx";
import { HARNESS_PRESET_PORT } from "../fakePresets.ts";
import { focusBoard as focusBoardStop } from "../../../packages/app/src/boardFocus.ts";
import { BannerLaneHost } from "../../../packages/app/src/bannerSlot.tsx";
import { ConnectionBannerFor, ReadOnlyBanners } from "../readOnlyBanners.tsx";
import { ReachBanner } from "../../../packages/app/src/vaultHealth.tsx";
import { ScreenFramePublisher } from "../../../packages/app/src/screenFramePublisher.tsx";
import { shownGrid, useBoardStore } from "../../../packages/app/src/store/boardStore.ts";
import type { PageCall } from "../../../packages/app/src/toolSlots.ts";
import { KitCardLayer } from "../../../packages/app/src/kitCards/kitCardLayer.tsx";
import { KitCards } from "../../../packages/app/src/kitCards/kitCards.tsx";
import { TableCellsContext } from "../../../packages/app/src/editing/cellContext.ts";
import { DiagramDrawingsContext } from "../../../packages/app/src/diagramDrawings.ts";
import { PointedContentContext } from "../../../packages/app/src/blocks/shared/pointedContext.ts";
import { ViewLookupContext } from "../../../packages/app/src/blocks/viewLookup.ts";
import { BoardContexts } from "../../../packages/app/src/boardContexts.tsx";
import { fakeBoardCall } from "../fakeBoardCall.ts";
import { viewOf } from "../../../packages/app/src/blocks/registry.ts";
import { failingLookup } from "../failingViews.tsx";
import { CommentLayer } from "../../../packages/plugin-comments/src/commentLayer.tsx";
import { SpellCheckContext } from "../../../packages/app/src/blocks/shared/spellCheck.ts";
import { CardActionsContext } from "../../../packages/app/src/blocks/shared/cardActions.ts";
import { DRAW_LOG } from "../drawLog.ts";
import { readOnlyHealth } from "../readOnlyHealth.ts";
import { FirstWheelBanner } from "../wheelBannerStory.tsx";
import { type BoardHarnessProps, READ_ONLY_VAULT } from "./harnessProps.ts";
import { useBoardScene } from "./harnessSceneMount.tsx";
import {
  HarnessContextUi,
  HarnessCropMode,
  HarnessEyedropper,
  HarnessFloatingChrome,
  HarnessLinkPicker,
  useHarnessCardActions,
  useHarnessRunner,
} from "./harnessChrome.tsx";

/**
 * The id the harness board publishes its frame under, an id of the form the core gives, so an app
 * that names it (the chat stories') reads back through the app's schema.
 */
export const HARNESS_BOARD = "01JB8Q00000000000000000BD1";

/**
 * Logs each kit card React draws, for the performance probe (#270).
 */
const logCardDraw = (id: string) => DRAW_LOG.card(id);

/**
 * A board on screen as the app's board screen draws it: the panel full bleed under the title bar
 * (ADR-0419, V3), the canvas with its dot grid, and the kit's cards over it.
 */
export function BoardHarness(props: BoardHarnessProps): ReactNode {
  const host = useRef<HTMLDivElement>(null);
  const layer = useMemo(() => new KitCardLayer(), []);
  // The harness draws again on each zoom, as a parent of the cards may.
  const [, setZoom] = useState(1);
  const { ready, failure, parts, cells, pointed, drawings, scene, chrome } = useBoardScene(
    host,
    props,
    layer,
    setZoom,
  );
  const hiddenChrome = useBoardStore((state) => state.chromeHidden);
  const commands = chrome?.commands ?? null;
  const run = useCallback((call: PageCall) => {
    try {
      commands?.run(call.command, call.input);
    } catch (error) {
      chrome?.say(error instanceof Error ? error.message : String(error));
    }
  }, [commands, chrome]);
  // The Pen flyout's Smart drawing row sets the device's preference, which the harness keeps here
  // and gives the fake board, as the app keeps it in the core and gives the controller (#168).
  const [smartDrawing, setSmartDrawing] = useState(false);
  const preference = useCallback((name: string, value: string) => {
    if (name !== "smartDrawing") return;
    setSmartDrawing(value === "on");
    chrome?.setSmartDrawing(value === "on");
  }, [chrome]);
  // The Pen flyout's presets are the core's; the harness keeps them in memory and connects them
  // to the pen, as the app connects its state (#1100).
  const [penPresets, setPenPresets] = useState<PenPresets>(DEFAULT_PEN_PRESETS);
  const penPresetsNow = useRef(penPresets);
  penPresetsNow.current = penPresets;
  useEffect(() => {
    connectPenPresets(() => penPresetsNow.current);
    return () => connectPenPresets(() => undefined);
  }, []);
  useEffect(() => scene?.setPenPressure(penPresets.pressure), [scene, penPresets.pressure]);
  const penCommand = useCallback((name: string, input: Readonly<Record<string, unknown>>) => {
    setPenPresets((kept) => fakePenCommand(kept, name, input));
  }, []);
  const grid = useBoardStore(shownGrid);
  useEffect(() => scene?.setGridStyle(grid), [scene, grid]);
  const cardActions = useHarnessCardActions(run, host);
  // A story may make one block's card fail (#95); every other story draws the registry's views.
  const failingBlock = props.failingBlock;
  const lookup = useMemo(
    () => failingBlock === undefined ? viewOf : failingLookup(failingBlock),
    [failingBlock],
  );
  const surfaceListener = useMemo(
    () => scene === null ? null : (element: HTMLElement) => scene.listenToSurface(element),
    [scene],
  );
  useHarnessRunner(props.chrome === true ? scene : null, run);
  // A note's words offered (ADR-0161) and Solve's parts it is colored by (ADR-0162) come from a
  // stand-in for the core.
  const boardCall = useMemo(() => fakeBoardCall((n) => scene?.block(n)?.text, run), [scene, run]);
  if (failure !== null) throw failure;
  return (
    <div
      style={{
        height: "var(--story-height, 100vh)",
        display: "flex",
        flexDirection: "column",
        // A title bar above the board sits at the window's top edge, as in the app.
        paddingTop: props.titleBar === undefined ? 8 : 0,
        boxSizing: "border-box",
        background: "var(--background)",
      }}
    >
      {props.chrome === true
        ? (
          <SkipToBoard
            onSkip={() => void focusBoardStop(document, host.current)}
            onFirstBlock={() => run({ command: "app.region.first_block", input: {} })}
            onShortcuts={() => run({ command: "app.help.shortcuts", input: {} })}
          />
        )
        : null}
      {props.titleBar}
      <ConnectionBannerFor reason={props.readOnly ?? null} />
      <div className="nui-workspace" data-surface="board">
        <ScreenFramePublisher
          board={HARNESS_BOARD}
          insets={chrome?.parts.insets ?? null}
          surface={host}
        />
        <main
          className="nui-lifted"
          aria-label={`${props.label} board`}
          style={{ display: "flex", flex: "1 1 auto", flexDirection: "column" }}
        >
          <div
            ref={host}
            className="nui-canvas"
            role="region"
            aria-label={props.label}
            tabIndex={-1}
            data-harness-ready={ready ? "true" : "false"}
            data-block-count={props.board.blocks.length}
            data-grid={grid === "none" ? "hidden" : "shown"}
            data-grid-style={grid}
            style={{ flex: "1 1 auto", outline: "none" }}
          >
            <StickyToneContext.Provider value={stickyTone(props.tone)}>
              <CardActionsContext.Provider value={cardActions}>
                <ViewLookupContext.Provider value={lookup}>
                  <BoardContexts call={boardCall}>
                    <SpellCheckContext.Provider value={props.spellCheck !== false}>
                      <TableCellsContext.Provider value={cells}>
                        <PointedContentContext.Provider value={pointed?.content ?? null}>
                          <DiagramDrawingsContext.Provider value={drawings}>
                            <KitCards
                              layer={layer}
                              edits={parts}
                              held={cells}
                              listenToSurface={surfaceListener}
                              onCardRender={logCardDraw}
                            />
                          </DiagramDrawingsContext.Provider>
                        </PointedContentContext.Provider>
                      </TableCellsContext.Provider>
                    </SpellCheckContext.Provider>
                  </BoardContexts>
                </ViewLookupContext.Provider>
              </CardActionsContext.Provider>
            </StickyToneContext.Provider>
            {chrome === null ? null : <HarnessLinkPicker chrome={chrome} />}
            {chrome?.comments === null || chrome?.comments === undefined
              ? null
              : <CommentLayer comments={chrome.comments} />}
            {scene === null || chrome === null ? null : (
              <HarnessEyedropper
                scene={scene}
                host={host}
                run={run}
                say={chrome.say}
              />
            )}
            {chrome?.altText === null || chrome?.altText === undefined
              ? null
              : <OpenAltTextField edit={chrome.altText} />}
            {scene === null ? null : <HarnessCropMode scene={scene} run={run} />}
            {chrome === null || chrome === undefined ||
                (props.readOnly === undefined && props.wheelBanner !== true)
              ? null
              : <BannerLaneHost insets={chrome.parts.insets} surface={host} />}
            <ReadOnlyBanners reason={props.readOnly ?? null} />
            {props.wheelBanner === true ? <FirstWheelBanner /> : null}
            {props.readOnly === "vault_moved" ||
                props.readOnly === "folder_read_only"
              ? (
                <ReachBanner
                  health={readOnlyHealth(props.readOnly)}
                  vault={READ_ONLY_VAULT}
                  onAction={() => {}}
                />
              )
              : null}
            {/* Link to's field and the question before a new site opens (#226). */}
            {props.contextUi === true || props.chrome === true ? <LinkField run={run} /> : null}
            {/* Save style as preset's name (#223), over the harness vault's presets. */}
            {props.contextUi === true || props.chrome === true
              ? <PresetDialog port={HARNESS_PRESET_PORT} />
              : null}
            {chrome === null ? null : <LinkQuestion open={chrome.openLink} />}
            {props.contextUi === true && !hiddenChrome && chrome !== null &&
                parts !== null &&
                scene !== null
              ? (
                <HarnessContextUi
                  chrome={chrome}
                  edits={parts}
                  cells={cells}
                  scene={scene}
                  surface={host}
                />
              )
              : null}
            {(props.rail === true || props.chrome === true) &&
                chrome !== null && !hiddenChrome
              ? (
                <RailColumn
                  insets={chrome.parts.insets}
                  run={run}
                  surface={host}
                  readOnly={props.readOnly !== undefined}
                  fromScreen={(client) => scene?.fromScreen(client)}
                  smartDrawing={smartDrawing}
                  preference={preference}
                  penPresets={penPresets}
                  penCommand={penCommand}
                />
              )
              : null}
            {props.chrome === true && chrome !== null
              ? (
                <HarnessFloatingChrome
                  insets={chrome.parts.insets}
                  run={run}
                  surface={host}
                  board={props.board}
                  scene={scene}
                  commands={chrome.commands}
                  frames={chrome.parts.frames}
                  {...(props.platform === undefined ? {} : { platform: props.platform })}
                  {...(props.rebound === undefined ? {} : { rebound: props.rebound })}
                  {...(props.recipes === undefined ? {} : { recipes: props.recipes })}
                />
              )
              : null}
            {props.aside}
          </div>
        </main>
      </div>
    </div>
  );
}
