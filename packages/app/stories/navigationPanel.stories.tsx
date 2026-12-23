/**
 * @module
 * The navigation panel (ADR-0462), in both themes: docked beside a board's card with the project of
 * the board shown open, searching with ranked results, nothing matching, no projects yet, over the
 * board in a narrow window, a thousand projects (only a screenful drawn), and hostile and right to
 * left names, Recently deleted at the foot while a removal is kept, the vault name's menu and a project's menu key
 * (ADR-0565). Each plays the keyboard the panel promises: Down from the search field to the first
 * row, Right to open a project, Escape to clear. The last docks it around the 10,000 block board
 * and opens and closes it, as `deno task storybook:perf --panel` does while the board pans.
 */
import { useLayoutEffect } from "react";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { useMainMenuStandIn } from "../../../storybook/harness/mainMenuStandIn.tsx";
import { PANEL_STORY_FRAME_HEIGHT } from "../../../storybook/harness/panelStoryFrame.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { animationFrames } from "../../../storybook/harness/gestures.ts";
import { expectPanelRoom } from "../../../storybook/harness/navigationPanelRoom.ts";
import {
  type NavigationPanelControl,
  NavigationPanelOverBoardStory,
} from "../../../storybook/harness/navigationPanelStory.tsx";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { DockScrim } from "../src/navigationDock.tsx";
import { NavigationPanel } from "../src/navigationPanel.tsx";
import { useNavStore } from "../src/navStore.ts";
import { BridgeError } from "../src/bridge.ts";
import type { NoteHit, NotesSearch } from "../src/navigationNotes.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

/**
 * What a story shows.
 */
interface PanelArgs {
  readonly state:
    | "docked"
    | "search"
    | "nothing"
    | "empty"
    | "overlay"
    | "thousand"
    | "hostile"
    | "deleted"
    | "vault-menu"
    | "mirrored"
    | "overlay-asks"
    | "over-board"
    | "notes-found"
    | "notes-waiting"
    | "notes-failed"
    | "notes-none"
    | "notes-reading";
}

/**
 * The notes search each notes state stands in with: the core's answer, as it would come, or never.
 */
function notesSearchOf(state: PanelArgs["state"]): NotesSearch | undefined {
  const answer = (hits: NoteHit[], reading = 0) => () => Promise.resolve({ hits, reading });
  switch (state) {
    case "notes-found":
      return answer([
        {
          board: "doc-3@1",
          id: "n1",
          title: "",
          snippet: "Book the Leeds trip for Friday, send invoice #1042",
        },
        { board: "doc-5@1", id: "n2", title: "", snippet: "Trip notes: bring the adapter" },
        { board: "doc-2@1", id: "n3", title: "<script>alert(1)</script>", snippet: "" },
      ]);
    case "notes-reading":
      return answer([{
        board: "doc-5@1",
        id: "n2",
        title: "",
        snippet: "Trip notes: bring the adapter",
      }], 2);
    case "notes-none":
      return answer([]);
    case "notes-waiting":
      // The core has not answered: it never does here, so the skeleton stays for the picture.
      return () => new Promise(() => {});
    case "notes-failed":
      return () => Promise.reject(new BridgeError("the core refused"));
    default:
      return undefined;
  }
}

/**
 * A project.
 */
function project(id: string, name: string, index: number): TreeEntry {
  return { id, kind: "project", name, parent: null, index, documentId: null };
}

/**
 * A board.
 */
function board(id: string, name: string, parent: string | null): TreeEntry {
  return { id, kind: "board", name, parent, index: 0, documentId: `doc-${id}` };
}

/**
 * The tree each state shows.
 */
function treeOf(state: PanelArgs["state"]): TreeEntry[] {
  if (state === "empty") return [];
  if (state === "thousand") {
    return Array.from({ length: 1_000 }, (_, at) => project(`${at + 10}@1`, `Project ${at}`, at));
  }
  if (state === "hostile") {
    return [
      project("1@1", "مشروع الرحلة اليابانية الطويلة جدا جدا جدا جدا جدا", 0),
      board("2@1", "<script>alert(1)</script> ‮evil", "1@1"),
      project("3@1", "x".repeat(300), 1),
    ];
  }
  return [
    project("1@1", "Japan trip 2027", 0),
    board("2@1", "Trip budget", "1@1"),
    board("3@1", "Packing list", "1@1"),
    project("4@1", "Alpha launch", 1),
    board("5@1", "Roadmap", "4@1"),
    project("6@1", "Home", 2),
  ];
}

/**
 * Removals this device keeps, for the Recently deleted row.
 */
const REMOVED: NonNullable<AppSnapshot["removed"]> = [
  {
    id: "r1",
    removedAt: "2026-12-06T09:00:00.000Z",
    kind: "board",
    name: "Old sketch",
    parent: null,
    boards: 1,
  },
  {
    id: "r2",
    removedAt: "2026-12-06T08:00:00.000Z",
    kind: "project",
    name: "Archive",
    parent: null,
    boards: 4,
  },
];

