/**
 * @module
 * Home's boards (#1732, ADR-0446), run in both themes like every story: the start row, the
 * header with Sort, Starred only and the Grid and List toggle, then the boards; pressing List
 * draws the rows, Starred only keeps the starred board, and the choice is asked to be kept. Story
 * files import the harness and the part they show.
 */
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { drivesSelect } from "../../../storybook/harness/selectPlays.ts";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import { EXAMPLES_FEATURE, MIND_MAPS_FEATURE, PAGE_PLUGINS } from "../src/pagePlugins.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip 2027",
  parent: null,
  index: 0,
  documentId: null,
};

/**
 * A board in the project.
 */
function board(
  id: string,
  name: string,
  documentId: string,
  starred = false,
): TreeEntry {
  return {
    id,
    kind: "board",
    name,
    parent: PROJECT.id,
    index: 0,
    documentId,
    starred,
  };
}

const APP: AppSnapshot = {
  vault: {
    id: "01JB8Q00000000000000000VZT",
    name: "My vault",
    path: "C:\\Vaults\\My vault",
  },
  entries: [
    PROJECT,
    board("2@1", "Budget", "01JB8Q00000000000000000BDG"),
    board("3@1", "Packing list", "01JB8Q00000000000000000PCK", true),
  ],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
};

/**
 * The choices the story was asked to keep, newest last.
 */
const KEPT: string[] = [];

/**
 * What a story can vary: the features the core's snapshot holds back inside plugins that ship.
 */
interface HomeArgs {
  readonly heldFeatures?: readonly string[];
}

const meta: StoryMeta<HomeArgs> = {
  title: "App/HomeBoards",
  render: (args) => {
    // The page's host holds back what the snapshot names, before the start row first reads it.
    PAGE_PLUGINS.replaceHeldFeatures(args.heldFeatures ?? []);
    return (
      <div style={{ width: "100%", maxWidth: 1100, height: 720 }}>
        <VaultHome
          app={APP}
          actions={{
            createProject: () => Promise.resolve(null),
            createBoard: async () => {},
            rename: async () => {},
            remove: () => Promise.resolve(null),
            restore: async () => {},
            openBoard: () => {},
            closeVault: () => {},
            homeChoice: (command, input) => {
              KEPT.push(`${command} ${JSON.stringify(input)}`);
              return Promise.resolve({
                view: input["view"] === "list" ? "list" : "grid",
                sort: input["sort"] === "name" ? "name" : "opened",
                starredOnly: input["starredOnly"] === true,
              });
            },
          }}
        />
      </div>
    );
  },
  args: {},
};

export default meta;

/**
 * The start row, the header and the boards as cards.
 */
export const Grid: Story<HomeArgs> = {
  name: "Home's boards as cards under the start row",
  play: (context) => {
    const text = context.canvasElement.textContent ?? "";
    expectTrue(text.includes("Start something new"), "the start row");
    expectTrue(
      context.canvasElement.querySelector("[data-home-swap]") === null,
      "the first draw does not fade",
    );
    expectTrue(text.includes("Recent boards"), "the boards' heading");
    expectTrue(
      text.includes("Budget") && text.includes("Packing list"),
      "both boards",
    );
    return Promise.resolve();
  },
};

/**
 * Pressing List draws the rows and asks for the choice to be kept.
 */
export const List: Story<HomeArgs> = {
  name: "List draws the boards as rows and is kept",
  play: async (context) => {
    const list = [
      ...context.canvasElement.querySelectorAll("button, [role='radio']"),
    ]
      .find((element) =>
        element.textContent?.trim() === "List" ||
        element.getAttribute("aria-label") === "List"
      );
    expectTrue(list instanceof HTMLElement, "the List choice");
    if (list instanceof HTMLElement) list.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expectTrue(
      KEPT.some((kept) => kept.startsWith("app.home.view")),
      "the view is kept",
    );
    expectEqual(
      context.canvasElement.querySelectorAll("[role='listitem']").length >= 2,
      true,
    );
    // The list's header names Name, Project and Changed, and each sits over its column in the rows.
    const header = context.canvasElement.querySelector("[data-home-list-header]");
    expectTrue(header instanceof HTMLElement, "the list's header");
    const words = [...(header?.querySelectorAll("span") ?? [])].map((span) => span.textContent);
    expectEqual(words.join(","), "Name,Project,Changed", "the header's columns");
    const project = [...(header?.querySelectorAll("span") ?? [])].find((span) =>
      span.textContent === "Project"
    );
    const cell = context.canvasElement.querySelector(".nui-list-row__meta span.truncate");
    expectTrue(cell instanceof HTMLElement && project instanceof HTMLElement, "a Project cell");
    if (cell instanceof HTMLElement && project instanceof HTMLElement) {
      expectTrue(
        Math.abs(cell.getBoundingClientRect().left - project.getBoundingClientRect().left) <= 1,
        "the Project header sits over the Project cells",
      );
      expectTrue(cell.textContent?.includes("Japan trip 2027") === true, "the project's name");
    }
    // The change of view fades the new boards in (design 4.2.4; a true cross fade is open question 84), never on the first draw.
    expectTrue(
      context.canvasElement.querySelector("[data-home-swap]") !== null,
      "the boards fade in as the new view",
    );
  },
};

