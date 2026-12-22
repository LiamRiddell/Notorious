/// <reference lib="dom" />
/**
 * @module
 * The live region check (#3139, pitfall P14): a screen reader announces the change of a live
 * region that was already on the page, and says nothing of one that arrives with its text (#3122).
 * A MutationObserver started before the story draws records every element with `aria-live` (other
 * than `off`), `role="status"` or `role="alert"` that is inserted holding text, and the check names
 * each. A region that is empty at mount and changes later passes. The rule reads what the observer
 * recorded, so it is tested on a recorded list alone.
 */

/**
 * The selector of a live region.
 */
export const LIVE_REGION_SELECTOR =
  '[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"]';

/**
 * A live region seen arriving: where it is and the words it arrived with.
 */
export interface ArrivedRegion {
  readonly path: string;
  readonly text: string;
}

/**
 * The parts of a page node the watch reads. A page element is one.
 */
export interface WatchedNode {
  readonly nodeType: number;
  readonly localName?: string;
  readonly textContent: string | null;
  matches?(selector: string): boolean;
  querySelectorAll?(selector: string): Iterable<WatchedNode>;
  getAttribute?(name: string): string | null;
}

/**
 * The element node type.
 */
const ELEMENT_NODE = 1;

/**
 * A node as short text for a message: its tag and the attributes that name it.
 */
export function pathOf(node: WatchedNode): string {
  const named = ["id", "role", "aria-live", "aria-label", "data-slot"].flatMap(
    (name) => {
      const value = node.getAttribute?.(name) ?? null;
      return value === null ? [] : [`${name}="${value.slice(0, 40)}"`];
    },
  );
  return `<${node.localName ?? "node"}${named.length === 0 ? "" : " "}${named.join(" ")}>`;
}

/**
 * Every live region in an inserted node, the node itself included, that holds text and that no
 * later record of the same batch changes: a region mounted empty whose text is set in the same
 * commit arrives empty as far as a screen reader can tell. `changedLater` says whether a later
 * record touched a region.
 */
export function regionsArrivingWithText(
  inserted: WatchedNode,
  changedLater: (region: WatchedNode) => boolean = () => false,
): ArrivedRegion[] {
  if (inserted.nodeType !== ELEMENT_NODE || inserted.matches === undefined) {
    return [];
  }
  const found: WatchedNode[] = [];
  if (inserted.matches(LIVE_REGION_SELECTOR)) found.push(inserted);
  for (
    const inside of inserted.querySelectorAll?.(LIVE_REGION_SELECTOR) ?? []
  ) found.push(inside);
  return found.flatMap((region) => {
    const text = (region.textContent ?? "").trim();
    return text === "" || changedLater(region)
      ? []
      : [{ path: pathOf(region), text: text.slice(0, 80) }];
  });
}
/**
 * The sentences that name each region that arrived with its text, each once.
 */
export function liveRegionProblems(
  arrived: readonly ArrivedRegion[],
): string[] {
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const region of arrived) {
    const sentence = `${region.path} was added to the page already holding "${region.text}", ` +
      "so a screen reader does not announce it; mount the region empty and set its text after";
    if (seen.has(sentence)) continue;
    seen.add(sentence);
    problems.push(sentence);
  }
  return problems;
}

/**
 * What a started watch gives back.
 */
export interface LiveRegionWatch {
  /**
   * Every region recorded so far that arrived with text.
   */
  arrived(): ArrivedRegion[];
  /**
   * Stops watching.
   */
  stop(): void;
}

/**
 * The regions that arrived with text in a batch of records.
 */
function arrivedIn(records: readonly MutationRecord[]): ArrivedRegion[] {
  return records.flatMap((record, index) => {
    const later = records.slice(index + 1);
    const changedLater = (region: WatchedNode) =>
      region instanceof Element &&
      later.some((other) => region.contains(other.target));
    return [...record.addedNodes].flatMap((added) =>
      added instanceof Element ? regionsArrivingWithText(added, changedLater) : []
    );
  });
}

/**
 * Starts recording the live regions inserted under `root` with text.
 */
export function startLiveRegionWatch(
  root: Node = document.body,
): LiveRegionWatch {
  const recorded: ArrivedRegion[] = [];
  const observer = new MutationObserver((records) => recorded.push(...arrivedIn(records)));
  observer.observe(root, { childList: true, subtree: true });
  return {
    // Records the page has not delivered yet count too: a play can end before the observer's turn.
    arrived: () => {
      recorded.push(...arrivedIn(observer.takeRecords()));
      return [...recorded];
    },
    stop: () => observer.disconnect(),
  };
}