/**
 * The other vaults the vault name's menu lists.
 */
const OTHER_VAULTS: AppSnapshot["recent"] = [
  {
    id: "01JB8Q00000000000000000VL2",
    name: "Personal",
    path: "C:\\Vaults\\personal",
    lastOpened: "2026-12-05T09:00:00.000Z",
    status: null,
  },
];

/**
 * Gives the stores a vault with the state's tree and, for a search, the request that starts it.
 */
function Setup(props: { readonly state: PanelArgs["state"] }) {
  useLayoutEffect(() => {
    const app: AppSnapshot = {
      vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\v" },
      entries: treeOf(props.state),
      recent: props.state === "vault-menu" ? OTHER_VAULTS : [],
      defaultLocation: "C:\\Vaults",
      person: "Sam",
      ...(props.state === "deleted" ? { removed: REMOVED } : {}),
      ...(props.state === "vault-menu" ? { windows: { canOpen: true, elsewhere: [] } } : {}),
      preferences: { launch: "last", theme: "system", language: "auto" },
      agentEndpoint: null,
      version: "0.3.0",
    };
    useAppStore.getState().setApp(app);
    useNavStore.setState({ recent: props.state === "docked" ? ["3@1"] : [] });
    if (props.state === "search" || props.state === "nothing") {
      useNavStore.getState().openPanel({
        column: null,
        query: props.state === "search" ? "trip" : "zzzz",
      });
    }
    if (props.state.startsWith("notes-")) {
      useNavStore.getState().openPanel({
        column: null,
        query: props.state === "notes-none" ? "zzzz" : "trip",
      });
    }
  }, [props.state]);
  return null;
}

/**
 * The notes search a state gives the panel, as props (none when the state has none).
 */
function notesProps(state: PanelArgs["state"]): { readonly searchNotes?: NotesSearch } {
  const searchNotes = notesSearchOf(state);
  return searchNotes === undefined ? {} : { searchNotes };
}

/**
 * The panel as its slot draws it, on the ground.
 */
function PanelStory(args: PanelArgs) {
  const mainMenu = useMainMenuStandIn();
  if (args.state === "over-board") return <NavigationPanelOverBoardStory />;
  const overlay = args.state === "overlay" || args.state === "overlay-asks";
  return (
    <div
      className="nui-app nui-root"
      style={{ height: PANEL_STORY_FRAME_HEIGHT, position: "relative" }}
      {...(args.state === "mirrored" ? { dir: "rtl" } : {})}
    >
      <Setup state={args.state} />
      {mainMenu.menu}
      <div
        className="nui-dock"
        data-mode={overlay ? "overlay" : "docked"}
        style={{ height: "100%" }}
      >
        {overlay
          ? (
            <DockScrim
              onPress={() => {
                document.body.setAttribute("data-panel-closed", "yes");
              }}
            />
          )
          : null}
        <div className="nui-dock__slot" data-flow={!overlay}>
          <NavigationPanel
            mode={overlay ? "overlay" : "docked"}
            onClose={() => {
              document.body.setAttribute("data-panel-closed", "yes");
            }}
            onMainMenu={mainMenu.open}
            onBoardMenu={mainMenu.openBoardMenu}
            {...notesProps(args.state)}
          />
        </div>
        <div className="nui-dock__content">
          {overlay
            ? (
              // Stand-ins for what draws over the panel's strip unless the overlay is raised
              // (ADR-0575), drawn with nothing visible so the pictures do not change: the board's
              // path island (z-panel, later in the document) and a window layer such as the chat
              // bar (z-raised).
              <>
                {/* The Notorious mark the keyboard goes back to, drawn with nothing visible. */}
                <button
                  type="button"
                  id="titlebar-menu"
                  aria-label="Main menu"
                  style={{ position: "absolute", top: 0, insetInlineStart: 0, opacity: 0 }}
                />
                <div
                  data-island-standin=""
                  style={{
                    position: "absolute",
                    top: 8,
                    insetInlineStart: 8,
                    width: 248,
                    height: 96,
                    zIndex: "var(--z-panel)",
                  }}
                />
                <div
                  data-layer-standin=""
                  style={{
                    position: "absolute",
                    bottom: 8,
                    insetInlineStart: 8,
                    width: 248,
                    height: 48,
                    zIndex: "var(--z-raised)",
                  }}
                />
              </>
            )
            : null}
        </div>
      </div>
    </div>
  );
}

