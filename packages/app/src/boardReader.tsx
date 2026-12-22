/**
 * @module
 * The board for screen readers (#229): the hidden mirror of the blocks around the selection,
 * drawn inside the board's stop, and the live region that says what changes. The words come from
 * boardMirror.ts and the pace from boardAnnouncer.ts; this draws them from the board store and
 * the blocks on screen.
 *
 * ```mermaid
 * flowchart LR
 *   STORE["Board store: selection, camera, peers"] --> READER["useBoardReader"]
 *   BLOCKS["Blocks on screen"] --> READER
 *   READER --> MIRROR["Mirror: groups in the board's stop"]
 *   READER --> ANNOUNCER["Announcer"] --> LIVE["Live region"]
 * ```
 */
import type { SceneBlock } from "@notorious/canvas";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Announcer } from "./boardAnnouncer.ts";
import {
  changeWords,
  type Counted,
  countedChange,
  type Mirror,
  mirrorOf,
  peerWords,
  plainText,
  selectionWords,
  workingBlocks,
  workWords,
  zoomWords,
} from "./boardMirror.ts";
import { useAnnouncementStore } from "./announcementStore.ts";
import { useBoardStore } from "./store/boardStore.ts";
import { AGENT_CHIP, HEADER_BUTTON, type HeaderKeys, NO_CHIPS } from "./headerKeys.ts";
import { translate } from "./language.ts";

/**
 * Where the reader reads the blocks on screen: the board's controller, or a story's scene.
 */
export interface ReaderSource {
  drawnBlocks(): readonly SceneBlock[];
  /**
   * How many lines are selected with the blocks, so a line just drawn and selected is said, not
   * "Selection cleared" (parity pass 9); none when left out.
   */
  readonly connectorSelection?: readonly string[];
  /**
   * The block header's buttons for the keyboard (§3.4), offered inside the selected block's group;
   * none when left out.
   */
  readonly header?:
    & Pick<HeaderKeys, "buttons" | "press" | "focused">
    & Partial<
      Pick<
        HeaderKeys,
        "stopFocused" | "mapFacts" | "connections" | "chips" | "openChip" | "chipFocused"
      >
    >;
}

/**
 * No chips, made once.
 */

/**
 * The mirror and what the live region says now, kept current with the board.
 */
export function useBoardReader(
  source: ReaderSource | null,
  revision: number,
): {
  readonly mirror: Mirror;
  readonly spoken: string;
  readonly chips: readonly string[];
  readonly arrived: () => void;
} {
  const selection = useBoardStore((state) => state.selection);
  const blocks = useMemo(() => source?.drawnBlocks() ?? [], [source, revision, selection]);
  const found = useBoardStore((state) => state.find);
  const matched = useMemo(
    () =>
      found === null || found === undefined ? null : { matches: found.matches.map((m) => m.id) },
    [found?.matches],
  );
  const peers = useBoardStore((state) => state.peers);
  // The agents on the board now: a lock held by one that left no longer reads as work (#3206).
  const agents = useMemo(
    () => new Set(peers.filter((peer) => peer.kind === "agent").map((peer) => peer.name)),
    [peers],
  );
  const mirror = useMemo(
    () =>
      mirrorOf(
        blocks,
        selection,
        undefined,
        (id) => source?.header?.buttons(id) ?? [],
        matched,
        source?.header?.mapFacts?.(),
        source?.header?.connections?.(),
        agents,
      ),
    [blocks, selection, source, matched, agents],
  );
  // The agents' chips are read again when the keyboard comes to the board's stop and when the
  // peers, the blocks or the zoom change, never for each pan frame: a chip a pan took off screen
  // stays offered, and pressing one whose agent has left opens nothing.
  const zoom = useBoardStore((state) => state.camera?.zoom ?? null);
  const [arrivals, setArrivals] = useState(0);
  const chips = useMemo(
    () => source?.header?.chips?.() ?? NO_CHIPS,
    [source, revision, peers, blocks, zoom, arrivals],
  );
  const arrived = useCallback(() => setArrivals((count) => count + 1), []);
  const [spoken, setSpoken] = useState("");
  const announcer = useAnnouncer(setSpoken);
  useSelectionWords(announcer, blocks, selection, () => source?.connectorSelection?.length ?? 0);
  useCountWords(announcer, blocks, selection);
  useWorkWords(announcer, blocks, agents);
  usePeopleAndZoom(announcer);
  usePluginWords(announcer);
  return { mirror, spoken, chips, arrived };
}

/**
 * One announcer for the reader's life, saying into `setSpoken`. Its text is cleared and then set
 * a frame later, so the same words said twice are heard twice.
 */
function useAnnouncer(setSpoken: (text: string) => void): Announcer {
  const announcer = useMemo(
    () =>
      new Announcer((text) => {
        setSpoken("");
        requestAnimationFrame(() => setSpoken(text));
      }),
    [setSpoken],
  );
  useEffect(() => () => announcer.stop(), [announcer]);
  return announcer;
}

/**
 * Says a new selection, and the selected blocks moving or changing size, once they have.
 */
