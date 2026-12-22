/**
 * @module
 * A board card on Home dragged onto a project row in the navigation panel (#3441, design
 * specification 4.22), in both themes: the row lights only while the board can go there, the drop
 * moves the board into that project (the call the Move to project menu entry makes), a drop on the
 * project it is already in does nothing and says nothing, and Escape sends the ghost back with
 * nothing moved. Hostile: a project deleted mid-drag, a board named with control characters.
 */
import { useLayoutEffect } from "react";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { useMainMenuStandIn } from "../../../storybook/harness/mainMenuStandIn.tsx";
import { PANEL_STORY_FRAME_HEIGHT } from "../../../storybook/harness/panelStoryFrame.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { NavigationPanel } from "../src/navigationPanel.tsx";
import { useNavStore } from "../src/navStore.ts";
import { useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";

const VAULT = { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\v" };

/**
 * The name of the second board: control characters the ghost must flatten.
 */
const ODD_NAME = "Trip\u0000\u0007\nbudget";

const TREE: readonly TreeEntry[] = [
  { id: "1@1", kind: "project", name: "Japan trip 2027", parent: null, index: 0, documentId: null },
  {
    id: "2@1",
    kind: "board",
    name: "Budget",
    parent: "1@1",
    index: 0,
    documentId: "01JB8Q0000000000000000BDG",
  },
  {
    id: "4@1",
    kind: "board",
    name: ODD_NAME,
    parent: "1@1",
    index: 1,
    documentId: "01JB8Q0000000000000000ODD",
  },
  { id: "3@1", kind: "project", name: "Alpha launch", parent: null, index: 1, documentId: null },
];

const SNAPSHOT: AppSnapshot = {
  vault: VAULT,
  entries: [...TREE],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
  preferences: { launch: "last", theme: "system", language: "auto" },
  agentEndpoint: null,
  version: "0.3.0",
};

/**
 * The moves Home was asked for, as `board>project`, newest last.
 */
const MOVES: string[] = [];

/**
 * Home and the panel on the one vault; a move changes the tree the way the core's answer does.
 */
function BoardDragStory() {
  const mainMenu = useMainMenuStandIn();
  const app = useAppStore((state) => state.app);
  useLayoutEffect(() => {
    useAppStore.getState().setApp({ ...SNAPSHOT, entries: [...TREE] });
    useNavStore.setState({ recent: [], intent: null, notice: null });
  }, []);
  return (
    <div
      className="nui-app nui-root"
      style={{ height: PANEL_STORY_FRAME_HEIGHT, position: "relative" }}
    >
      {mainMenu.menu}
      <div className="nui-dock" data-mode="docked" style={{ height: "100%" }}>
        <div className="nui-dock__slot" data-flow>
          <NavigationPanel
            mode="docked"
            onClose={() => {}}
            onMainMenu={mainMenu.open}
            onBoardMenu={() => {}}
          />
        </div>
        <div className="nui-dock__content">
          {app === null ? null : (
            <VaultHome
              app={app}
              actions={{
                createProject: () => Promise.resolve(null),
                createBoard: () => Promise.resolve(),
                rename: () => Promise.resolve(),
                remove: () => Promise.resolve(null),
                restore: () => Promise.resolve(),
                openBoard: () => {},
                closeVault: () => {},
                move: (entry, parent) => {
                  MOVES.push(`${entry}>${parent}`);
                  const now = useAppStore.getState().app;
                  if (now !== null) {
                    useAppStore.getState().setApp({
                      ...now,
                      entries: now.entries.map((each) =>
                        each.id === entry ? { ...each, parent } : each
                      ),
                    });
                  }
                  return Promise.resolve();
                },
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

const meta: StoryMeta<Record<string, never>> = {
  title: "App/Navigation panel/Board drag to a project",
  render: () => <BoardDragStory />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The card of board `id` on Home, once drawn.
 */
async function card(id: string): Promise<HTMLElement> {
  await waitUntil(() => document.querySelector(`[data-entry='${id}']`) !== null, `board ${id}`);
  const found = document.querySelector<HTMLElement>(`[data-entry='${id}']`);
  if (found === null) throw new Error(`board ${id} is not drawn`);
  return found;
}

/**
 * The panel's project row `id`, once drawn.
 */
async function projectRow(id: string): Promise<HTMLElement> {
  const selector = `.nui-nav-panel [data-drop-project='${id}']`;
  await waitUntil(() => document.querySelector(selector) !== null, `project row ${id}`);
  const found = document.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`project row ${id} is not drawn`);
  return found;
}

/**
 * The middle of an element.
 */
function middle(element: Element): { clientX: number; clientY: number } {
  const box = element.getBoundingClientRect();
  return { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
}

/**
 * A mouse pointer event of `type` at `at`, on `target`.
 */
function pointer(
  target: EventTarget,
  type: string,
  at: { clientX: number; clientY: number },
): void {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerType: "mouse",
      button: 0,
      isPrimary: true,
      ...at,
    }),
  );
}

/**
 * Presses `from` and drags to `to`, a step at a time, leaving the pointer down.
 */
async function dragTo(from: Element, to: Element): Promise<void> {
  const start = middle(from);
  const end = middle(to);
  pointer(from, "pointerdown", start);
  for (const share of [0.25, 0.5, 1]) {
    pointer(globalThis, "pointermove", {
      clientX: start.clientX + (end.clientX - start.clientX) * share,
      clientY: start.clientY + (end.clientY - start.clientY) * share,
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

/**
 * The ghost under the pointer, or null.
 */
function ghost(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-entry-ghost]");
}

/**
 * Lets the pointer go at the middle of `to`.
 */
function letGo(to: Element): void {
  pointer(globalThis, "pointerup", middle(to));
}

/**
 * The tree's entry `id` now.
 */
function entryNow(id: string): TreeEntry | undefined {
  return useAppStore.getState().app?.entries.find((each) => each.id === id);
}

/**
 * Dragging a board over a project it can go to lights the row with the ghost carrying its name; the
 * drop moves the board there by the one move call.
 */
export const DropOnProject: Story<Record<string, never>> = {
  name: "Dropping a card on a project row moves the board there",
  play: async () => {
    MOVES.length = 0;
    const budget = await card("2@1");
    const alpha = await projectRow("3@1");
    await dragTo(budget, alpha);
    expectEqual(ghost()?.textContent, "Budget", "the ghost carries the board's name");
    expectEqual(alpha.getAttribute("data-drop-over"), "true", "the row it can go to lights");
    const japan = await projectRow("1@1");
    expectEqual(japan.getAttribute("data-drop-over"), null, "the project it is in is not lit");
    letGo(alpha);
    await waitUntil(() => MOVES.length === 1, "the move");
    expectEqual(MOVES[0], "2@1>3@1", "the board is moved into the project row's project");
    expectEqual(entryNow("2@1")?.parent, "3@1", "the board is in that project");
    expectEqual(alpha.getAttribute("data-drop-over"), null, "the light is out");
    await waitUntil(() => ghost() === null, "the ghost is gone");
  },
};

/**
 * Dropping on the project the board is already in does nothing and says nothing.
 */
export const DropOnOwnProject: Story<Record<string, never>> = {
  name: "Dropping on the board's own project does nothing and says nothing",
  play: async () => {
    MOVES.length = 0;
    const budget = await card("2@1");
    const japan = await projectRow("1@1");
    await dragTo(budget, japan);
    expectEqual(japan.getAttribute("data-drop-over"), null, "its own project does not light");
    letGo(japan);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expectEqual(MOVES.length, 0, "no move ran");
    expectEqual(useNavStore.getState().notice, null, "no notice, no error");
    expectEqual(entryNow("2@1")?.parent, "1@1", "the board stayed");
    expectTrue(ghost() === null, "the ghost went");
  },
};

/**
 * Escape sends the ghost back to the card and moves nothing, with the light out.
 */
export const EscapeCancels: Story<Record<string, never>> = {
  name: "Escape cancels: the ghost flies back and nothing moves",
  play: async () => {
    MOVES.length = 0;
    const budget = await card("2@1");
    const alpha = await projectRow("3@1");
    await dragTo(budget, alpha);
    expectEqual(alpha.getAttribute("data-drop-over"), "true", "lit before Escape");
    const flying = ghost();
    const reduced = globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches;
    globalThis.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    expectEqual(alpha.getAttribute("data-drop-over"), null, "the light is out at once");
    if (!reduced) {
      // The ghost is still on the page, mid flight, rather than snapped away.
      expectTrue(flying?.isConnected === true, "the ghost is still flying right after Escape");
      expectTrue(
        (flying?.getAnimations().length ?? 0) > 0,
        "the ghost has a flight animation running",
      );
    }
    // The ghost flies back over duration-base, then goes.
    await waitUntil(() => ghost() === null, "the ghost flew back and went");
    // A later release is not a drop, and the click after it never reaches the card it left.
    let clicks = 0;
    budget.addEventListener("click", () => clicks++);
    letGo(alpha);
    budget.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expectEqual(clicks, 0, "the click after a canceled drag does not open the board");
    await new Promise((resolve) => setTimeout(resolve, 100));
    expectEqual(MOVES.length, 0, "nothing moved");
    expectEqual(entryNow("2@1")?.parent, "1@1", "the board stayed");
  },
};

/**
 * A project deleted mid-drag is no target: nothing lights where it was and the drop moves nothing.
 */
export const ProjectGoneMidDrag: Story<Record<string, never>> = {
  name: "A project deleted mid-drag takes the drop with it",
  play: async () => {
    MOVES.length = 0;
    const budget = await card("2@1");
    const alpha = await projectRow("3@1");
    await dragTo(budget, alpha);
    const now = useAppStore.getState().app;
    if (now !== null) {
      useAppStore.getState().setApp({
        ...now,
        entries: now.entries.filter((each) => each.id !== "3@1"),
      });
    }
    letGo(alpha);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expectEqual(MOVES.length, 0, "no move into a project that is gone");
    expectEqual(entryNow("2@1")?.parent, "1@1", "the board stayed");
    expectTrue(ghost() === null, "the ghost went");
  },
};

/**
 * A board named with control characters shows its name flattened on the ghost, as text.
 */
export const OddName: Story<Record<string, never>> = {
  name: "A name with control characters is flattened on the ghost",
  play: async () => {
    const odd = await card("4@1");
    const alpha = await projectRow("3@1");
    await dragTo(odd, alpha);
    expectEqual(ghost()?.textContent, "Trip budget", "control characters read as one space");
    expectEqual(ghost()?.children.length, 0, "the name is text, never markup");
    globalThis.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await waitUntil(() => ghost() === null, "the ghost went");
  },
};