/**
 * The Sort list opens by a press and by the keyboard and chooses a sort, which is asked to be kept
 * (the kit's Select keeps no open state, so Home must wire it, #3005).
 */
export const SortOpens: Story<HomeArgs> = {
  name: "Sort opens by a press and by the keyboard, and the choice is kept",
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await drivesSelect(page, "Sort", "Name");
    expectTrue(
      KEPT.some((kept) => kept.startsWith("app.home.sort")),
      "the sort is kept",
    );
    // The trigger reads the words of the sort, never its id.
    const trigger = page.querySelector("[role='combobox'][aria-label='Sort']");
    expectEqual(
      trigger?.textContent?.trim(),
      "Name",
      "the Sort list shows the sort's words",
    );
  },
};

/**
 * The Sort list left open, so its picture shows the four sorts and the chosen one marked (the
 * picture of "Sort opens" is taken after its play closed the list).
 */
export const SortListShown: Story<HomeArgs> = {
  name: "The Sort list shows its four sorts while it is open",
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    const sort = page.querySelector<HTMLElement>("[role='combobox'][aria-label='Sort']");
    expectTrue(sort instanceof HTMLElement, "the Sort chip");
    sort?.focus();
    sort?.click();
    await waitUntil(() => page.querySelector("[role='listbox']") !== null, "the Sort list");
    const options = [...page.querySelectorAll("[role='listbox'] [role='option']")];
    expectEqual(
      options.map((option) => option.textContent?.trim()).join(","),
      "Last opened,Last changed,Name,Date made",
      "the four sorts, in the spec's order",
    );
    expectEqual(
      options.filter((option) => option.getAttribute("aria-selected") === "true").length,
      1,
      "one sort is marked chosen",
    );
    // No sort's words are cut to the chip's width.
    for (const option of options) {
      const words = option.querySelector("span:last-child") ?? option;
      expectTrue(words.scrollWidth <= words.clientWidth, `"${option.textContent}" is whole`);
    }
  },
};

/**
 * Starred only is a toggle chip beside the Sort chip: pressed it keeps the starred board, says it is
 * pressed, and is asked to be kept (design 4.2.4, #1732). Both chips are one height with a full radius.
 */
export const StarredOnlyToggles: Story<Record<string, never>> = {
  name: "Starred only is a pressed toggle chip beside the Sort chip",
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    const chip = [...page.querySelectorAll("button")].find((button) =>
      button.textContent?.trim() === "Starred only"
    );
    expectTrue(chip instanceof HTMLElement, "the Starred only chip");
    if (!(chip instanceof HTMLElement)) return;
    expectEqual(chip.getAttribute("aria-pressed"), "false", "not pressed at first");
    const sort = page.querySelector("[role='combobox'][aria-label='Sort']");
    expectTrue(sort instanceof HTMLElement, "the Sort chip");
    if (sort instanceof HTMLElement) {
      expectEqual(
        Math.round(sort.getBoundingClientRect().height),
        Math.round(chip.getBoundingClientRect().height),
        "the two chips are one height",
      );
      // The Grid and List toggle is the same height as the chips (control-md).
      const toggle = page.querySelector("[aria-label='Show boards as']");
      expectTrue(toggle instanceof HTMLElement, "the Grid and List toggle");
      if (toggle instanceof HTMLElement) {
        expectEqual(
          Math.round(toggle.getBoundingClientRect().height),
          Math.round(chip.getBoundingClientRect().height),
          "the Grid and List toggle is the chips' height",
        );
      }
    }
    chip.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expectEqual(chip.getAttribute("aria-pressed"), "true", "pressed after a press");
    expectTrue(
      KEPT.some((kept) => kept.startsWith("app.home.sort") && kept.includes("true")),
      "the filter is kept",
    );
    const text = context.canvasElement.textContent ?? "";
    expectTrue(text.includes("Packing list"), "the starred board stays");
  },
};

/**
 * Mind maps held back for quality (ADR-0549): the start row offers Blank, Budget, Plan and
 * Brainstorm and no Mind map card, and the other cards are drawn as before.
 */
export const MindMapsHeldBack: Story<HomeArgs> = {
  name: "Home's start row without the Mind map card while mind maps are held back",
  args: { heldFeatures: [MIND_MAPS_FEATURE] },
  play: (context) => {
    const text = context.canvasElement.textContent ?? "";
    expectTrue(text.includes("Start something new"), "the start row");
    expectTrue(text.includes("Budget") && text.includes("Brainstorm"), "the other cards stay");
    expectTrue(!text.includes("Mind map"), "no Mind map card");
    return Promise.resolve();
  },
};