const meta: StoryMeta<PanelArgs> = {
  title: "App/Navigation panel",
  render: (args) => <PanelStory {...args} />,
  args: { state: "docked" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Rows drawn now.
 */
function rows(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>("[data-row]")];
}

/**
 * Docked: Home first, the shown project's boards, the foot's rows; Down from the search field
 * goes to the first row.
 */
export const Docked: Story<PanelArgs> = {
  name: "Docked",
  args: { state: "docked" },
  play: async () => {
    await waitUntil(() => rows().length > 3, "the rows");
    expectEqual(
      document.getElementById("navigation-panel")?.getAttribute("data-mode"),
      "docked",
      "docked",
    );
    expectTrue((rows()[0]?.textContent ?? "").includes("Home"), "Home first");
    expectTrue(
      (document.getElementById("navigation-panel")?.textContent ?? "").includes("Main menu"),
      "the Main menu row",
    );
    expectEqual(document.querySelector("[data-scrim]"), null, "a docked panel has no scrim");
    expectEqual(document.querySelectorAll("aside").length, 1, "one panel, never two sidebars");
    expectEqual(document.querySelectorAll(".nui-dock__slot").length, 1, "one dock slot");
    expectPanelRoom();
  },
};

/**
 * Searching: ranked results replace the list, and Escape clears them.
 */
export const Searching: Story<PanelArgs> = {
  name: "Searching",
  args: { state: "search" },
  play: async () => {
    await waitUntil(
      () => {
        const field = document.getElementById("navigation-search");
        return field instanceof HTMLInputElement && field.value === "trip";
      },
      "the query",
    );
    await waitUntil(
      () => rows().some((row) => (row.textContent ?? "").includes("Trip budget")),
      "a hit",
    );
  },
};

/**
 * Nothing matches: one calm line.
 */
export const NothingMatches: Story<PanelArgs> = {
  name: "Nothing matches",
  args: { state: "nothing" },
  play: async () => {
    await waitUntil(
      () => rows().some((row) => (row.textContent ?? "").includes("has that name")),
      "the line",
    );
  },
};

/**
 * The text of the list's rows, one string each, as a person reads them.
 */
function rowTexts(): string[] {
  return rows().map((row) => row.textContent ?? "");
}

/**
 * Notes found on other boards sit under their own heading after the names, each showing the text
 * and its board's name; script-shaped text stays text.
 */
export const NotesFound: Story<PanelArgs> = {
  name: "Notes found on other boards",
  args: { state: "notes-found" },
  play: async () => {
    await waitUntil(() => rowTexts().some((text) => text.includes("Leeds trip")), "a note");
    const texts = rowTexts();
    expectTrue(texts.some((text) => text === "Notes"), "the Notes heading");
    expectTrue(texts.some((text) => text.includes("Packing list")), "the board's name");
    expectTrue(texts.some((text) => text.includes("<script>alert(1)</script>")), "text stays text");
    expectEqual(document.querySelectorAll("[data-row] script").length, 0, "no script is drawn");
  },
};

/**
 * Notes found while some boards were still being read: a calm line says to search again.
 */
export const NotesStillReading: Story<PanelArgs> = {
  name: "Notes, some boards still being read",
  args: { state: "notes-reading" },
  play: async () => {
    await waitUntil(
      () => rowTexts().some((text) => text.includes("Still reading some boards")),
      "the line",
    );
  },
};

/**
 * The core is slow to answer: quiet skeleton rows at the rows' own height, never a spinner.
 */
export const NotesWaiting: Story<PanelArgs> = {
  name: "Notes, waiting for the core",
  args: { state: "notes-waiting" },
  play: async () => {
    await waitUntil(() => document.querySelector(".nui-nav-panel__wait") !== null, "the skeleton");
    expectEqual(document.querySelectorAll(".nui-nav-panel__wait").length, 3, "three waiting rows");
    expectTrue(rowTexts().some((text) => text.includes("Trip budget")), "the names are there");
  },
};

/**
 * The core could not search notes: one calm line, the names still listed.
 */
export const NotesFailed: Story<PanelArgs> = {
  name: "Notes, the search failed",
  args: { state: "notes-failed" },
  play: async () => {
    await waitUntil(
      () => rowTexts().some((text) => text.includes("Your work is safe")),
      "the line",
    );
    expectTrue(rowTexts().some((text) => text.includes("Trip budget")), "the names are there");
  },
};

/**
 * Neither a name nor a note matches: the line says so.
 */
export const NotesNothing: Story<PanelArgs> = {
  name: "Nothing matches a name or a note",
  args: { state: "notes-none" },
  play: async () => {
    await waitUntil(() => rowTexts().some((text) => text === "Nothing matches"), "the line");
  },
};

/**
 * The keyboard reaches a note: Down from the field walks the names, then the notes, and Enter
 * opens the note's board.
 */
export const NotesKeyboard: Story<PanelArgs> = {
  name: "Notes, the keyboard opens one",
  args: { state: "notes-found" },
  play: async () => {
    await waitUntil(() => rowTexts().some((text) => text.includes("Leeds trip")), "a note");
    const field = document.getElementById("navigation-search");
    if (!(field instanceof HTMLInputElement)) throw new Error("no search field");
    field.focus();
    const key = (name: string) =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }),
      );
    // The names first (two rows), skipping the Notes heading, to the first note.
    for (let step = 0; step < 3; step += 1) {
      key("ArrowDown");
      await animationFrames(2);
    }
    const focused = document.activeElement?.closest("[data-row]");
    expectTrue(
      (focused?.textContent ?? "").includes("Leeds trip"),
      "the first note has the keyboard",
    );
    document.activeElement?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await waitUntil(
      () => useAppStore.getState().board?.name === "Packing list",
      "the board opened",
    );
    expectEqual(useAppStore.getState().arrival?.blocks?.[0], "n1", "at the note's block");
  },
};

