/// <reference lib="dom" />
/**
 * @module
 * The Activity log at length (#1446): the app's own Activity view (`FollowedActivity`, which
 * takes each change inside a React transition) over a story feed holding 10,000 entries, or 500
 * with earlier pages read as the reader scrolls up, beside an empty board area or over the
 * 10,000 block board. Writers add entries as the core's activity would: queued, and published
 * at most every REFRESH_AFTER_MS, as `ActivityFeed` reads the log again after a burst. Some
 * writers' names and notes are shaped like markup or prototype properties, and some notes wrap
 * onto further lines, so the rows differ in height. The feed is `globalThis.notoriousActivity`
 * for the performance probe (storybook/scripts/activityProbe.ts) and ACTIVITY_STORY for the plays.
 */
import { type ReactNode, useLayoutEffect, useMemo } from "react";
import {
  ACTIVITY_HELD,
  ACTIVITY_READ,
  type ActivityState,
  latestWithHeld,
  Observable,
  REFRESH_AFTER_MS,
} from "../../packages/app/src/boardRecord.ts";
import type { LogEntry } from "../../packages/app/src/activityView.ts";
import type { ChangeCounts } from "../../packages/protocol/module.ts";
import { FollowedActivity, PanelShell } from "../../packages/app/src/boardPanel.tsx";
import { BoardStory } from "./boardStory.tsx";
import { MAX_GENERATED_BLOCKS } from "./fixtures/baseBoards.ts";

/**
 * How many entries the long log holds: the panel's whole hold.
 */
export const LONG_LOG = ACTIVITY_HELD;

/**
 * How many writers the probe has add entries, as fifteen writers on a board.
 */
export const STORY_WRITERS = 15;

/**
 * Who writes, some with names that try to be markup or a property.
 */
const WRITERS: readonly LogEntry["author"][] = [
  { kind: "person", name: "Ada Lovelace" },
  { kind: "agent", name: "Research agent" },
  { kind: "person", name: "<img src=x onerror=alert(1)>" },
  { kind: "agent", name: "constructor" },
  { kind: "person", name: "Grace" },
  { kind: "agent", name: "__proto__" },
  null,
];

/**
 * What the changes say: short, long enough to wrap, shaped like a script, or nothing (what it
 * added, changed and deleted is said then).
 */
const NOTES: readonly (string | null)[] = [
  "moved a sticky",
  "renamed the frame Week one to Week one, mornings and the walks between the temples",
  "<script>alert(1)</script>",
  null,
  "added 12 notes",
];

/**
 * Counts holding `blocks` and `connectors`, and nothing in what they leave out.
 */
export function storyCounts(
  blocks: Partial<ChangeCounts["blocks"]>,
  connectors: Partial<ChangeCounts["connectors"]> = {},
): ChangeCounts {
  const none = { added: 0, changed: 0, removed: 0 };
  return { blocks: { ...none, ...blocks }, connectors: { ...none, ...connectors } };
}

/**
 * What the changes did, for the rows whose note says nothing: each verb, lines, and neither.
 */
const DONE: readonly ChangeCounts[] = [
  storyCounts({ added: 4 }),
  storyCounts({}, { added: 1 }),
  storyCounts({ removed: 4 }, { removed: 1 }),
  storyCounts({ changed: 12 }),
  storyCounts({}),
  storyCounts({ added: 2, changed: 1, removed: 3 }, { added: 1 }),
];

/**
 * The fixed time the story's log runs back from, so every run draws the same days.
 */
const STORY_NOW = Date.UTC(2026, 9, 15, 12, 0, 0);

/**
 * Entry `id` of the story's log, made at `at`.
 */
export function storyEntry(id: number, at: number): LogEntry {
  const writer = WRITERS[id % WRITERS.length] ?? null;
  return {
    id,
    board: "story",
    at,
    author: writer,
    thread: writer?.kind === "agent" ? `t${id % 3}` : null,
    note: NOTES[id % NOTES.length] ?? null,
    blocks: [`block-${id % 50}`],
    counts: DONE[id % DONE.length] ?? storyCounts({}),
  };
}

/**
 * Entries `from` down to `to`, newest first, the newest at `newest`.
 */
function entriesBetween(from: number, to: number, newest: number): LogEntry[] {
  const entries: LogEntry[] = [];
  for (let id = from; id >= to; id--) entries.push(storyEntry(id, newest - (from - id) * 90_000));
  return entries;
}

/**
 * A feed of the story's log: `held` entries at first, `earlier` more the core still has before
 * them, read a page at a time as the panel asks.
 */
export class StoryActivityFeed extends Observable<ActivityState> {
  #next: number;
  #earlier: number;
  #queued: LogEntry[] = [];
  #timer: ReturnType<typeof setTimeout> | null = null;
  #frame: number | null = null;
  /**
   * How many entries writers added, for the probe.
   */
  added = 0;
  /**
   * How many times the feed published a new state, for the probe.
   */
  published = 0;

  constructor(held: number, earlier: number) {
    super({
      standing: "ready",
      entries: entriesBetween(earlier + held, earlier + 1, STORY_NOW),
      threads: [{ thread: "t0", state: "open", stateAt: null }],
      problem: null,
      earlier: earlier > 0 ? "more" : held >= ACTIVITY_HELD ? "capped" : "none",
    });
    this.#next = earlier + held + 1;
    this.#earlier = earlier;
  }