/**
 * The start row fades at the end that has more cards and offers its arrows there: a row that fits
 * has neither; narrowed, it fades at the end and its Next arrow works; scrolled to the end, it
 * fades at the start instead (design 4.2.4, #1732).
 */
export const StartRowFades: Story<Record<string, never>> = {
  name: "The start row fades at the end that has more and its arrows go that way",
  play: async (context) => {
    const wait = () => new Promise((resolve) => setTimeout(resolve, 150));
    const row = context.canvasElement.querySelector("[data-start-row]");
    expectTrue(row instanceof HTMLElement, "the start row");
    if (!(row instanceof HTMLElement)) return;
    // Made wider than its cards, the row fits and has no fade; narrowed, it has more to the end.
    row.style.width = "2000px";
    await wait();
    expectEqual(row.hasAttribute("data-more-after"), false, "a row that fits has no fade");
    expectEqual(row.hasAttribute("data-more-before"), false, "a row that fits has no start fade");
    row.style.width = "";
    row.style.maxWidth = "420px";
    // The row measures itself when its size changes, which a loaded page can take longer than a
    // fixed beat to do, so the mark is waited for.
    for (let tries = 0; tries < 60 && !row.hasAttribute("data-more-after"); tries += 1) {
      await wait();
    }
    expectEqual(row.hasAttribute("data-more-after"), true, "the end has more");
    expectEqual(row.hasAttribute("data-more-before"), false, "the start has none");
    expectTrue(
      getComputedStyle(row).maskImage !== "none" && getComputedStyle(row).maskImage !== "",
      "the end fades",
    );
    const next = context.canvasElement.querySelector("[aria-label='More starting points']");
    expectTrue(next instanceof HTMLElement, "the Next arrow");
    // The arrows sit on the heading's line and cover no card.
    if (next instanceof HTMLElement) {
      const arrow = next.getBoundingClientRect();
      const title = context.canvasElement.querySelector("#home-start-title")
        ?.getBoundingClientRect();
      expectTrue(title !== undefined, "the start row's heading");
      if (title !== undefined) {
        expectTrue(
          arrow.top < title.bottom + 8 && arrow.bottom > title.top - 8,
          "the arrows are on the heading's line",
        );
      }
      for (const card of row.querySelectorAll("[role='listitem']")) {
        const box = card.getBoundingClientRect();
        const covers = arrow.left < box.right && arrow.right > box.left &&
          arrow.top < box.bottom && arrow.bottom > box.top;
        expectTrue(!covers, "an arrow covers no card");
      }
    }
    row.style.scrollBehavior = "auto";
    // The keyboard is on Next when the row reaches its end, so Next is unavailable under it: it
    // stays a target (aria-disabled, not disabled) and keeps the keyboard.
    if (next instanceof HTMLElement) next.focus();
    row.scrollLeft = row.scrollWidth;
    for (let tries = 0; tries < 60 && !row.hasAttribute("data-more-before"); tries += 1) {
      await wait();
    }
    expectEqual(row.hasAttribute("data-more-before"), true, "the start has more now");
    expectEqual(row.hasAttribute("data-more-after"), false, "the end has none now");
    expectEqual(
      context.canvasElement.querySelector("[aria-label='More starting points']")?.getAttribute(
        "aria-disabled",
      ),
      "true",
      "Next has nothing past the end",
    );
    expectEqual(
      context.canvasElement.querySelector("[aria-label='More starting points']")?.hasAttribute(
        "disabled",
      ),
      false,
      "Next is not natively disabled, so it stays in the keyboard order",
    );
    // The keyboard stays where it was: Next is still a target, so nothing drops it to the page.
    expectEqual(
      context.canvasElement.ownerDocument.activeElement?.getAttribute("aria-label"),
      "More starting points",
      "the keyboard stays on Next when it has no more to show",
    );
  },
};

/**
 * The examples held back (ADR-0564), as the app ships: the start row is Blank board alone, with
 * no paging buttons and no gap where the other cards were, and the boards follow as before.
 */
export const ExamplesHeldBack: Story<HomeArgs> = {
  name: "Home's start row is Blank board alone while the examples are held back",
  args: { heldFeatures: [EXAMPLES_FEATURE, MIND_MAPS_FEATURE] },
  play: (context) => {
    const text = context.canvasElement.textContent ?? "";
    expectTrue(text.includes("Start something new"), "the start row");
    expectTrue(text.includes("Blank board"), "Blank board stays");
    const start = context.canvasElement.querySelector("[aria-labelledby='home-start-title']");
    for (const word of ["Budget", "Plan", "Brainstorm", "Mind map"]) {
      expectTrue(!(start?.textContent ?? "").includes(word), `no ${word} card`);
    }
    expectEqual(start?.querySelectorAll("[role='listitem']").length, 1, "one card");
    expectEqual(start?.querySelectorAll("button[aria-label]").length, 0, "no paging buttons");
    expectTrue(text.includes("Recent boards"), "the boards follow");
    return Promise.resolve();
  },
};