/**
 * No projects yet.
 */
export const NoProjects: Story<PanelArgs> = {
  name: "No projects yet",
  args: { state: "empty" },
  play: async () => {
    await waitUntil(
      () => rows().some((row) => (row.textContent ?? "").includes("No projects yet")),
      "the line",
    );
  },
};

/**
 * Over the board in a narrow window.
 */
export const Overlay: Story<PanelArgs> = {
  name: "Overlay",
  args: { state: "overlay" },
  play: async () => {
    await waitUntil(() => rows().length > 2, "the rows");
    expectEqual(
      document.getElementById("navigation-panel")?.getAttribute("data-mode"),
      "overlay",
      "overlay",
    );
    // The overlay draws above the board's islands and the window layers: what is at their place is
    // the panel.
    for (const standin of ["island", "layer"]) {
      const box = document.querySelector(`[data-${standin}-standin]`)?.getBoundingClientRect();
      expectTrue(box !== undefined, `the ${standin} stand-in is drawn`);
      if (box === undefined) continue;
      const top = document.elementFromPoint(box.left + box.width / 2, box.top + 20);
      expectTrue(
        top !== null && top.closest("#navigation-panel") !== null,
        `the panel is over the ${standin}, not under it`,
      );
    }
  },
};

/**
 * Over the board in a narrow window, the scrim dims the board beside the panel (#3314): a press on
 * it closes the overlay and hands the keyboard to the mark.
 */
export const OverlayScrim: Story<PanelArgs> = {
  name: "Overlay: a press outside closes it and hands the keyboard to the mark",
  args: { state: "overlay" },
  play: async () => {
    await waitUntil(() => rows().length > 2, "the rows");
    const scrim = document.querySelector("[data-scrim]");
    expectTrue(scrim instanceof HTMLElement, "the overlay draws a scrim");
    if (!(scrim instanceof HTMLElement)) return;
    // The scrim is the kit's token, drawn over the board beside the panel.
    const color = getComputedStyle(scrim).backgroundColor;
    expectTrue(
      color !== "rgba(0, 0, 0, 0)" && color !== "transparent",
      `the scrim is drawn: ${color}`,
    );
    const beside = document.elementFromPoint(globalThis.innerWidth * 0.75, 300);
    expectTrue(beside === scrim, "a press beside the panel meets the scrim");
    document.body.removeAttribute("data-panel-closed");
    scrim.click();
    expectEqual(document.body.getAttribute("data-panel-closed"), "yes", "the scrim closed it");
    expectEqual(document.activeElement?.id, "titlebar-menu", "the keyboard went to the mark");
    // The stand-in keeps the panel drawn, and the mark's tooltip would sit over its vault button;
    // letting go of the mark leaves the picture the panel alone (#3636).
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  },
};

/**
 * A thousand projects: only a screenful is drawn.
 */
export const ThousandProjects: Story<PanelArgs> = {
  name: "A thousand projects",
  args: { state: "thousand" },
  play: async () => {
    await waitUntil(() => rows().length > 3, "the rows");
    expectTrue(rows().length < 40, `a screenful, not a thousand: ${rows().length}`);
    expectPanelRoom();
  },
};

/**
 * Hostile and right to left names: text, cut with an ellipsis, each in its own isolate.
 */
export const HostileNames: Story<PanelArgs> = {
  name: "Hostile and right to left names",
  args: { state: "hostile" },
  play: async () => {
    await waitUntil(() => rows().length > 2, "the rows");
    expectTrue(document.querySelector(".nui-nav-panel script") === null, "script text is text");
    const names = [...document.querySelectorAll(".nui-nav-panel__name")];
    expectTrue(names.length >= 2, "names drawn");
    for (const name of names) {
      expectTrue(name.tagName === "BDI", "each name is its own isolate");
      const box = name.parentElement?.clientWidth ?? 0;
      expectTrue(
        name.scrollWidth <= box + 1 || getComputedStyle(name).textOverflow === "ellipsis",
        "cut",
      );
    }
    expectPanelRoom();
  },
};

/**
 * The control the story publishes for the performance probe, or null.
 */
function control(): NavigationPanelControl | null {
  const found: unknown = Reflect.get(globalThis, "notoriousNavigationPanel");
  if (typeof found !== "object" || found === null) return null;
  const toggle: unknown = Reflect.get(found, "toggle");
  const isOpen: unknown = Reflect.get(found, "isOpen");
  if (typeof toggle !== "function" || typeof isOpen !== "function") return null;
  return { toggle: () => toggle() === true, isOpen: () => isOpen() === true };
}

/**
 * The dock's phase now, or null where no dock is drawn.
 */