function useSelectionWords(
  announcer: Announcer,
  blocks: readonly SceneBlock[],
  selection: readonly string[],
  lines: () => number,
): void {
  const before = useRef<
    { readonly ids: readonly string[]; readonly boxes: Map<string, SceneBlock> }
  >(
    null,
  );
  useEffect(() => {
    const byId = new Map(blocks.map((block) => [block.id, block]));
    const selected = selection.flatMap((id) => byId.get(id) ?? []);
    const was = before.current;
    before.current = { ids: selection, boxes: new Map(selected.map((block) => [block.id, block])) };
    // The first reading says nothing: only what changes is said.
    if (was === null) return;
    const same = was.ids.length === selection.length &&
      was.ids.every((id, at) => selection[at] === id);
    if (!same) announcer.say("selection", selectionWords(selected, lines(), was.ids.length));
    else announcer.say("change", changeWords(was.boxes, selected));
  }, [announcer, blocks, selection]);
}

/**
 * Says what the one selected block counts (its lines, the blocks in it) once the count has settled
 * (#1888): a count that changes with every key is said when the typing stops, never for each key.
 * Selecting another block, or none, says nothing of counts: that is the selection's words.
 */
function useCountWords(
  announcer: Announcer,
  blocks: readonly SceneBlock[],
  selection: readonly string[],
): void {
  const last = useRef<Counted | null>(null);
  useEffect(() => {
    const [only, second] = selection;
    const block = only === undefined || second !== undefined
      ? undefined
      : blocks.find((one) => one.id === only);
    const { now, say } = countedChange(last.current, block, blocks);
    // Another block, or none, drops a count still waiting to be said.
    if (now?.id !== last.current?.id) announcer.settled("count", null);
    last.current = now;
    if (say !== null) announcer.settled("count", say);
  }, [announcer, blocks, selection]);
}

/**
 * Says once when an agent comes to work on a block and once when it leaves (#3206), after the
 * announcer's settle, never again while the work goes on or for each key an agent sends.
 */
function useWorkWords(
  announcer: Announcer,
  blocks: readonly SceneBlock[],
  agents: ReadonlySet<string>,
): void {
  const last = useRef<ReadonlyMap<string, string> | null>(null);
  useEffect(() => {
    const now = workingBlocks(blocks, agents);
    const was = last.current;
    last.current = now;
    // The first reading says nothing: only what changes is said.
    if (was === null) return;
    // An unchanged board says nothing, and must not cancel a start still waiting to be said.
    const words = workWords(was, now, blocks);
    if (words !== "") announcer.settled("work", words);
  }, [announcer, blocks, agents]);
}

/**
 * Says what a plugin asked the live region to say, such as the comment a key stepped to (#1907).
 * What was said before the reader began is not said again.
 */
function usePluginWords(announcer: Announcer): void {
  const announcement = useAnnouncementStore((state) => state.announcement);
  const seen = useRef(announcement?.count ?? 0);
  useEffect(() => {
    if (announcement === null || announcement.count === seen.current) return;
    seen.current = announcement.count;
    announcer.say(announcement.kind, announcement.text);
  }, [announcer, announcement]);
}

/**
 * Says who joins and leaves, and the zoom once it settles.
 */
function usePeopleAndZoom(announcer: Announcer): void {
  const peers = useBoardStore((state) => state.peers);
  const zoom = useBoardStore((state) => state.camera?.zoom ?? null);
  const seen = useRef<{ readonly peers: typeof peers; readonly zoom: number | null }>(null);
  useEffect(() => {
    const was = seen.current;
    seen.current = { peers, zoom };
    if (was === null) return;
    const words = peerWords(was.peers, peers);
    if (words.length > 0) announcer.say("people", words.join(". "));
    if (zoom !== null && zoom !== was.zoom) announcer.zoomed(zoomWords(zoom));
  }, [announcer, peers, zoom]);
}

/**
 * The mirror's groups, drawn out of sight inside the board's stop.
 */
export function MirrorGroups(
  props: {
    readonly mirror: Mirror;
    readonly header?: ReaderSource["header"];
    readonly chips?: readonly string[];
  },
): ReactNode {
  const header = props.header;
  const chips = props.chips ?? NO_CHIPS;
  return (
    <div className="sr-only" data-board-mirror="">
      {props.mirror.entries.map((entry) => (
        <div
          key={entry.id}
          id={entry.domId}
          role="group"
          aria-roledescription={entry.role}
          aria-label={entry.name}
        >
          {entry.description}
          {entry.buttons.map((button) => (
            <button
              key={button.action}
              type="button"
              tabIndex={-1}
              {...{ [HEADER_BUTTON]: button.action }}
              onClick={() => header?.press(button.action)}
              onFocus={() => header?.focused(button.action)}
              onBlur={() => header?.focused(null)}
            >
              {button.label}
            </button>
          ))}
        </div>
      ))}
      {chips.length === 0 ? null : (
        <div role="group" aria-label={translate("stp.chips")}>
          {chips.map((name) => (
            <button
              key={name}
              type="button"
              tabIndex={-1}
              {...{ [AGENT_CHIP]: "" }}
              onClick={() => header?.openChip?.(name)}
              onFocus={() => header?.chipFocused?.(name)}
              onBlur={() => header?.chipFocused?.(null)}
            >
              {translate("stp.chip", { name: plainText(name, 80) })}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The live region the board speaks through, out of sight.
 */
export function BoardAnnouncements(props: { readonly spoken: string }): ReactNode {
  return (
    <div role="status" aria-live="polite" className="sr-only" data-board-announcer="">
      {props.spoken}
    </div>
  );
}
