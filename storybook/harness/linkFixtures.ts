/**
 * @module
 * The boards the board link stories draw (ADR-0072, #417), made in memory: a vault around the
 * board shown ("Planning", in the project Trip) with a board beside it ("Budget"), one in another
 * project ("Flights", in Travel) and one in Recently deleted ("Old plan"), each with tiles for its
 * preview; a board holding one card in each state; cards linking to boards with hostile names;
 * and the performance board of 1,000 cards linking to 50 boards.
 */
import type { SceneBlock } from "@notorious/canvas";
import { LINK_CARD_PICTURE_HEIGHT, LINK_CARD_SIZE, NO_STYLE } from "@notorious/model/blocks";
import type { BoardSummary, TreeEntry } from "../../packages/app/src/types.ts";
import type { HarnessLinks } from "./fakeVault.ts";
import type { HarnessBoard } from "./fixtures/baseBoards.ts";

/**
 * The document ids of the stories' boards: 26 characters of the vault's alphabet.
 */
export const LINK_DOCUMENTS = Object.freeze({
  planning: "01JB8QPANN0000000000000001",
  budget: "01JB8QBDGT0000000000000002",
  flights: "01JB8QFTTS0000000000000003",
  old: "01JB8QDDDD0000000000000004",
  elsewhere: "01JB8QXYZ00000000000000005",
});

/**
 * The states a single card story shows.
 */
export const LINK_STORY_STATES = Object.freeze(
  ["ok", "deleted", "missing", "self", "hidden"] as const,
);

/**
 * A single card story's state.
 */
export type LinkStoryState = (typeof LINK_STORY_STATES)[number];

/**
 * The card the single card stories hold.
 */
export const LINK_CARD = "link-card";

/**
 * The web page link card the link card stories hold (`link` states `page`, `page-locked` and `page-titled`).
 */
export const LINK_PAGE_CARD = "link-page";

/**
 * A tree entry with its defaults.
 */
function entry(
  fields: Partial<TreeEntry> & Pick<TreeEntry, "id" | "name">,
): TreeEntry {
  return { kind: "board", parent: null, index: 0, documentId: null, ...fields };
}

/**
 * A summary of a board with tiles made from `seed`, so each board's preview differs.
 */
function summary(seed: number): BoardSummary {
  const tones = ["neutral", "amber", "blue"] as const;
  const tiles = Array.from({ length: 6 }, (_, index) => {
    const step = (seed * 7 + index * 13) % 17;
    return {
      x: (index % 3) * 34 + (step % 4),
      y: Math.floor(index / 3) * 52 + (step % 6),
      w: 26 + (step % 6),
      h: 36 + (step % 9),
      tone: tones[(seed + index) % tones.length] ?? "neutral",
    };
  });
  return { blocks: 6, notes: 3, editedAt: null, tiles };
}

/**
 * The vault around the board shown, its deleted board still in the tree (the fake vault moves it
 * to Recently deleted when the story starts).
 */
export function linkVault(extra: readonly TreeEntry[] = []): HarnessLinks {
  const { planning, budget, flights, old } = LINK_DOCUMENTS;
  // Two projects, holding the planning board, three more boards and the deleted one.
  return {
    board: planning,
    vault: {
      entries: [
        entry({ id: "p-trip", kind: "project", name: "Trip" }),
        entry({ id: "p-travel", kind: "project", name: "Travel" }),
        entry({
          id: "b-planning",
          name: "Planning",
          parent: "p-trip",
          documentId: planning,
        }),
        entry({
          id: "b-budget",
          name: "Budget",
          parent: "p-trip",
          documentId: budget,
        }),
        entry({
          id: "b-flights",
          name: "Flights",
          parent: "p-travel",
          documentId: flights,
        }),
        entry({
          id: "b-old",
          name: "Old plan",
          parent: "p-trip",
          documentId: old,
        }),
        ...extra,
      ],
      removed: [],
      summaries: {
        [budget]: summary(1),
        [flights]: summary(2),
        [old]: summary(3),
      },
    },
    deleted: [old],
  };
}

/**
 * A board link card with its defaults.
 */
export function linkCard(
  id: string,
  target: string,
  x: number,
  y = 0,
): SceneBlock {
  return {
    id,
    kind: "boardLink",
    x,
    y,
    w: 320,
    h: 220,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    target,
  };
}

/**
 * The board a state's card points at.
 */
const TARGETS: Readonly<Record<LinkStoryState, string>> = Object.freeze({
  ok: LINK_DOCUMENTS.budget,
  deleted: LINK_DOCUMENTS.old,
  missing: LINK_DOCUMENTS.elsewhere,
  self: LINK_DOCUMENTS.planning,
  hidden: LINK_DOCUMENTS.budget,
});

/**
 * The titles the web page card stories give the card, by story state: a plain one, a long one that
 * the close card wraps over two lines and the middle cuts to one, right to left words, an emoji and
 * a script-shaped one (#1838).
 */
const PAGE_TITLES: Readonly<Record<string, string>> = Object.freeze({
  "page-titled": "Ferry times",
  "page-long":
    "The quarterly ferry timetable for every island route, with all the seasonal changes",
  "page-rtl": "החודש שלנו בעולם",
  "page-emoji": "Launch day \u{1F680}\u{1F389} plans",
  "page-script": "<script>alert(1)</script>",
});

/**
 * A board holding one card, `link-card`, in `state`; `locked` is a card linking to Budget that
 * Ana locked in place (#136).
 */