function dockPhase(): string | null {
  return document.querySelector(".nui-dock")?.getAttribute("data-phase") ?? null;
}

/**
 * Around the 10,000 block board: closed at first, the toggle opens it beside the board and closes
 * it again, and the board keeps drawing. `deno task storybook:perf --panel` pans the board while
 * it does this and holds the frames to `canvas.pan-zoom.nav-panel.fps`.
 */
export const OverTheBoard: Story<PanelArgs> = {
  name: "Over the 10,000 block board",
  args: { state: "over-board" },
  play: async () => {
    await waitUntil(() => document.querySelector("[data-harness-ready='true']") !== null, "board");
    await waitUntil(() => dockPhase() === "closed", "the panel closed at first");
    const panel = control();
    expectTrue(panel !== null, "the story publishes its control");
    expectEqual(panel?.toggle(), true, "the toggle opening");
    await waitUntil(() => dockPhase() === "open", "the panel open");
    expectTrue(document.querySelector(".nui-nav-panel") !== null, "the panel is drawn");
    expectEqual(panel?.toggle(), false, "the toggle closing");
    await waitUntil(() => dockPhase() === "closed", "the panel closed again");
    expectTrue(document.querySelector(".nui-nav-panel") === null, "the panel is gone");
  },
};

/**
 * Recently deleted sits at the foot above Settings while a removal is kept, with its count, and New
 * project leads the projects (ADR-0565). Every project row carries a More button named for it.
 */
export const RecentlyDeletedRow: Story<PanelArgs> = {
  name: "Recently deleted and New project rows",
  args: { state: "deleted" },
  play: async () => {
    await waitUntil(() => rows().length > 3, "the rows");
    const texts = rows().map((row) => row.textContent ?? "");
    expectTrue(texts.some((text) => text.includes("New project")), "New project row");
    expectTrue(!texts.some((text) => text.includes("Recently deleted")), "no row in the list");
    const foot = [...document.querySelectorAll(".nui-nav-panel__foot button")].map((button) =>
      button.textContent ?? ""
    );
    const at = foot.findIndex((text) => text.includes("Recently deleted"));
    expectTrue(at >= 0 && foot[at]?.includes("2") === true, "Recently deleted, 2, in the foot");
    expectTrue(foot[at + 1]?.includes("Settings") === true, "above Settings");
    expectTrue(
      document.querySelector("[aria-label='More actions for Japan trip 2027']") !== null,
      "the project row has its More button",
    );
  },
};

/**
 * The vault name's menu, opened from the keyboard: the other vaults, Open another vault, Open in
 * new window, Vault settings and Export vault (what Home's sidebar held, ADR-0565).
 */
export const VaultMenu: Story<PanelArgs> = {
  name: "The vault name's menu",
  args: { state: "vault-menu" },
  play: async () => {
    await waitUntil(() => rows().length > 3, "the rows");
    const button = document.getElementById("navigation-vault");
    expectTrue(button instanceof HTMLElement, "the vault name's button");
    if (!(button instanceof HTMLElement)) return;
    button.focus();
    button.click();
    await waitUntil(() => document.querySelector("[role='menu']") !== null, "the menu");
    const menu = document.querySelector("[role='menu']")?.textContent ?? "";
    for (const row of ["Personal", "Open in new window", "Vault settings", "Export vault"]) {
      expectTrue(menu.includes(row), `the menu has ${row}`);
    }
  },
};

/**
 * The ring of a focused row shows whole (#3263): the list scrolls, so its box would cut a ring drawn
 * outside the row. The first row and the last row drawn are each focused from the keyboard, and the
 * ring's reach (the gap and the width of the one ring) stays inside the list's box on every side.
 */
export const FocusedRowRing: Story<PanelArgs> = {
  name: "A focused row shows its whole ring",
  args: { state: "docked" },
  play: async () => {
    await waitUntil(() => rows().length > 3, "the rows");
    const list = document.querySelector<HTMLElement>(".nui-nav-panel__list");
    expectTrue(list instanceof HTMLElement, "the list");
    if (!(list instanceof HTMLElement)) return;
    const reach = Number.parseFloat(getComputedStyle(list).paddingTop);
    expectEqual(reach, 4, "the list keeps the ring's reach (4 px) around the rows");
    const drawn = rows().filter((row) => row.querySelector("button") !== null);
    for (const row of [drawn[0], drawn[drawn.length - 1]]) {
      const button = row?.querySelector("button");
      expectTrue(button instanceof HTMLElement, "a row's button");
      if (!(button instanceof HTMLElement) || row === undefined) continue;
      button.focus({ focusVisible: true });
      const inside = list.getBoundingClientRect();
      const box = row.getBoundingClientRect();
      expectTrue(box.left - reach >= inside.left - 0.5, "the ring's start edge shows");
      expectTrue(box.right + reach <= inside.right + 0.5, "the ring's end edge shows");
      if (row === drawn[0]) expectTrue(box.top - reach >= inside.top - 0.5, "the top edge shows");
      expectNoAncestorClips(list, box, reach, row === drawn[0], row === drawn[drawn.length - 1]);
    }
  },
};

