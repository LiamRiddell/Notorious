/// <reference lib="dom" />
/**
 * @module
 *
 * The chrome the harness draws over the board: the context toolbar, the floating panels, the eyedropper, the link picker and the crop mode.
 */
import { harnessBrandPort } from "../fakeBrand.ts";
import {
  memo,
  Profiler,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { BoardScene, type Point } from "@notorious/canvas";
import { DEFAULT_LAYER_ID } from "@notorious/model/blocks";
import { PageCommands } from "../../../packages/app/src/pageCommands/pageCommands.ts";
import { type ImageCrop } from "@notorious/protocol";
import { CropMode } from "../../../packages/app/src/cropMode.tsx";
import { cropEdit } from "../../../packages/app/src/cropGeometry.ts";
import { BoardStop } from "../../../packages/app/src/boardStop.tsx";
import { type DropperHost, Eyedropper } from "../../../packages/app/src/eyedropper.tsx";
import { focusBoard as focusBoardStop } from "../../../packages/app/src/boardFocus.ts";
import { BoardPresence, BoardZoom } from "../../../packages/app/src/boardChrome.tsx";
import { BoardMinimap } from "../../../packages/app/src/boardMinimap.tsx";
import { ShortcutsSheet } from "../../../packages/app/src/shortcutsSheet.tsx";
import { FindBar } from "../../../packages/app/src/findBar.tsx";
import { STORE_AGENTS } from "../../../packages/app/src/agentsWatch.ts";
import { CommandPalette } from "../../../packages/app/src/commandPaletteView.tsx";
import { boardPaletteSource } from "../../../packages/app/src/paletteSources.ts";
import { withRecipes } from "../../../packages/app/src/recipePalette.ts";
import { type RecipeFixture, storyRecipeAccess } from "../recipeFixtures.ts";
import { type MinimapControl, zoomSceneAround } from "../../../packages/app/src/minimapGestures.ts";
import type { CanvasInsets } from "../../../packages/app/src/canvasInsets.ts";
import { useBoardStore } from "../../../packages/app/src/store/boardStore.ts";
import type { PageCall } from "../../../packages/app/src/toolSlots.ts";
import type { TableCells } from "../../../packages/plugin-tables/src/tableCells.ts";
import {
  ContextToolbar,
  type ContextToolbarProps,
} from "../../../packages/app/src/contextToolbar.tsx";
import { menuEntries, menuLabel } from "../../../packages/app/src/menuEntries.ts";
import { BoardStyles } from "../../../packages/app/src/boardStyles.ts";
import { PopupMenu } from "../../../packages/app/src/overlays.tsx";
import type { EditController } from "../../../packages/app/src/editing/editController/editController.ts";
import { readerOf } from "../headerHarness.ts";
import { EdgeChips } from "../../../packages/app/src/edgeChips.tsx";
import { PluginBoardViews } from "../../../packages/app/src/plugins/pluginBoardViews.tsx";
import { PluginBoardPanels } from "../../../packages/app/src/plugins/pluginBoardViews.tsx";
import { PluginPresentingViews } from "../../../packages/app/src/plugins/pluginBoardViews.tsx";
import { linkedBlockAt } from "../../../packages/app/src/linkedAt.ts";
import { type Revision } from "../harnessChrome.ts";
import { harnessFrames } from "../harnessScenery.ts";
import type { HarnessBoard } from "../fixtures/baseBoards.ts";
import { type CardActions } from "../../../packages/app/src/blocks/shared/cardActions.ts";
import type { CommandName } from "../../../packages/app/src/blocks/shared/contract.ts";
import { LinkPicker } from "../../../packages/app/src/linkPicker.tsx";
import type { ActionTarget, MenuRow } from "../../../packages/app/src/blocks/shared/contract.ts";
import { HARNESS_REACTOR } from "./harnessProps.ts";
import type { Mounted } from "./harnessSceneMount.tsx";

/**
 * The context toolbar inside React's Profiler, which counts every time the toolbar draws for the
 * plays and the performance probe. It is kept apart from what draws around it (the harness on
 * each zoom frame, the menu's own subscription), as the board screen keeps its toolbar apart,
 * so the count is the toolbar's own draws: a Profiler drawn again by its parent reports a draw
 * even when the toolbar inside it drew nothing.
 */
const CountedToolbar = memo(function CountedToolbar(
  props: ContextToolbarProps & {
    readonly count: (id: string, phase: string, ms: number) => void;
  },
): ReactNode {
  const { count, ...toolbar } = props;
  return (
    <Profiler id="context-toolbar" onRender={count}>
      <ContextToolbar {...toolbar} />
    </Profiler>
  );
});

/**
 * The context toolbar and the open menu over the harness's board, as the board screen draws
 * them; the toolbar's own draws are counted (`CountedToolbar`), which the plays and the
 * performance probe read.
 */
export function HarnessContextUi(
  props: {
    readonly chrome: Mounted["chrome"];
    readonly edits: EditController;
    /**
     * The board's table cells, whose held cell's sections the toolbar shows (#1410).
     */
    readonly cells: TableCells | null;
    readonly scene: BoardScene;
    /**
     * The canvas, which takes the keyboard back from the toolbar on Escape.
     */
    readonly surface: React.RefObject<HTMLDivElement | null>;
  },
): ReactNode {
  const { chrome, edits, scene } = props;
  const { parts, menus } = chrome;
  const menu = useSyncExternalStore(
    parts.menu.subscribe,
    parts.menu.current,
    parts.menu.current,
  );
  // However a dropped line's picker closes, the line is settled, as on the board screen (#118).
  useEffect(() => () => {
    if (menu?.drop !== undefined) menus.closeDrop?.(menu.drop);
  }, [menu, menus]);
  // As the board screen's menu: drawn again when the selected kinds' rows or holds change.
  const instances = chrome.instances;
  useSyncExternalStore(
    instances.subscribe,
    instances.snapshot,
    instances.snapshot,
  );
  const lockedBy = useCallback((id: string) => scene.lockedBy(id), [scene]);
  const self = useCallback(() => HARNESS_REACTOR, []);
  const run = useCallback(
    (does: ActionTarget) => menus.runAction(does, undefined),
    [menus],
  );
  const more = useCallback((at: Point, extra: readonly MenuRow[]) => {
    const block = scene.selection[0] ?? scene.connectorSelection[0];
    if (block !== undefined) {
      parts.menu.set({ at, block, extra, fromMore: true });
    }
  }, [scene, parts]);
  const { surface: host } = props;
  const focusBoard = useCallback(
    () => void focusBoardStop(document, host.current),
    [host],
  );
  const surface = useCallback(
    (element: HTMLElement) => scene.listenToSurface(element),
    [scene],
  );
  const count = useCallback((_id: string, _phase: string, ms: number) => {
    parts.renders++;
    if (Number.isFinite(ms) && ms >= 0) parts.renderMs += ms;
  }, [parts]);
  // The style popovers preview through the scene and run through the menus, as in the app.
  const styles = useMemo(
    () =>
      new BoardStyles({
        previewStyle: (ids, patch) => scene.previewStyle(ids, patch),
        runAction: (target) => menus.runAction(target, undefined),
        onBoard: (id) => scene.block(id) !== undefined,
        block: (id) => scene.block(id),
        previewLines: (ids, patch) => scene.previewLineStyle(ids, patch),
        lineOnBoard: (id) => scene.connector(id) !== undefined,
        // The harness vault's brand colors, kept in memory (#221).
        brand: harnessBrandPort((message) => menus.say?.(message)),
        // The person's last style per kind, kept on the fake board (#200).
        memory: chrome.lastStyles,
        tags: () => chrome.tags(),
      }),
    [scene, menus, chrome.lastStyles],
  );
  return (
    <>
      <CountedToolbar
        count={count}
        instances={chrome.instances}
        connectors={parts.connectors}
        presenter={parts.presenter}
        edits={edits}
        lockedBy={lockedBy}
        self={self}
        agents={STORE_AGENTS}
        {...(props.cells === null ? {} : { cells: props.cells })}
        run={run}
        more={more}
        listenToSurface={surface}
        menuOpen={menu?.fromMore === true}
        focusBoard={focusBoard}
        styles={styles}
        {...(menus.say === undefined ? {} : { say: menus.say })}
      />
      {menu === null ? null : (
        <PopupMenu
          at={menu.at}
          entries={menuEntries(menus, menu)}
          label={menuLabel(menu)}
          glass
          onClose={() => parts.menu.set(null)}
        />
      )}
    </>
  );
}

/**
 * Offers the harness's command runner to the title bar's board menu through the board store, as
 * the board screen offers its own, for as long as the scene is up.
 */
export function useHarnessRunner(
  scene: BoardScene | null,
  run: (call: PageCall) => void,
): void {
  useEffect(() => {
    if (scene === null) return;
    useBoardStore.getState().setRunner({
      run,
      get snapToGrid() {
        return scene.snapToGrid;
      },
    });
    return () => useBoardStore.getState().setRunner(null);
  }, [scene, run]);
}

/**
 * Who else is here and the zoom card with the board's minimap, as the board screen draws them.
 */
export function HarnessFloatingChrome(
  props: {
    readonly insets: CanvasInsets;
    readonly run: (call: PageCall) => void;
    readonly surface: React.RefObject<HTMLDivElement | null>;
    readonly board: HarnessBoard;
    readonly scene: BoardScene | null;
    readonly commands: PageCommands;
    readonly platform?: "windows" | "macos";
    readonly rebound?: Readonly<Record<string, readonly string[]>>;
    readonly recipes?: RecipeFixture;
    /**
     * Goes up with each change to the board, for the Frames panel.
     */
    readonly frames: Revision;
  },
): ReactNode {
  const { board, surface, scene } = props;
  const source = useMemo(() => ({ drawnBlocks: () => board.blocks }), [board]);
  // The keys a person rebound, as the sheet reads them: by row id.
  const reboundKeys = useMemo(
    () => props.rebound === undefined ? undefined : new Map(Object.entries(props.rebound)),
    [props.rebound],
  );
  // The commands the palette lists are the story board's own, run as a key runs them.
  const palette = useMemo(
    () =>
      withRecipes(
        boardPaletteSource(props.commands, props.run, props.platform ?? "windows"),
        props.recipes === undefined ? null : storyRecipeAccess(props.recipes),
      ),
    [props.commands, props.run, props.platform, props.recipes],
  );
  // The Frames panel reads the scene's frames when it opens (#104), and again after each change.
  const framesRevision = useSyncExternalStore(
    props.frames.subscribe,
    props.frames.current,
  );
  const frames = useMemo(() => scene === null ? null : harnessFrames(scene), [
    scene,
  ]);
  // The minimap moves the harness's own scene, as it moves the board's through its controller.
  const control = useMemo((): MinimapControl | null =>
    scene === null ? null : {
      setCamera: (camera) => scene.setCamera(camera),
      zoomAround: (point, factor, smooth) => zoomSceneAround(scene, point, factor, smooth),
    }, [scene]);
  // While the frames are presented the slide is all there is (#235).
  const presenting = useBoardStore((state) => state.presenting);
  const hidden = useBoardStore((state) => state.chromeHidden);
  if (presenting) {
    return (
      <PluginPresentingViews
        run={props.run}
        linkedAt={(point, held) => scene === null ? undefined : linkedBlockAt(scene, point, held)}
      />
    );
  }
  // With the controls hidden only Find and the palette remain (#207).
  if (hidden) {
    return (
      <>
        <FindBar insets={props.insets} surface={surface} run={props.run} />
        <CommandPalette source={palette} />
      </>
    );
  }
  return (
    <>
      <BoardPresence insets={props.insets} surface={surface} run={props.run} />
      <PluginBoardViews insets={props.insets} surface={surface} run={props.run} />
      <EdgeChips run={props.run} />
      <BoardStop name="Story" source={readerOf(scene)} />
      <BoardZoom
        insets={props.insets}
        surface={surface}
        run={props.run}
        map={
          <BoardMinimap
            source={source}
            surface={surface}
            revision={0}
            control={control}
            run={props.run}
          />
        }
      />
      <ShortcutsSheet
        insets={props.insets}
        surface={surface}
        {...(props.platform === undefined ? {} : { platform: props.platform })}
        {...(reboundKeys === undefined ? {} : { rebound: reboundKeys })}
      />
      <PluginBoardPanels
        insets={props.insets}
        surface={surface}
        run={props.run}
        layerOf={(id) => scene?.layerOf(id) ?? DEFAULT_LAYER_ID}
        frames={frames}
        framesRevision={framesRevision}
      />
      <FindBar insets={props.insets} surface={surface} run={props.run} />
      <CommandPalette source={palette} />
    </>
  );
}

/**
 * What the harness's cards may do from their own controls, as the board screen gives them: run
 * through the page's runner, select a block on the board drawn in `surface`, and which card is being
 * named.
 */
export function useHarnessCardActions(
  run: (call: PageCall) => void,
  surface: React.RefObject<HTMLDivElement | null>,
): CardActions {
  const naming = useBoardStore((state) => state.naming);
  return useMemo(() => ({
    run: (command: CommandName, input: unknown) => run({ command, input }),
    selectAlone: (id: string) => {
      run({ command: "board.selection.set", input: { ids: [id] } });
      surface.current?.focus({ preventScroll: true });
    },
    naming,
  }), [run, surface, naming]);
}

/**
 * The eyedropper while it picks (#220), as the board screen draws it: over the cards, reading the
 * scene, setting the color through the page's runner.
 */
export function HarnessEyedropper(
  props: {
    readonly scene: BoardScene;
    readonly host: React.RefObject<HTMLDivElement | null>;
    readonly run: (call: PageCall) => void;
    readonly say: (message: string) => void;
  },
): ReactNode {
  const picking = useBoardStore((state) => state.picking);
  const { scene, host, run, say } = props;
  const dropper = useMemo((): DropperHost => ({
    scene: () => scene,
    canvas: () => host.current,
    restyle: (ids, patch) => run({ command: "board.block.style", input: { ids, patch } }),
    say,
  }), [scene, host, run, say]);
  if (picking === null) return null;
  return (
    <Eyedropper
      host={dropper}
      picking={picking}
      onDone={() => useBoardStore.getState().setPicking(null)}
    />
  );
}

/**
 * The board picker while it is open, as the board screen draws it.
 */
export function HarnessLinkPicker(
  props: { readonly chrome: Mounted["chrome"] },
): ReactNode {
  const pick = useBoardStore((state) => state.linkPicker);
  const { links, board, entries } = props.chrome;
  if (pick === null) return null;
  return (
    <LinkPicker
      entries={entries()}
      board={board}
      pick={pick}
      onChoose={(document) => void links.chosen(pick, document)}
      onNewBoard={() => void links.fresh(pick)}
      onClose={() => useBoardStore.getState().openLinkPicker(null)}
    />
  );
}

/**
 * Crop mode over the image the store names, as the board screen draws it (ADR-0124): ending it
 * selects the image again, and Done keeps a changed crop as one change.
 */
export function HarnessCropMode(
  props: { readonly scene: BoardScene; readonly run: (call: PageCall) => void },
): ReactNode {
  const cropping = useBoardStore((state) => state.cropping);
  const camera = useBoardStore((state) => state.camera);
  const block = cropping === null ? undefined : props.scene.block(cropping.block);
  if (cropping === null || block?.image === undefined || camera === null) {
    return null;
  }
  const image = block.image;
  const end = (rect: ImageCrop | null) => {
    useBoardStore.getState().setCropping(null);
    props.scene.setSelection([block.id]);
    const edit = rect === null ? null : cropEdit(block.id, rect, image.crop);
    if (edit !== null) props.run(edit);
  };
  return (
    <CropMode
      key={block.id}
      image={{ x: block.x, y: block.y, w: block.w, h: block.h, image }}
      url={block.picture?.state === "ready" ? block.picture.url : null}
      camera={camera}
      onDone={end}
      onCancel={() => end(null)}
    />
  );
}
