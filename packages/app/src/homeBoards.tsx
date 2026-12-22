/**
 * @module
 * The boards of a project on Home (#1732, design specification §4.2.4, ADR-0446): a start row of
 * the starting points to begin from, then the boards as a grid of cards or a list of rows, sorted
 * by last opened, last changed, name or the date made, every board or the starred ones only. The
 * view, the sort and the filter are the person's own for the vault, kept on this device through
 * `app.home.view` and `app.home.sort`; each change shows at once and is kept behind it.
 *
 * ```mermaid
 * flowchart TD
 *   CHOICE["Home choice: view, sort, starred only"] --> ORDER["homeOrder"]
 *   BOARDS["the project's boards, summaries, recents"] --> ORDER
 *   ORDER -->|"grid"| CARDS["board cards"]
 *   ORDER -->|"list"| ROWS["list rows"]
 * ```
 */
import {
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { create } from "zustand";
import { Nui } from "@notorious/ui/kit";
import {
  HOME_CHOICES,
  HOME_DEFAULTS,
  type HomeChosen,
  type HomeSort,
  type HomeView,
} from "@notorious/protocol";
import { check } from "@notorious/validation";
import { useTranslate } from "./language.ts";
import { OpenSelect } from "./openSelect.tsx";
import { rowButtons } from "./buttonRow.tsx";
import { ENTRY_ATTRIBUTE } from "./entryContextMenu.ts";
import { sayRefusal } from "./navigation.ts";
import type { CardPreviews } from "./cardPreviews.ts";
import { PreviewedBoardCard } from "./homeCardPreview.tsx";
import { WindowedGrid } from "./homeWindow.tsx";
import { type ListSnapshot, sameBoards, wordsAfter } from "./homeAnnounce.ts";
import { VirtualRows } from "./virtualRows.tsx";
import {
  type HeldEntries,
  useCascadeSteps,
  useEmptyExit,
  useGlide,
  useHeldEntries,
  useOpeningCascade,
} from "./homeMotion.ts";
import { screenLook } from "./boardPreviewWiring.ts";
import { boardCardLook, editedAgo, toneOf } from "./vaultHome/homeHelpers.ts";
import { madeAt } from "./boardDetails.tsx";
import { deviceStorage } from "./deviceStorage.ts";
import { shownStartingPoints, type StartingPointId } from "./startingPoints.ts";
import { StartRow } from "./homeStartRow.tsx";
import type { BoardSummary, TreeEntry } from "./types.ts";

/**
 * The device state's name for every vault's Home choice.
 */
export const HOME_CHOICES_KEY = "home.choices";

/**
 * The open vault's Home choice as the page holds it: read from the device state, then each
 * command's answer.
 */
export const useHomeChoice = create<
  { readonly vault: string | null; readonly chosen: HomeChosen }
>()(
  () => ({ vault: null, chosen: HOME_DEFAULTS }),
);

/**
 * `vault`'s choice kept on this device, each part not kept its default.
 */
export function keptChoice(vault: string, kept: string | null): HomeChosen {
  if (kept === null) return HOME_DEFAULTS;
  let parsed: unknown;
  try {
    parsed = JSON.parse(kept);
  } catch (error) {
    // The core checked the text it kept; one that does not read is the defaults.
    if (!(error instanceof SyntaxError)) throw error;
    return HOME_DEFAULTS;
  }
  const read = check(HOME_CHOICES, parsed);
  const own = read.ok && Object.hasOwn(read.value, vault) ? read.value[vault] : undefined;
  return { ...HOME_DEFAULTS, ...own };
}

/**
 * The choice of `vault` as the page should draw it: the one held for it, else the one kept.
 */
export function homeChoiceFor(vault: string): HomeChosen {
  const held = useHomeChoice.getState();
  if (held.vault === vault) return held.chosen;
  const chosen = keptChoice(
    vault,
    deviceStorage()?.getItem(HOME_CHOICES_KEY) ?? null,
  );
  useHomeChoice.setState({ vault, chosen });
  return chosen;
}

/**
 * What a sort reads of a board: its summary and where it is among the boards opened lately.
 */
interface Ordering {
  readonly summaries: Readonly<Record<string, BoardSummary>>;
  readonly recent: readonly string[];
}

/**
 * The boards in `choice`'s order, the starred ones only when it says so. Opened sorts by the
 * boards opened lately, newest first, then the rest by name; changed by the last change, newest
 * first; made by the date made, newest first; name by name. Ties keep the tree's order.
 */
export function homeOrder(
  boards: readonly TreeEntry[],
  choice: Pick<HomeChosen, "sort" | "starredOnly">,
  ordering: Ordering,
): TreeEntry[] {
  const shown = choice.starredOnly ? boards.filter((entry) => entry.starred === true) : [...boards];
  const name = (one: TreeEntry, other: TreeEntry) => one.name.localeCompare(other.name);
  const document = (entry: TreeEntry) => entry.documentId ?? "";
  const keyOf: Readonly<Record<HomeSort, (entry: TreeEntry) => number>> = {
    opened: (entry) => {
      const at = ordering.recent.indexOf(document(entry));
      return at < 0 ? Number.NEGATIVE_INFINITY : -at;
    },
    changed: (entry) => {
      const summary = Object.hasOwn(ordering.summaries, document(entry))
        ? ordering.summaries[document(entry)]
        : undefined;
      const time = Date.parse(summary?.editedAt ?? "");
      return Number.isFinite(time) ? time : Number.NEGATIVE_INFINITY;
    },
    made: (entry) => madeAt(entry.documentId) ?? Number.NEGATIVE_INFINITY,
    name: () => 0,
  };
  const key = keyOf[choice.sort];
  return shown
    .map((entry, index) => ({ entry, index, key: key(entry) }))
    .sort((one, other) =>
      choice.sort === "name"
        ? name(one.entry, other.entry) || one.index - other.index
        : other.key - one.key ||
          (choice.sort === "opened" ? name(one.entry, other.entry) : 0) ||
          one.index - other.index
    )
    .map((each) => each.entry);
}

/**
 * The header of the boards: their heading, the Sort chip, Starred only and the Grid and List
 * toggle.
 */
export function BoardsHeader(props: {
  readonly chosen: HomeChosen;
  readonly view: (view: HomeView) => void;
  readonly sort: (sort: HomeSort, starredOnly: boolean) => void;
}): ReactNode {
  const translate = useTranslate();
  const { chosen } = props;
  const sorts: readonly HomeSort[] = ["opened", "changed", "name", "made"];
  return (
    <div className="mt-[var(--space-8)] flex flex-wrap items-center gap-[var(--space-2)]">
      <h2 className="me-auto text-heading">{translate("home.recent.title")}</h2>
      <OpenSelect
        className="nui-home-chip"
        label={translate("home.sort.label")}
        // The Select shows what it is given, so the chosen sort is given by its words.
        value={translate(`home.sort.${chosen.sort}`)}
        options={sorts.map((sort) => ({
          value: sort,
          label: translate(`home.sort.${sort}`),
        }))}
        onValueChange={(value) => {
          const sort = sorts.find((one) => one === value);
          if (sort !== undefined) props.sort(sort, chosen.starredOnly);
        }}
      />
      <Nui.Button
        className="nui-home-chip"
        variant={chosen.starredOnly ? "secondary" : "outline"}
        icon="star"
        aria-pressed={chosen.starredOnly}
        onClick={() => props.sort(chosen.sort, !chosen.starredOnly)}
      >
        {translate("home.filter.starred")}
      </Nui.Button>
      <Nui.SegmentedControl
        label={translate("home.view.label")}
        value={chosen.view}
        items={[
          {
            value: "grid",
            icon: "layout-grid",
            label: translate("home.view.grid"),
          },
          {
            value: "list",
            icon: "layout-list",
            label: translate("home.view.list"),
          },
        ]}
        onValueChange={(value) => props.view(value === "list" ? "list" : "grid")}
      />
    </div>
  );
}

/**
 * Which of Home's commands keeps a choice.
 */
export type HomeChoiceCommand = "app.home.view" | "app.home.sort";

/**
 * What the boards of a project are drawn from.
 */
export interface BoardsProps {
  readonly boards: readonly TreeEntry[];
  readonly summaries: Readonly<Record<string, BoardSummary>>;
  /**
   * The boards an agent is working on now, by document id.
   */
  readonly working?: readonly string[];
  /**
   * The boards' cached preview pictures (#160), or null where the app offers none.
   */
  readonly previews?: CardPreviews | null;
  readonly open: (entry: TreeEntry) => void;
  readonly menu: (entry: TreeEntry) => void;
  readonly start: (start: StartingPointId) => void;
  /**
   * The open vault, whose Home choice is drawn, and the boards opened lately in it, newest first.
   */
  readonly vault?: string | null;
  readonly recent?: readonly string[];
  /**
   * The project whose boards these are ("" for the boards in none), which names the list for its
   * motion: another project is another list, so its boards are not held or marked as changes of
   * the one before. Absent, the first board's parent.
   */
  readonly project?: string;
  /**
   * The name of that project, which the list's Project column shows ("" for the boards in none).
   */
  readonly projectName?: string;
  /**
   * Keeps a Home choice and answers the vault's choice whole; absent, a choice shows and is not
   * kept.
   */
  readonly choose?: (
    command: HomeChoiceCommand,
    input: Record<string, unknown>,
  ) => Promise<HomeChosen>;
}

/**
 * The open vault's Home choice, kept current, and how to change it: shown at once, then kept,
 * the kept answer replacing it; a choice the core refuses is said and the one before comes back.
 */
function useChoice(props: BoardsProps): {
  readonly chosen: HomeChosen;
  readonly view: (view: HomeView) => void;
  readonly sort: (sort: HomeSort, starredOnly: boolean) => void;
} {
  const vault = props.vault ?? null;
  const held = useHomeChoice();
  const chosen = vault === null
    ? HOME_DEFAULTS
    : held.vault === vault
    ? held.chosen
    : homeChoiceFor(vault);
  const change = (
    next: HomeChosen,
    command: HomeChoiceCommand,
    input: Record<string, unknown>,
  ) => {
    if (vault === null) return;
    const before = chosen;
    useHomeChoice.setState({ vault, chosen: next });
    void props.choose?.(command, input).then(
      (kept) => useHomeChoice.setState({ vault, chosen: kept }),
      (error: unknown) => {
        useHomeChoice.setState({ vault, chosen: before });
        sayRefusal(error);
      },
    );
  };
  return {
    chosen,
    view: (view) => change({ ...chosen, view }, "app.home.view", { view }),
    sort: (sort, starredOnly) =>
      change({ ...chosen, sort, starredOnly }, "app.home.sort", {
        sort,
        starredOnly,
      }),
  };
}

/**
 * What a screen reader hears when the list changes: the words for the last change of the sort,
 * the filter or the boards, kept in the page's status region. Nothing is said for a draw that
 * changed nothing, and the list is compared in one pass that builds nothing.
 */
function useListAnnouncement(
  sort: HomeSort,
  starredOnly: boolean,
  boards: readonly TreeEntry[],
  project: string,
  every: readonly TreeEntry[],
): string {
  const translate = useTranslate();
  const [seen, setSeen] = useState<{ list: ListSnapshot; said: string }>({
    list: { sort, starredOnly, boards, project },
    said: "",
  });
  const changed = seen.list.sort !== sort || seen.list.starredOnly !== starredOnly ||
    seen.list.project !== project || !sameBoards(seen.list.boards, boards);
  if (changed) {
    const list = { sort, starredOnly, boards, project, everyId: new Set(every.map(entryKey)) };
    setSeen({ list, said: wordsAfter(seen.list, list, translate, seen.said) });
  }
  return seen.said;
}

/**
 * Gives the keyboard to `target` once, when it appears after a list the person was working in went
 * away under them (its last board removed): the focused board is gone, so the keyboard would fall
 * to the page, and it goes to the one way forward instead.
 */
function useKeyboardRescue(target: RefObject<HTMLElement | null>, wanted: boolean): void {
  useEffect(() => {
    const active = document.activeElement;
    if (wanted && (active === null || active === document.body)) target.current?.focus();
  }, [target, wanted]);
}

/**
 * The boards of the chosen project: the start row, then the boards in the person's view and
 * order; with none yet, the way to make the first (S-PROJECT-EMPTY). A status line, read aloud
 * and never seen, says each change of the list.
 */
export function Boards(props: BoardsProps): ReactNode {
  const choice = useChoice(props);
  const { sort, starredOnly, view } = choice.chosen;
  const shown = useMemo(
    () =>
      homeOrder(props.boards, { sort, starredOnly }, {
        summaries: props.summaries,
        recent: props.recent ?? [],
      }),
    [props.boards, sort, starredOnly, props.summaries, props.recent],
  );
  // A project's cards cascade in once, when it opens; a change of view ends it at once.
  const project = props.project ?? props.boards[0]?.parent ?? "";
  const cascade = useOpeningCascade(project);
  // The boards fade in when the person changes the view, never on the first draw (the cascade is
  // that): they sit in a wrapper drawn anew with each view and marked until its fade has ended.
  const [seen, setSeen] = useState({ view, swapping: false });
  if (seen.view !== view) {
    setSeen({ view, swapping: true });
    cascade.stop();
  }
  // The last board leaving (removed, or un-starred under Starred only) keeps the list drawn for
  // the beat it takes to fade, then the empty state takes its place.
  const lingering = useEmptyExit(`${project}:${view}`, shown.length);
  const [emptied, setEmptied] = useState(false);
  if (lingering && !emptied) setEmptied(true);
  if (!lingering && shown.length > 0 && emptied) setEmptied(false);
  const said = useListAnnouncement(sort, starredOnly, shown, project, props.boards);
  const announcer = (
    <div role="status" aria-live="polite" className="sr-only">
      {said}
    </div>
  );
  if (props.boards.length === 0 && !lingering) {
    return (
      <>
        {announcer}
        <NoBoards start={props.start} rescue={emptied} />
      </>
    );
  }
  return (
    <>
      {announcer}
      <StartRow start={props.start} />
      <BoardsHeader
        chosen={choice.chosen}
        view={choice.view}
        sort={choice.sort}
      />
      {shown.length === 0 && !lingering ? <NoStarred rescue={emptied} /> : (
        <div
          // Another project is drawn anew, so its boards are not held, marked or glided as the
          // changes of the one before; so is another view.
          key={`${project}:${view}`}
          {...(seen.swapping ? { "data-home-swap": "" } : {})}
          onAnimationEnd={(event) => {
            if (event.target === event.currentTarget) setSeen({ view, swapping: false });
          }}
        >
          {view === "list" ? <BoardRowsHeader /> : null}
          {view === "list"
            ? <BoardRows {...props} boards={shown} />
            : <BoardGrid {...props} boards={shown} opening={cascade.opening} />}
        </div>
      )}
    </>
  );
}

/**
 * The line under the header when Starred only shows no board.
 */
function NoStarred(props: { readonly rescue: boolean }): ReactNode {
  const translate = useTranslate();
  const line = useRef<HTMLParagraphElement>(null);
  useKeyboardRescue(line, props.rescue);
  return (
    <p
      ref={line}
      tabIndex={-1}
      className="py-[var(--space-6)] text-small text-muted-foreground outline-none"
    >
      {translate("home.none.starred")}
    </p>
  );
}

/**
 * A project with no boards yet: the empty state, and the starting points as cards.
 */
function NoBoards(
  props: { readonly start: (start: StartingPointId) => void; readonly rescue: boolean },
): ReactNode {
  const translate = useTranslate();
  // After the last board was removed the keyboard goes to New board, the one way forward.
  const place = useRef<HTMLDivElement>(null);
  const newBoard = useRef<HTMLElement | null>(null);
  useEffect(() => {
    newBoard.current = place.current?.querySelector<HTMLElement>("button") ?? null;
  });
  useKeyboardRescue(newBoard, props.rescue);
  // The examples are held back (ADR-0564): with Blank alone, New board above is the same action,
  // so the "Or start from" section and its heading are left out.
  const examples = shownStartingPoints().filter((point) => point.id !== "blank");
  return (
    <>
      <h2 className="sr-only">{translate("vaultHome.boards")}</h2>
      <div ref={place} className="contents">
        <Nui.EmptyState
          size="lg"
          icon="board"
          title={translate("vaultHome.noBoards")}
          description={translate("vaultHome.noBoardsDescription")}
          actions={rowButtons([{
            label: translate("mainMenu.newBoard"),
            icon: "plus",
          }], {
            onAction: () => props.start("blank"),
          })}
        />
      </div>
      {examples.length === 0 ? null : (
        <Nui.Section
          title={translate("vaultHome.orStartFrom")}
          collapsible={false}
          divider={false}
        >
          <Nui.CardGrid label={translate("vaultHome.startingPoints")} columns={5}>
            {shownStartingPoints().map((point) => (
              <Nui.BoardCard
                key={point.id}
                className="w-full"
                variant="starter"
                starter={point.id}
                title={point.label}
                onClick={() => props.start(point.id)}
              />
            ))}
          </Nui.CardGrid>
        </Nui.Section>
      )}
    </>
  );
}

/**
 * The address a board's card carries so that its name is a link, and so a Tab stop of its own
 * (#3923): the kit draws a link over the whole card only when the card has an address, since a
 * card with a More button cannot be a link itself. The address is never followed, since the
 * card's click opens the board in the app and stops the browser's own step; it is the entry's id
 * in a fragment, encoded so no id can break out of it.
 */
export function boardCardAddress(entry: Pick<TreeEntry, "id">): string {
  return `#board-${encodeURIComponent(entry.id)}`;
}

/**
 * One board's card as the grid draws it.
 */
function cardOf(entry: TreeEntry, props: BoardsProps, label: string) {
  return {
    href: boardCardAddress(entry),
    [ENTRY_ATTRIBUTE]: entry.id,
    title: entry.name,
    tone: toneOf(entry.documentId ?? entry.id),
    icon: "board",
    ...boardCardLook(props.summaries[entry.documentId ?? ""]),
    starred: entry.starred === true,
    working: props.working?.includes(entry.documentId ?? "") === true
      ? "agent" as const
      : "none" as const,
    menu: () => props.menu(entry),
    menuLabel: label,
    onClick: (event: MouseEvent<HTMLElement>) => {
      // The name is a link, so the browser would step to its address; the board opens in the app.
      event.preventDefault();
      props.open(entry);
    },
  };
}

/**
 * The boards as cards, each with its preview picture where one is kept, drawn only where they are
 * on screen (#2826): a thousand boards are a few rows of cards and the space of the rest.
 */
function BoardGrid(props: BoardsProps & { readonly opening: boolean }): ReactNode {
  const translate = useTranslate();
  const previews = props.previews ?? null;
  // A picture is read in the look of the theme on screen, as the board paints and opens it.
  const look = screenLook();
  // A board added fades in, one removed leaves before its place closes, and the rest glide.
  const held = useHeldEntries(props.boards, entryKey);
  const frame = useRef<HTMLDivElement>(null);
  const order = useMemo(() => held.shown.map(entryKey).join(","), [held.shown]);
  useGlide(frame, order);
  // The cascade's steps are fixed at the first draw, so a sort or a filter moves no delay.
  const stepOf = useCascadeSteps(props.opening, held.shown, entryKey, held.added);
  return (
    // The columns follow the grid's own width, not the window's, so a name of about 16 letters
    // reads whole on a starred card beside the star and the More button (#1190). The wrapper that
    // takes the glide's measures has no box of its own.
    <div ref={frame} className="contents">
      <WindowedGrid
        entries={held.shown}
        keyOf={entryKey}
        label={translate("vaultHome.boards")}
        card={(entry) => {
          const card = cardOf(entry, props, translate("welcome.moreActions", { name: entry.name }));
          // The step in the cascade a project's opening draws is the board's place in the list; a
          // card past the cascade, such as one a scroll brings in, has none and does not animate
          // (`HOME_CASCADE_CSS`). The wrapper takes it, since the kit's own parts do not animate
          // under reduced motion.
          const marks = motionMarks(held, entry.id, stepOf(entry.id));
          // A board with a cached picture shows it over the miniature; the others keep theirs.
          return previews === null
            ? (
              <div key={entry.id} className="flex min-w-0" {...marks}>
                <Nui.BoardCard {...card} className="min-w-0 flex-1" />
              </div>
            )
            : (
              <PreviewedBoardCard
                key={entry.id}
                {...card}
                previews={previews}
                board={entry.documentId}
                look={look}
                marks={marks}
              />
            );
        }}
      />
    </div>
  );
}

/**
 * The marks a board's wrapper takes for its motion (`HOME_MOTION_CSS`, `HOME_CASCADE_CSS`): leaving
 * or just added, else its step in the cascade of a project's opening (`place`, or -1 once the
 * opening is over) when it is among the first.
 */
function motionMarks(
  held: HeldEntries<TreeEntry>,
  id: string,
  place: number | undefined,
): { "data-cascade"?: number; "data-added"?: ""; "data-leaving"?: ""; inert?: boolean } {
  if (held.leaving.has(id)) return { "data-leaving": "", inert: true };
  if (held.added.has(id)) return { "data-added": "" };
  return place !== undefined ? { "data-cascade": place } : {};
}

/**
 * A board's key in the list: its id.
 */
function entryKey(entry: TreeEntry): string {
  return entry.id;
}

/**
 * A row's height before it is drawn and measured, in pixels: the kit's list row and the space
 * under it.
 */
function rowEstimate(): number {
  return 56;
}

/**
 * The columns of the list, as the kit's `columns` row lays them out (2 : 1 : 1, `space-4` apart):
 * Name, then Project and Changed sharing the middle column, then the end that holds the row's More.
 */
const LIST_COLUMNS =
  "grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] gap-x-[var(--space-4)]";

/**
 * The list's header: Name, Project and Changed in `text-caption` at weight 500 in `muted-foreground`,
 * lined up over the rows' columns. Each cell of a row says its own column for a reader, so the
 * header is hidden from them rather than read twice.
 */
function BoardRowsHeader(): ReactNode {
  const translate = useTranslate();
  return (
    <div
      aria-hidden="true"
      data-home-list-header=""
      className={`${LIST_COLUMNS} px-[var(--row-padding-x)] pb-[var(--space-2)] text-caption font-medium text-muted-foreground`}
    >
      <span className="truncate">{translate("home.list.name")}</span>
      <div className="grid grid-cols-2 gap-x-[var(--space-4)]">
        <span className="truncate">{translate("home.list.project")}</span>
        <span className="truncate">{translate("home.list.changed")}</span>
      </div>
    </div>
  );
}

/**
 * One cell of a row under the list's header: its column's words for a reader, then its text. A
 * cell with no text (a board in no project, one never edited) draws nothing and says nothing.
 */
function ListCell(props: { readonly label: string; readonly text: string | undefined }): ReactNode {
  if (props.text === undefined || props.text === "") return <span aria-hidden="true" />;
  return (
    <span className="truncate">
      <span className="sr-only">{props.label}</span>
      {props.text}
    </span>
  );
}

/**
 * A board's name in the list, with the star a starred board shows at rest: filled, in amber, with
 * its words for a reader, as the grid's card draws it.
 */
function RowName(props: { readonly entry: TreeEntry }): ReactNode {
  const translate = useTranslate();
  if (props.entry.starred !== true || props.entry.name === "") return props.entry.name;
  return (
    <span className="inline-flex max-w-full items-center gap-[var(--space-2)]">
      <span className="truncate">{props.entry.name}</span>
      <span className="inline-flex shrink-0 text-[var(--tone-amber-fg)]">
        <Nui.Icon name="star" size="sm" filled />
        <span className="sr-only">{translate("home.row.starred")}</span>
      </span>
    </span>
  );
}

/**
 * The boards as rows under their header: the board's icon in its tone, its name and the star of a
 * starred one, its project and when it last changed, and More on hover.
 */
function BoardRows(props: BoardsProps): ReactNode {
  const translate = useTranslate();
  const now = new Date();
  // A board added fades in, one removed leaves before its place closes, and the rest glide.
  const held = useHeldEntries(props.boards, entryKey);
  const frame = useRef<HTMLDivElement>(null);
  const order = useMemo(() => held.shown.map(entryKey).join(","), [held.shown]);
  useGlide(frame, order);
  return (
    <div ref={frame} className="contents">
      <VirtualRows
        name="home-rows"
        rows={held.shown}
        keyOf={entryKey}
        estimate={rowEstimate}
        label={translate("vaultHome.boards")}
        keepPlace
        render={(entry) => {
          const edited = props.summaries[entry.documentId ?? ""]?.editedAt ?? null;
          const when = edited === null ? undefined : editedAgo(edited, now);
          return (
            <div
              className="pb-[var(--space-1)]"
              {...{ [ENTRY_ATTRIBUTE]: entry.id }}
              {...rowMarks(held, entry.id)}
            >
              <Nui.ListRow
                layout="columns"
                title={<RowName entry={entry} />}
                icon="board"
                tone={toneOf(entry.documentId ?? entry.id)}
                meta={
                  <span className="grid w-full grid-cols-2 gap-x-[var(--space-4)]">
                    <ListCell label={translate("home.list.project")} text={props.projectName} />
                    <ListCell label={translate("home.list.changed")} text={when} />
                  </span>
                }
                menu={() => props.menu(entry)}
                menuLabel={translate("welcome.moreActions", { name: entry.name })}
                onClick={() => props.open(entry)}
              />
            </div>
          );
        }}
      />
    </div>
  );
}

/**
 * The marks a row's wrapper takes for its motion: leaving or just added.
 */
function rowMarks(
  held: HeldEntries<TreeEntry>,
  id: string,
): { "data-added"?: ""; "data-leaving"?: ""; inert?: boolean } {
  if (held.leaving.has(id)) return { "data-leaving": "", inert: true };
  return held.added.has(id) ? { "data-added": "" } : {};
}