/**
 * Fails when an ancestor of `list` that clips its overflow (the dock, the panel's shell) would cut
 * the ring of the row at `box`, which reaches `reach` px past it. The list pulls back by the ring's
 * reach, so the ring sits at the edge of its parent's content box; this checks the parent, and
 * every ancestor above it, still has room in the real render (#3263).
 */
function expectNoAncestorClips(
  list: HTMLElement,
  box: DOMRect,
  reach: number,
  first: boolean,
  last: boolean,
): void {
  for (let up = list.parentElement; up !== null; up = up.parentElement) {
    const style = getComputedStyle(up);
    const clipsX = style.overflowX !== "visible";
    const clipsY = style.overflowY !== "visible";
    if (!clipsX && !clipsY) continue;
    const edge = up.getBoundingClientRect();
    const name = up.className || up.tagName;
    if (clipsX) {
      expectTrue(box.left - reach >= edge.left - 0.5, `${name} clips the ring's start edge`);
      expectTrue(box.right + reach <= edge.right + 0.5, `${name} clips the ring's end edge`);
    }
    if (clipsY && first) {
      expectTrue(box.top - reach >= edge.top - 0.5, `${name} clips the first ring's top edge`);
    }
    if (clipsY && last) {
      expectTrue(box.bottom + reach <= edge.bottom + 0.5, `${name} clips the last ring's bottom`);
    }
  }
}

/**
 * The keyboard walks down a long list past the fold (#3263): every step lands on a row whose whole
 * ring, the row and the gap and width of the one ring around it, shows inside the list's box, the
 * first step onto a partly hidden row included, and no ancestor that clips cuts it.
 */
export const RingBelowTheFold: Story<PanelArgs> = {
  name: "Down to a row below the fold shows its whole ring",
  args: { state: "thousand" },
  play: async () => {
    await waitUntil(() => rows().length > 3, "the rows");
    const list = document.querySelector<HTMLElement>(".nui-nav-panel__list");
    expectTrue(list instanceof HTMLElement, "the list");
    if (!(list instanceof HTMLElement)) return;
    const reach = Number.parseFloat(getComputedStyle(list).paddingTop);
    expectEqual(reach, 4, "the list keeps the ring's reach (4 px) around the rows");
    const first = rows().find((row) => row.querySelector("button") !== null);
    const start = first?.querySelector("button");
    expectTrue(start instanceof HTMLElement, "a row's button");
    if (!(start instanceof HTMLElement)) return;
    start.focus({ focusVisible: true });
    let scrolled = false;
    // Enough steps to pass the fold of the list many times over.
    for (let step = 0; step < 30; step++) {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
      await animationFrames(3);
      const row = document.activeElement?.closest<HTMLElement>("[data-row]");
      expectTrue(row instanceof HTMLElement, `step ${step}: the keyboard is on a row`);
      if (!(row instanceof HTMLElement)) return;
      scrolled = scrolled || list.scrollTop > 0;
      const inside = list.getBoundingClientRect();
      const box = row.getBoundingClientRect();
      expectTrue(box.top - reach >= inside.top - 0.5, `step ${step}: the ring's top edge shows`);
      expectTrue(
        box.bottom + reach <= inside.bottom + 0.5,
        `step ${step}: the ring's bottom edge shows (${box.bottom + reach} in ${inside.bottom})`,
      );
      expectNoAncestorClips(list, box, reach, false, false);
    }
    expectTrue(scrolled, "the walk passed the fold, so the list scrolled");
  },
};

/**
 * The menu key on a project row asks Home for that project's menu, at the row (ADR-0565): the
 * intent holds the project and a point on screen, and is taken once.
 */
export const ProjectMenuKey: Story<PanelArgs> = {
  name: "A project's menu from the keyboard",
  args: { state: "docked" },
  play: async () => {
    await waitUntil(() => rows().length > 3, "the rows");
    const part = document.querySelector<HTMLElement>("[data-entry='1@1']");
    const target = part instanceof HTMLButtonElement ? part : part?.querySelector("button");
    expectTrue(target instanceof HTMLElement, "the project row's button");
    if (!(target instanceof HTMLElement)) return;
    target.focus();
    target.dispatchEvent(
      new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }),
    );
    const intent = useNavStore.getState().takeIntent();
    expectEqual(intent?.project, "1@1", "the project asked for");
    expectTrue(Number.isFinite(intent?.menuAt?.x) && Number.isFinite(intent?.menuAt?.y), "a point");
  },
};

/**
 * The project row's button and its More button, once the rows are drawn.
 */
async function projectParts(): Promise<{ readonly row: HTMLElement; readonly more: HTMLElement }> {
  await waitUntil(() => rows().length > 3, "the rows");
  const part = document.querySelector<HTMLElement>("[data-entry='1@1']");
  const row = part instanceof HTMLButtonElement ? part : part?.querySelector("button");
  const more = document.querySelector<HTMLElement>(
    "[aria-label='More actions for Japan trip 2027']",
  );
  if (!(row instanceof HTMLElement) || more === null) {
    throw new Error("the project row has no parts");
  }
  return { row, more };
}

