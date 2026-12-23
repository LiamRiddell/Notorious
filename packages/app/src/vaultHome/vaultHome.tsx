/**
 * @module
 *
 * The vault home: the screen of boards a person starts from.
 */
import { BoardDetailsDialog, boardDetailsSource } from "../boardDetails.tsx";
import { Boards } from "../homeBoards.tsx";
import { type KeyboardEvent, type ReactNode, useEffect, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { translate, useTranslate } from "../language.ts";
import { inVaultMessages } from "../vaultMessages.tsx";
import { lastPress, type MenuEntry, PopupMenu } from "../overlays.tsx";
import { entryForMenu, entryKeyOn, isMenuKey } from "../entryContextMenu.ts";
import { planHomeIntent } from "../homeIntent.ts";
import type { AppSnapshot, TreeEntry } from "../types.ts";
import { shownStartingPoints, type StartingPointId } from "../startingPoints.ts";
import { useAppStore } from "../store/appStore.ts";
import { useHomeScroll } from "../homeScroll.ts";
import { useBoardStore } from "../store/boardStore.ts";
import { useNavStore, useReportExportable } from "../navStore.ts";
import { sayRefusal } from "../navigation.ts";
import { boardActions, boardCommandHandlers, useDeleteHandOver } from "../homeEntryActions.ts";
import { dragStartsOnCardLink, useBoardDrag } from "../homeEntryDrag.ts";
import { starterActions } from "../homeStarters.ts";
import { ExportDialog } from "../exportDialog.tsx";
import { homeExport } from "../homeExport.ts";
import type { Template } from "@notorious/protocol";
import { blocksLine, builtInShown, templatesOffered } from "../templateList.ts";
import { useExplorer } from "../explorer.tsx";
import { HomeToasts } from "../homeToasts.tsx";
import { exportToastHold } from "../homeToastHold.ts";
import { useToastHold } from "../toastHold.ts";
import { useModalOpen } from "../toastLayer.tsx";
import { homeProjectOf, useHomeProject } from "../homeProject.ts";
import { useCardPreviews } from "../homeCardPreview.tsx";
import {
  boardCount,
  boardsIn,
  type ExportScope,
  type HomeActions,
  type Naming,
  type OpenMenu,
  starredFirst,
} from "./homeHelpers.ts";
import { entryMenu, RecentlyDeleted, StartFirstProject, useUndoDelete } from "./homeEntryMenu.tsx";
import { useFocusAfterClose } from "../focusAfterClose.ts";
import { IconDialog, keepNaming, NameDialog, nameDialogLook } from "./nameDialog.tsx";

/**
 * The vault home.
 */
export const VaultHome = inVaultMessages(HomeScreen);

/**
 * The vault home once its messages are in.
 */
function HomeScreen(
  props: { readonly app: AppSnapshot; readonly actions: HomeActions },
): ReactNode {
  const { app, actions } = props;
  const translate = useTranslate();
  const exportScope = actions.exportScope; // held apart: the dialog below runs the one checked
  useReportExportable(exportScope !== undefined);
  const projects = app.entries.filter((entry) => entry.kind === "project");
  // The pick made on Home outlives it (Settings and Back) until a board is opened (#2299).
  const vaultId = app.vault?.id ?? null;
  const chosen = useHomeProject((state) => state.vault === vaultId ? state.chosen : undefined);
  const setChosen = (next: string | null) => useHomeProject.getState().choose(vaultId, next);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  // The board whose details dialog is open, from a row's or card's menu (ADR-0446).
  const [detailsOf, setDetailsOf] = useState<TreeEntry | null>(null);
  const detailsSource = detailsOf === null ? null : boardDetailsSource(
    app,
    detailsOf,
    app.entries.find((entry) => entry.id === detailsOf.parent)?.name ?? null,
  );
  const [naming, setNaming] = useState<Naming | null>(null);
  const [renamingTitle, setRenamingTitle] = useState(false);
  const [icon, setIcon] = useState<TreeEntry | null>(null);
  const [exporting, setExporting] = useState<ExportScope | null>(null);
  const exportProgress = useAppStore((state) => state.exportProgress);
  const folderWaiting = useAppStore((state) => state.folderWaiting);
  const [exported, setExported] = useState<
    { summary: string; folder: string; failed?: boolean } | null
  >(null);
  const explorer = useExplorer();
  // The boards' cached pictures, read through the app's reader where it offers one (#160).
  const previews = useCardPreviews(actions.readPreview, actions.paintPreview);
  const [showDeleted, setShowDeleted] = useState(false);
  const removed = app.removed ?? [];
  // A dialog shelves the toasts (#483).
  const shelved = useModalOpen();
  const undo = useUndoDelete(removed, shelved, actions.restore);
  // The export's outcome goes by itself like any toast, and waits while a dialog or the pointer holds.
  const exportHold = exportToastHold(exported, shelved, explorer !== null);
  useToastHold(exportHold.shown, exportHold.withAction, () => setExported(null), exported);
  // The person's pick, else the project of the board opened last, else the first project; a project
  // that went away falls back (#2299).
  const project = homeProjectOf(app.entries, app.vault?.recentBoards ?? [], chosen);
  const boards = starredFirst(boardsIn(app.entries, project));
  const handOver = useDeleteHandOver();
  // A reload opens Home scrolled to where it was, once the boards reach that far.
  const homeRoot = useHomeScroll(boards.length + projects.length);
  // A board card dragged onto a project row in the panel moves there, as Move to project does (#3441).
  const pressBoard = useBoardDrag(app.entries, boardActions(actions, projects).move);
  const rename = (entry: TreeEntry) => setNaming({ kind: "rename", entry, name: entry.name });
  // The rows of an entry's menu, which its keys run too (S, F2 and Delete show on their rows).
  const rowsFor = (entry: TreeEntry): MenuEntry[] =>
    entryMenu(entry, {
      open: (picked) => picked.kind === "board" ? actions.openBoard(picked) : select(picked.id),
      rename,
      ...(actions.duplicate === undefined
        ? {}
        : { duplicate: (picked: TreeEntry) => void actions.duplicate?.(picked) }),
      ...(actions.setLook === undefined
        ? {}
        : { changeIcon: (picked: TreeEntry) => setIcon(picked) }),
      ...(actions.exportScope === undefined ? {} : {
        exportProject: (picked: TreeEntry) => setExporting({ kind: "project", entry: picked }),
        exportBoard: (picked: TreeEntry) => setExporting({ kind: "board", entry: picked }),
      }),
      ...boardActions(actions, projects),
      ...boardCommandHandlers(actions),
      details: (picked: TreeEntry) => setDetailsOf(picked),
      remove: (picked) =>
        void actions.remove(picked.id).then(
          handOver.done((removal) => undo.deleted(picked.name, removal)),
          handOver.refused(sayRefusal),
        ),
    });
  const openEntryMenu = (entry: TreeEntry, at: { x: number; y: number } = lastPress()) =>
    setMenu({ at, label: entry.name, width: ENTRY_MENU_WIDTH, entries: rowsFor(entry) });
  const select = (next: string | null) => {
    setShowDeleted(false);
    setRenamingTitle(false);
    setChosen(next);
  };
  const newProject = () => setNaming({ kind: "project", name: "" });
  // A dialog Home was asked for from another screen has nothing to give the keyboard back to.
  useFocusAfterClose(naming !== null || exporting !== null);
  // The crumbs, the navigation panel and the keys ask Home for a project's page (with its menu),
  // the New project dialog, Recently deleted or the Export vault dialog, once (ADR-0278,
  // ADR-0565). A project that is gone falls back to the first, as a deleted one does.
  const intent = useNavStore((state) => state.intent);
  useEffect(() => {
    if (intent === null) return;
    const taken = useNavStore.getState().takeIntent();
    if (taken === null) return;
    const plan = planHomeIntent(taken, app.entries, removed.length, exportScope !== undefined);
    if (plan.project !== undefined) select(plan.project);
    if (plan.newProject) newProject();
    if (plan.deleted) setShowDeleted(true);
    if (plan.exportVault) setExporting({ kind: "vault" });
    if (plan.menu !== undefined) openEntryMenu(plan.menu.entry, plan.menu.at);
  }, [intent]);
  // Ask an agent shows in the header only with a model set up, the one rule every agent part follows.
  const agents = useBoardStore((state) => state.agentsReady);
  const start = (point: StartingPointId) => void actions.createBoard(project, point);
  const { fromTemplate, trySample } = starterActions(actions, project, select);
  // New board in the header opens the starting points under it, then the vault's templates.
  const newBoard = (opener: HTMLElement) =>
    setMenu({
      at: { x: 0, y: 0 },
      anchor: { element: opener, placement: "bottom-end" },
      entries: startingMenu(start, app.vault?.templates ?? [], fromTemplate),
      width: STARTING_MENU_WIDTH,
      label: translate("mainMenu.newBoard"),
    });
  // S, F2, Delete and Ctrl+Enter on a board or project run the menu row that shows that key.
  const keyOnEntry = (event: KeyboardEvent<HTMLElement>): boolean => {
    const run = entryKeyOn(event, (id) => {
      const entry = app.entries.find((item) => item.id === id);
      return entry === undefined ? [] : rowsFor(entry);
    });
    handOver.arm(run !== null && event.key === "Delete" ? event.target : null);
    run?.();
    return run !== null;
  };
  const deletedShown = showDeleted && removed.length > 0;
  const empty = projects.length === 0 && boards.length === 0;
  const current = projects.find((entry) => entry.id === project);
  // Right-click, Shift+F10 or the menu key on a project row or a board card opens the menu its
  // More button opens (#484), at the pointer or under the part.
  const contextMenuAt = (target: unknown, pointer: { x: number; y: number } | null): boolean => {
    const found = entryForMenu(target, pointer);
    const entry = found === null ? undefined : app.entries.find((item) => item.id === found.entry);
    if (found === null || entry === undefined) return false;
    openEntryMenu(entry, { x: found.at.x, y: found.at.y });
    return true;
  };
  return (
    <div
      ref={homeRoot}
      className="nui-workspace relative"
      role="tabpanel"
      aria-label={translate("vaultHome.home")}
      onPointerDown={pressBoard}
      onDragStart={(event) => {
        if (dragStartsOnCardLink(event.target)) event.preventDefault();
      }}
      onContextMenu={(event) => {
        if (contextMenuAt(event.target, { x: event.clientX, y: event.clientY })) {
          event.preventDefault();
        }
      }}
      onKeyDown={(event) => {
        if (isMenuKey(event) && contextMenuAt(event.target, null)) event.preventDefault();
        else if (keyOnEntry(event)) event.preventDefault();
      }}
    >
      <Nui.Page
        menuButton={false}
        aria-label={translate("vaultHome.home")}
        {...pageHeader({
          deletedShown,
          empty,
          current,
          boards: boards.length,
          renaming: renamingTitle,
          newBoard,
          // Ask an agent (#1442): a blank board, whose prompt box asks the board agent.
          ...(agents ? { ask: () => start("blank") } : {}),
        })}
        {...(current === undefined || deletedShown
          ? {}
          : { onTitleClick: () => setRenamingTitle(true) })}
        onRename={(name) => {
          setRenamingTitle(false);
          if (current === undefined || name === current.name) return;
          void actions.rename(current.id, name).catch(sayRefusal);
        }}
        onRenameCancel={() => setRenamingTitle(false)}
        toasts={
          <HomeToasts
            shelved={shelved}
            exported={exported}
            dismissExported={() => setExported(null)}
            {...(explorer === null ? {} : { showFolder: explorer })}
            deleted={undo.shown}
            undo={undo.undo}
            dismissDeleted={undo.dismiss}
          />
        }
      >
        {deletedShown
          ? <RecentlyDeleted removed={removed} restore={actions.restore} />
          : empty
          ? <StartFirstProject newProject={newProject} trySample={trySample} />
          : (
            <Boards
              boards={boards}
              {...{ project: project ?? "", projectName: current?.name ?? "" }}
              summaries={app.summaries ?? {}}
              working={app.working ?? []}
              previews={previews}
              open={actions.openBoard}
              menu={openEntryMenu}
              start={start}
              vault={app.vault?.id ?? null}
              recent={app.vault?.recentBoards ?? []}
              {...(actions.homeChoice === undefined ? {} : { choose: actions.homeChoice })}
            />
          )}
      </Nui.Page>
      {detailsSource === null ? null : (
        <BoardDetailsDialog
          source={detailsSource}
          explorer={explorer}
          onClose={() => setDetailsOf(null)}
        />
      )}
      {menu === null ? null : (
        <PopupMenu
          at={menu.at}
          entries={menu.entries}
          label={menu.label ?? translate("vaultHome.actions")}
          {...(menu.width === undefined ? {} : { width: menu.width })}
          {...(menu.anchor === undefined
            ? {}
            : { anchor: menu.anchor.element, placement: menu.anchor.placement })}
          onClose={() => setMenu(null)}
        />
      )}
      {naming === null ? null : (
        <NameDialog
          {...nameDialogLook(naming, projects)}
          onClose={() => setNaming(null)}
          onDone={async (name, look) => {
            const created = await keepNaming(naming, name, look, actions);
            if (naming.kind === "project") select(created);
            setNaming(null);
          }}
        />
      )}
      {exporting === null || exportScope === undefined ? null : (
        <ExportDialog
          name={exporting.kind === "vault"
            ? app.vault?.name ?? translate("app.theVault")
            : exporting.entry.name}
          folder={app.defaultLocation.replace(/[\\/]Notorious[\\/]?$/, "")}
          oneFile={exporting.kind === "board"}
          progress={exportProgress}
          waiting={folderWaiting}
          onExport={(request) => homeExport(exporting, request, exportScope)}
          onDone={(summary, _folder, item) => {
            setExporting(null);
            setExported({ summary, folder: item });
          }}
          onFailed={(message) => setExported({ summary: message, folder: "", failed: true })}
          onClose={() => setExporting(null)}
        />
      )}
      {icon === null ? null : (
        <IconDialog
          entry={icon}
          onClose={() => setIcon(null)}
          onDone={(look) => {
            setIcon(null);
            void actions.setLook?.(icon.id, look).catch(sayRefusal);
          }}
        />
      )}
    </div>
  );
}

/**
 * The page's header for what Home shows: Recently deleted, nothing for a vault with no
 * projects, or the project with its board count and, when it has boards, New board. With a model
 * set up (`ask`, #1442) Ask an agent comes before New board, which stays the primary at the end:
 * it makes a blank board in the project whose prompt box asks the board agent.
 */
export function pageHeader(
  shown: {
    readonly deletedShown: boolean;
    readonly empty: boolean;
    readonly current: TreeEntry | undefined;
    readonly boards: number;
    readonly renaming: boolean;
    readonly newBoard: (opener: HTMLElement) => void;
    readonly ask?: () => void;
  },
): {
  title?: string;
  titleSize?: "title-lg";
  meta?: string;
  titleEditing?: boolean;
  actions?: ReactNode;
} {
  if (shown.deletedShown) {
    return {
      title: translate("vaultHome.recentlyDeleted"),
      titleSize: "title-lg",
      meta: translate("vaultHome.recentlyDeletedMeta"),
    };
  }
  if (shown.empty) return {};
  const ask = shown.ask === undefined
    ? null
    : (
      <Nui.Button key="ask" variant="assistant" icon="assistant" onClick={shown.ask}>
        {translate("mainMenu.askAgent")}
      </Nui.Button>
    );
  return {
    title: shown.current?.name ?? translate("vaultHome.boardsInNoProject"),
    titleEditing: shown.renaming && shown.current !== undefined,
    // With no boards yet, "No boards yet" says so and its New board is the view's one action.
    ...(shown.boards === 0 ? (ask === null ? {} : { actions: ask }) : {
      meta: boardCount(shown.boards),
      actions: (
        <>
          {ask}
          <Nui.Button
            icon="plus"
            aria-haspopup="menu"
            onClick={(event) => shown.newBoard(event.currentTarget)}
          >
            {translate("mainMenu.newBoard")}
          </Nui.Button>
        </>
      ),
    }),
  };
}

/**
 * How wide a board's menu is drawn on Home: wide enough for "Open in a new window" beside its
 * Ctrl + Enter, which the kit's 280 pixel menu cut to "Open in a new wi...".
 */
export const ENTRY_MENU_WIDTH = 320;

/**
 * How wide the starting-point menu is drawn, so it opens with its end under New board's.
 */
export const STARTING_MENU_WIDTH = 320;

/**
 * The starting points as menu entries, each with its icon, tone and line; then, when a board can
 * be made from a template, From a template, opening the built-in ones (ADR-0242) and then the
 * vault's own by name (#228).
 */
export function startingMenu(
  start: (point: StartingPointId) => void,
  templates: readonly Template[] = [],
  fromTemplate?: (template: Template) => void,
): MenuEntry[] {
  const points = shownStartingPoints().map((point): MenuEntry => ({
    label: point.label,
    icon: point.icon,
    ...(point.tone === undefined ? {} : { tone: point.tone }),
    description: point.description,
    run: () => start(point.id),
  }));
  if (fromTemplate === undefined || !templatesOffered(templates)) return points;
  const row = (template: Template): MenuEntry => ({
    label: template.name,
    description: template.description === "" ? blocksLine(template.blocks) : template.description,
    run: () => fromTemplate(template),
  });
  // The built-in ones first (ADR-0242), then the vault's own.
  const items = [
    ...builtInShown().map(row),
    ...(templatesOffered(templates, true) ? [{ label: "", separator: true }] : []),
    ...templates.map(row),
  ];
  return [
    ...points,
    { label: "", separator: true },
    {
      label: translate("vaultHome.fromTemplate"),
      icon: "layout-dashboard",
      description: translate("vaultHome.fromTemplateDescription"),
      items,
    },
  ];
}