  /**
   * Decides nothing: the story's threads stay as they are.
   */
  decide(): Promise<string | null> {
    return Promise.resolve(null);
  }

  /**
   * Publishes what writers queued.
   */
  refresh(): Promise<void> {
    this.flush();
    return Promise.resolve();
  }

  /**
   * Reads the page before the oldest held, a tenth of a second later, as the core answers.
   */
  readEarlier(): Promise<void> {
    if (this.#earlier <= 0 || this.state.earlier === "reading") return Promise.resolve();
    this.set({ ...this.state, earlier: "reading" });
    return new Promise((resolve) =>
      setTimeout(() => {
        const page = Math.min(ACTIVITY_READ, this.#earlier);
        const oldest = this.state.entries.at(-1);
        const from = this.#earlier;
        this.#earlier -= page;
        const at = (oldest?.at ?? STORY_NOW) - 90_000;
        const entries = [...this.state.entries, ...entriesBetween(from, from - page + 1, at)];
        this.set({ ...this.state, entries, earlier: this.#earlier > 0 ? "more" : "none" });
        resolve();
      }, 100)
    );
  }

  /**
   * Queues `count` new entries, by writers in turn; the log is published REFRESH_AFTER_MS after
   * the first of a burst, as the app's feed reads it again.
   */
  add(count: number): void {
    for (let made = 0; made < count; made++) {
      this.#queued.push(storyEntry(this.#next, Date.now()));
      this.#next++;
      this.added++;
    }
    this.#timer ??= setTimeout(() => this.flush(), REFRESH_AFTER_MS);
  }

  /**
   * Publishes the queued entries now, newest first, the oldest let go past the hold.
   */
  flush(): void {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
    if (this.#queued.length === 0) return;
    const latest = this.#queued.reverse();
    this.#queued = [];
    const joined = latestWithHeld(latest, this.state.entries);
    // The story's pages always meet, so a burst bigger than a page never lets the log go.
    const entries = joined.kept ? joined.entries : [...latest, ...this.state.entries];
    this.published++;
    this.set({ ...this.state, entries: entries.slice(0, ACTIVITY_HELD) });
  }

  /**
   * Starts `writers` writers each adding an entry every frame.
   */
  startWriters(writers: number): void {
    this.stopWriters();
    const step = () => {
      this.add(writers);
      this.#frame = requestAnimationFrame(step);
    };
    this.#frame = requestAnimationFrame(step);
  }

  /**
   * Stops the writers; what they queued is still published.
   */
  stopWriters(): void {
    if (this.#frame !== null) cancelAnimationFrame(this.#frame);
    this.#frame = null;
  }

  /**
   * Stops everything, when the story goes.
   */
  stop(): void {
    this.stopWriters();
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }
}

/**
 * The feed the last story made, for the plays.
 */
export const ACTIVITY_STORY: { current: StoryActivityFeed | null } = { current: null };

/**
 * A story feed for as long as the story is drawn, also `globalThis.notoriousActivity`.
 */
function useStoryFeed(held: number, earlier: number): StoryActivityFeed {
  const feed = useMemo(() => new StoryActivityFeed(held, earlier), [held, earlier]);
  // A layout effect, so the plays and the probe find the feed the page draws as soon as it is
  // committed, before any play acts: a render can be thrown away and a passive effect can run
  // after the play's first step.
  useLayoutEffect(() => {
    ACTIVITY_STORY.current = feed;
    Reflect.set(globalThis, "notoriousActivity", feed);
    return () => {
      feed.stop();
      Reflect.deleteProperty(globalThis, "notoriousActivity");
    };
  }, [feed]);
  return feed;
}

/**
 * Where a row's click goes in the story: nowhere, but each row is a button, as in the app.
 */
const GO_NOWHERE = { selectAndShow: () => {} };

/**
 * The Activity panel over the board's end edge, holding `children`.
 */
function ActivityPanel(props: { readonly children: ReactNode }): ReactNode {
  return (
    <div
      className="absolute top-2 end-2 bottom-2 z-[var(--z-panel)] flex"
      data-board-side-panel="activity"
    >
      <PanelShell view="activity" run={() => {}}>
        {props.children}
      </PanelShell>
    </div>
  );
}

/**
 * The long log's Activity view, for a panel the story draws: `held` entries, `earlier` more to
 * read.
 */
export function LongActivity(
  props: { readonly held: number; readonly earlier: number },
): ReactNode {
  const feed = useStoryFeed(props.held, props.earlier);
  return <FollowedActivity feed={feed} controller={GO_NOWHERE} />;
}

/**
 * The 10,000 entry log open over the 10,000 block board at 50%, others' changes reaching the
 * board once a frame, as the performance probe measures it.
 */
export function ActivityOverBoardStory(): ReactNode {
  return (
    <BoardStory
      fixture="generated"
      count={MAX_GENERATED_BLOCKS}
      zoom={0.5}
      batched
      aside={
        <ActivityPanel>
          <LongActivity held={LONG_LOG} earlier={0} />
        </ActivityPanel>
      }
    />
  );
}