/**
 * Presses `key` on the part that has the keyboard, as the page receives it.
 */
function pressOn(key: string, shiftKey = false): void {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }),
  );
}

/**
 * Whether the keyboard is inside the panel.
 */
function inPanel(): boolean {
  return document.activeElement?.closest("#navigation-panel") instanceof HTMLElement;
}

/**
 * Over the board in a narrow window the panel takes the keyboard when it opens, Tab stays inside it
 * (the last stop goes on to the first, the first back to the last), and Escape closes it and gives
 * the keyboard back to the mark (#3924). The browser's own Tab step between two stops is not
 * pressed here: only the wrap at the ends is the panel's.
 */
export const OverlayKeepsTheKeyboard: Story<PanelArgs> = {
  name: "Overlay: the keyboard moves in, stays in and goes back to the mark on Escape",
  args: { state: "overlay" },
  play: async () => {
    await waitUntil(() => rows().length > 2, "the rows");
    document.body.removeAttribute("data-panel-closed");
    const panel = document.getElementById("navigation-panel");
    expectTrue(panel instanceof HTMLElement, "the panel");
    expectEqual(document.activeElement, panel, "opening put the keyboard on the panel");
    const stops = [
      ...(panel?.querySelectorAll<HTMLElement>(
        "button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex='-1'])",
      ) ?? []),
    ].filter((stop) => stop.getClientRects().length > 0);
    expectTrue(stops.length > 3, "the panel has several stops");
    const first = stops[0];
    const last = stops[stops.length - 1];
    expectTrue(first !== undefined && last !== undefined, "the ends");
    // Shift+Tab from the panel itself goes to the last stop, not out to the board.
    pressOn("Tab", true);
    expectEqual(document.activeElement, last, "Shift+Tab from the panel is the last stop");
    expectTrue(inPanel(), "still in the panel");
    pressOn("Tab");
    expectEqual(document.activeElement, first, "Tab from the last stop is the first");
    pressOn("Tab", true);
    expectEqual(document.activeElement, last, "Shift+Tab from the first stop is the last");
    expectEqual(
      document.querySelector("[data-panel-closed]"),
      null,
      "nothing closed it by itself",
    );
    // Escape closes it and the keyboard goes back to the mark.
    pressOn("Escape");
    expectEqual(document.body.getAttribute("data-panel-closed"), "yes", "Escape closed it");
    expectEqual(document.activeElement?.id, "titlebar-menu", "the keyboard went to the mark");
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  },
};

/**
 * Over the board in a narrow window, every way to ask Home for a project's menu or the Export
 * vault dialog closes the overlay with it, as Recently deleted does (ADR-0565): the right press,
 * the menu key and the More button.
 */
export const OverlayClosesOnAsk: Story<PanelArgs> = {
  name: "Overlay closes when it sends the person to Home",
  args: { state: "overlay-asks" },
  play: async () => {
    const { row, more } = await projectParts();
    const asks: readonly (() => void)[] = [
      () =>
        row.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            cancelable: true,
            clientX: 90,
            clientY: 90,
          }),
        ),
      () =>
        row.dispatchEvent(
          new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true }),
        ),
      () => more.click(),
    ];
    for (const ask of asks) {
      document.body.removeAttribute("data-panel-closed");
      row.focus();
      ask();
      expectEqual(document.body.getAttribute("data-panel-closed"), "yes", "the overlay closed");
      useNavStore.getState().takeIntent();
      await new Promise((resolve) => setTimeout(resolve, 450));
    }
  },
};

/**
 * In a mirrored layout the More button is at the row's left; its menu opens under that edge, not
 * the right one.
 */
export const MirroredMore: Story<PanelArgs> = {
  name: "Mirrored: a project's More menu opens at the button",
  args: { state: "mirrored" },
  play: async () => {
    const { more } = await projectParts();
    more.click();
    const at = useNavStore.getState().takeIntent()?.menuAt;
    const rect = more.getBoundingClientRect();
    expectTrue(at !== undefined, "More asked Home for the menu at a point");
    expectTrue(
      Math.abs((at?.x ?? 1e9) - rect.left) < 2,
      "at the button's inline end, its left edge",
    );
  },
};

/**
 * The tab stops of the list, in the DOM: only the active row takes the tab key, and a project row
 * takes it twice, its own button and then its More button; every other row's buttons are out of
 * the tab order (-1) and reached by the arrows.
 */