export function singleLinkBoard(state: string): HarnessBoard {
  if (state.startsWith("page")) {
    return pageLinkBoard(
      state === "page-locked",
      Object.hasOwn(PAGE_TITLES, state) ? PAGE_TITLES[state] ?? "" : "",
    );
  }
  const known = LINK_STORY_STATES.find((each) => each === state) ?? "ok";
  const card = linkCard(LINK_CARD, TARGETS[known], 0);
  return {
    blocks: [
      state === "locked"
        ? { ...card, locked: true, lockedBy: { kind: "person", name: "Ana" } }
        : card,
    ],
    connectors: [],
    results: [],
    links: state === "hidden" ? onlyPlanningShown() : linkVault(),
  };
}

/**
 * A board holding one link card, `link-page`, for a web address, with `title` (none by default),
 * locked in place by Ana when `locked`: the plain card of link-card.md, with Link previews off as the harness starts.
 */
function pageLinkBoard(locked: boolean, title = ""): HarnessBoard {
  const card: SceneBlock = {
    id: LINK_PAGE_CARD,
    kind: "linkCard",
    x: 0,
    y: 0,
    ...LINK_CARD_SIZE,
    title,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked,
    lockedBy: locked ? { kind: "person", name: "Ana" } : null,
    href: "https://example.com/plan",
  };
  return { blocks: [card], connectors: [], results: [], links: linkVault() };
}

/**
 * `count` link cards for web pages in a square grid, each at the size of a card with room for its
 * picture (322 by 484), none of them overlapping; at most 10,000.
 */
export function linkPageCards(count: number): SceneBlock[] {
  const total = Number.isFinite(count) && count > 0 ? Math.min(10_000, Math.floor(count)) : 0;
  const columns = Math.max(1, Math.ceil(Math.sqrt(total)));
  return Array.from({ length: total }, (_, index) => ({
    id: `page-${String(index).padStart(5, "0")}`,
    kind: "linkCard",
    x: (index % columns) * (LINK_CARD_SIZE.w + 32),
    y: Math.floor(index / columns) * (LINK_CARD_PICTURE_HEIGHT + 32),
    w: LINK_CARD_SIZE.w,
    h: LINK_CARD_PICTURE_HEIGHT,
    title: `Page ${index}`,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    href: `https://example.com/page/${index}`,
  }));
}

/**
 * The performance board of `count` link cards for web pages, each with room for its picture.
 */
export function linkPageCardsBoard(count: number): HarnessBoard {
  return { blocks: linkPageCards(count), connectors: [], results: [], links: linkVault() };
}

/**
 * The vault for a reader who may see only the board shown, as an agent limited to one board
 * does: a card pointing at any other reads hidden (ADR-0072 addendum).
 */
function onlyPlanningShown(): HarnessLinks {
  const links = linkVault();
  return {
    ...links,
    vault: { ...links.vault, visible: new Set([LINK_DOCUMENTS.planning]) },
  };
}

/**
 * Names a vault may hold that must be drawn as text: zero-width characters only, a direction
 * override, and markup.
 */
export const HOSTILE_BOARD_NAMES = Object.freeze([
  "​‌‍",
  "‮exe.tegdub",
  "<img src=x onerror=alert(1)>",
]);

/**
 * A board with a card linking to a board named with each hostile name.
 */
export function hostileLinkBoard(): HarnessBoard {
  const documents = HOSTILE_BOARD_NAMES.map((_, index) => `01JB8QHSTE00000000000000${index}0`);
  const extra = HOSTILE_BOARD_NAMES.map((name, index) =>
    entry({
      id: `b-hostile-${index}`,
      name,
      parent: "p-trip",
      documentId: documents[index] ?? null,
    })
  );
  return {
    blocks: documents.map((document, index) => linkCard(`hostile-${index}`, document, index * 400)),
    connectors: [],
    results: [],
    links: linkVault(extra),
  };
}

/**
 * How many boards the performance board's cards link to.
 */
export const LINKED_BOARDS = 50;

/**
 * The performance board: `count` cards in a square grid, each linking to one of LINKED_BOARDS
 * boards with tiles, so the scene paints 50 previews for every card on screen.
 */
export function linkCardsBoard(count: number): HarnessBoard {
  const total = Number.isFinite(count) && count > 0 ? Math.min(10_000, Math.floor(count)) : 0;
  const columns = Math.max(1, Math.ceil(Math.sqrt(total)));
  // The boards the cards link to, each in the vault's tree with a summary for its preview.
  const documents = Array.from(
    { length: LINKED_BOARDS },
    (_, index) => `01JB8QPRF0${String(index).padStart(16, "0")}`,
  );
  const boards = documents.map((document, index) =>
    entry({
      id: `b-perf-${index}`,
      name: `Sub board ${index + 1}`,
      parent: "p-trip",
      documentId: document,
    })
  );
  const vault = linkVault(boards);
  const summaries = Object.fromEntries(
    documents.map((document, index) => [document, summary(index)]),
  );
  // The cards in a square grid, each linking to the next board in turn.
  const blocks = Array.from({ length: total }, (_, index) =>
    linkCard(
      `link-${String(index).padStart(5, "0")}`,
      documents[index % LINKED_BOARDS] ?? LINK_DOCUMENTS.budget,
      (index % columns) * 360,
      Math.floor(index / columns) * 260,
    ));
  return {
    blocks,
    connectors: [],
    results: [],
    links: {
      ...vault,
      vault: {
        ...vault.vault,
        summaries: { ...vault.vault.summaries, ...summaries },
      },
    },
  };
}