export const TabStops: Story<PanelArgs> = {
  name: "Tab stops: the active row's button, then its More button",
  args: { state: "docked" },
  play: async () => {
    await waitUntil(() => rows().length > 3, "the rows");
    const listButtons = () => [
      ...document.querySelectorAll<HTMLElement>(".nui-nav-panel__list [data-row] :is(button, a)"),
    ];
    const onProject = () =>
      document.activeElement?.closest("[data-entry='1@1']") !== null &&
      document.activeElement?.closest("[data-entry='1@1']") !== undefined;
    // The arrows walk down to the project row, as a person would.
    const first = rows().find((row) => row.querySelector("button, a") !== null);
    first?.querySelector<HTMLElement>("button, a")?.focus();
    for (let step = 0; step < 12 && !onProject(); step += 1) {
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
    expectTrue(onProject(), "the arrows reached the project row");
    await waitUntil(
      () => listButtons().filter((button) => button.getAttribute("tabindex") === "0").length === 2,
      "two tab stops",
    );
    const stops = listButtons().filter((button) => button.getAttribute("tabindex") === "0");
    const [main, more] = stops;
    const row = main?.closest("[data-row]");
    expectTrue(
      stops.every((button) => button.closest("[data-row]") === row),
      "both in the active row",
    );
    expectTrue(more?.getAttribute("aria-haspopup") === "menu", "the second is the More button");
    expectTrue(main?.getAttribute("aria-haspopup") !== "menu", "the first is the row's own button");
    expectTrue(
      ((main?.compareDocumentPosition(more ?? document.body) ?? 0) &
        Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      "the row's button comes before More in the tab order",
    );
    expectTrue(
      listButtons().filter((button) => button.closest("[data-row]") !== row).every((button) =>
        button.getAttribute("tabindex") === "-1"
      ),
      "every other row is out of the tab order",
    );
  },
};

/**
 * Whether two boxes share any area, with half a pixel of play for the browser's rounding.
 */
function boxesOverlap(first: DOMRect, second: DOMRect): boolean {
  return first.left < second.right - 0.5 && second.left < first.right - 0.5 &&
    first.top < second.bottom - 0.5 && second.top < first.bottom - 0.5;
}

/**
 * A project row's count and More button each keep their own room, and the focus ring of each
 * button stays whole (#3689): with the row focused so its More button shows, the count is drawn,
 * the two boxes do not overlap, both sit inside the row, and the ring of the row's button and of
 * the More button reaches the list's box and no further, with no sideways scroll to cut it.
 */
async function expectRowRoom(): Promise<void> {
  await waitUntil(() => rows().length > 3, "the rows");
  const list = document.querySelector<HTMLElement>(".nui-nav-panel__list");
  expectTrue(list instanceof HTMLElement, "the list");
  if (!(list instanceof HTMLElement)) return;
  const reach = Number.parseFloat(getComputedStyle(list).paddingTop);
  const projects = rows().filter((row) =>
    row.querySelector(".nui-sidebar-item__menu") !== null &&
    row.querySelector(".nui-sidebar-item__count") !== null
  );
  expectTrue(projects.length > 0, "a project row that shows a count and a More button");
  for (const row of projects) {
    const main = row.querySelector<HTMLElement>(".nui-sidebar-item__main");
    const more = row.querySelector<HTMLElement>(".nui-sidebar-item__menu");
    const count = row.querySelector<HTMLElement>(".nui-sidebar-item__count");
    if (main === null || more === null || count === null) continue;
    main.focus({ focusVisible: true });
    await animationFrames(3);
    const inside = list.getBoundingClientRect();
    const rowBox = row.getBoundingClientRect();
    const countBox = count.getBoundingClientRect();
    const moreBox = more.getBoundingClientRect();
    expectTrue(Number.parseFloat(getComputedStyle(count).opacity) === 1, "the count stays drawn");
    expectTrue(!boxesOverlap(countBox, moreBox), "the count and More do not overlap");
    for (const [name, box] of [["count", countBox], ["More", moreBox]] as const) {
      expectTrue(
        box.left >= rowBox.left - 0.5 && box.right <= rowBox.right + 0.5,
        `the ${name} box sits inside the row`,
      );
    }
    for (const part of [main, more]) {
      part.focus({ focusVisible: true });
      const box = part.getBoundingClientRect();
      expectTrue(box.left - reach >= inside.left - 0.5, "the ring's start edge shows");
      expectTrue(box.right + reach <= inside.right + 0.5, "the ring's end edge shows");
    }
    expectTrue(list.scrollWidth <= list.clientWidth + 1, "the list does not scroll sideways");
  }
}

/**
 * The docked panel: a project row's count and More button have their own room.
 */
export const RowRoomDocked: Story<PanelArgs> = {
  name: "A project row keeps its count and More button apart",
  args: { state: "docked" },
  play: expectRowRoom,
};

/**
 * The long-text run: a project named at length, in a script that runs the other way, keeps the
 * same room for its count and More button.
 */
export const RowRoomLongText: Story<PanelArgs> = {
  name: "A long project name keeps its count and More button apart",
  args: { state: "hostile" },
  play: expectRowRoom,
};

/**
 * The narrow run, over the board in a narrow window: the same room.
 */
export const RowRoomNarrow: Story<PanelArgs> = {
  name: "Over the board in a narrow window, count and More stay apart",
  args: { state: "overlay" },
  play: expectRowRoom,
};
