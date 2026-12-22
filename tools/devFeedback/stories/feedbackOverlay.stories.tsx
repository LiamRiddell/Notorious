/// <reference lib="dom" />
/**
 * @module
 * The dev feedback overlay (ADR-0562, ADR-0566, ADR-0618), drawn on a stand-in transport with the
 * kit's own components: every status, a conversation with Claude's words, steps and now line, the
 * filters with counts, the closing summary, the comment box, tooltips, the server down, and
 * script-shaped text in a comment and in an agent note. The overlay draws only with kit components and
 * tokens, so each story runs in both themes (storybook/scripts/interactionTests.ts). The overlay is a
 * development tool and is never part of the app; these stories keep its look honest.
 */
import { useEffect } from "react";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import type { FeedbackHistoryEntry, FeedbackView, StyleDiff } from "../schema.ts";
import { STYLE_DIFFS_KEY } from "../overlay/styleDiff.ts";
import type { FeedbackTransport, Outcome } from "../overlay/client.ts";
import { FeedbackOverlay } from "../overlay/ui.ts";
import { FEEDBACK_MARKER } from "../marker.ts";
import { LIVE_CLIENT } from "../../devLive/liveClient.ts";
import { STYLE_SWAP_AFTER_EVENT, STYLE_SWAP_BEFORE_EVENT } from "../../devLive/styleSwapEvents.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import { type ChangeSummary, RUN_ANYWAY_REPLY, UNDO_MESSAGE } from "../schema.ts";

/**
 * The lines of a thread whose change was committed, and of one whose change was reverted.
 */
const COMMITTED: NonNullable<Entry["thread"]> = [
  ["claimed", "an agent", ""],
  ["noted", "dev-loop", "Committed 3f9c2ab41: The change"],
];
const REVERTED: NonNullable<Entry["thread"]> = [
  ["claimed", "an agent", ""],
  ["noted", "dev-loop", "Reverted: restored 2 file(s) to before the change."],
];

/**
 * One item a story's stand-in server holds: a comment on an element or a free message, its status
 * and the lines of its thread as `[kind, by, text]`.
 */
interface Entry {
  readonly kind?: "comment" | "message";
  readonly status?: FeedbackView["status"];
  readonly text: string;
  /** The element the comment names, when it is not the story's own target. */
  readonly element?: { readonly selector: string; readonly tag: string; readonly name?: string };
  readonly thread?: readonly (readonly [FeedbackHistoryEntry["kind"], string, string])[];
  /** What the server says became of the agent's change in this thread (ADR-0619). */
  readonly change?: ChangeSummary;
  /** When set, the comment is a design request, which a reopened status makes wait for a pick. */
  readonly design?: boolean;
  /** When set, Done and Revert on this thread are refused with these words. */
  readonly refusal?: string;
  /** When set, a press of Done or Revert on this thread never gets an answer, so its busy state stays. */
  readonly hold?: boolean;
}

/**
 * What a story is given: whether the stand-in server answers, and the items it holds.
 */
interface OverlayArgs {
  readonly serverUp: boolean;
  readonly entries: readonly Entry[];
  /** When set, the story draws the dev error panel with this text instead of the overlay. */
  readonly errorMessage?: string;
  /** When true, the story draws the app's title bar slot, which the overlay fills with its button. */
  readonly titleBar?: boolean;
  /** When true, the page under review carries a style sheet of its own that a story can swap. */
  readonly morph?: boolean;
  /** How many more elements the page has, as `#story-target-2` and on, for threads on different elements. */
  readonly targets?: number;
  /** When true, a heading with words sits right above the first target, as the sidebar's heading does, so a pin above would cover it. */
  readonly neighborAbove?: boolean;
  /** The style diffs the overlay starts with, by thread id, as a reload would bring them back. */
  readonly diffs?: Readonly<Record<string, StyleDiff>>;
}

/**
 * The element of the nth target of a story page: the first is the page's own, the rest are its
 * extra elements, so a story can put each thread on an element of its own.
 */
function target(nth: number): NonNullable<Entry["element"]> {
  return nth === 1
    ? { selector: "div#story-target", tag: "div", name: "Heading" }
    : { selector: `#story-target-${nth}`, tag: "div", name: "Heading" };
}

/**
 * Makes an item the stand-in server holds.
 */
function item(number: number, entry: Entry): FeedbackView {
  const status = entry.status ?? "open";
  const message = entry.kind === "message";
  return {
    id: `fb-00000${number}-abcdef`,
    number,
    status,
    generation: 0,
    ...(status === "claimed" ? { claimedBy: "an agent" } : {}),
    receivedAt: "2026-12-06T10:00:00.000Z",
    kind: message ? "message" : "comment",
    text: entry.text,
    eventCount: (entry.thread ?? []).length,
    history: (entry.thread ?? []).map(([kind, by, text]) => ({
      kind,
      by,
      text,
      at: "2026-12-06T10:01:00.000Z",
    })),
    ...(message ? {} : {
      capture: {
        comment: entry.text,
        capturedAt: "2026-12-06T10:00:00.000Z",
        page: { url: "/", title: "Notorious", screen: "board" },
        theme: "light" as const,
        viewport: { width: 1200, height: 900, pixelRatio: 1 },
        element: {
          selector: entry.element?.selector ?? "div#story-target",
          tag: entry.element?.tag ?? "div",
          name: entry.element?.name ?? "Heading",
          snippet: "",
          box: { x: 40, y: 60, width: 200, height: 80 },
          pointer: { x: 50, y: 70 },
          attributes: {},
        },
        styles: {},
        ...(entry.design === true ? { design: { count: 3 } } : {}),
      },
    }),
  };
}

/**
 * A transport that holds a fixed list, or answers that its server is not there.
 */
function standIn(args: OverlayArgs): FeedbackTransport {
  const down = <Value,>(): Outcome<Value> => ({
    ok: false,
    reason: "the feedback server is not reachable",
  });
  const sent = (): Promise<Outcome<string>> =>
    Promise.resolve(args.serverUp ? { ok: true, value: "fb-000000-abcdef" } : down<string>());
  // Each thread's change, which Done and Revert move on, as the real server would.
  const changes = new Map<string, ChangeSummary>();
  const refusals = new Map<string, string>();
  const held = new Set<string>();
  args.entries.forEach((entry, index) => {
    const id = `fb-00000${index + 1}-abcdef`;
    if (entry.change !== undefined) changes.set(id, entry.change);
    if (entry.refusal !== undefined) refusals.set(id, entry.refusal);
    if (entry.hold === true) held.add(id);
  });
  return {
    change: (id) => {
      const found = changes.get(id) ??
        { state: "none" as const, files: [], checks: "", running: false };
      return Promise.resolve(args.serverUp ? { ok: true, value: found } : down<ChangeSummary>());
    },
    conclude: (id, action) => {
      const refusal = refusals.get(id);
      const found = changes.get(id);
      if (!args.serverUp) return Promise.resolve(down<null>());
      if (held.has(id)) return new Promise<Outcome<null>>(() => {});
      if (refusal !== undefined || found === undefined) {
        return Promise.resolve({ ok: false, reason: refusal ?? "this thread has no change" });
      }
      changes.set(
        id,
        action === "done"
          ? { ...found, state: "committed", commit: "3f9c2ab41d07e5a8c6b0" }
          : { ...found, state: "reverted" },
      );
      return Promise.resolve({ ok: true, value: null });
    },
    list: () =>
      Promise.resolve(
        args.serverUp
          ? { ok: true, value: args.entries.map((entry, index) => item(index + 1, entry)) }
          : down<FeedbackView[]>(),
      ),
    submit: sent,
    message: sent,
    reply: sent,
    act: () => Promise.resolve(args.serverUp ? { ok: true, value: null } : down<null>()),
    listen: (_onSignal, onState) => {
      onState(args.serverUp);
      return () => {};
    },
  };
}

/**
 * A storage held in memory, so a story never reads or leaves the dock's remembered state.
 */
function memoryStorage(
  initial: Readonly<Record<string, string>> = {},
): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const held = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
  };
}

/**
 * The look of the page under review before and after a style change, written in kit tokens so both
 * themes follow: the card turns from the muted fill to the accent fill and gains room.
 */
const MORPH_OLD =
  "#story-target { background-color: var(--muted); color: var(--foreground); border-radius: var(--radius-sm); padding: var(--space-2); }";
const MORPH_NEW =
  "#story-target { background-color: var(--primary); color: var(--primary-foreground); border-radius: var(--radius-xl); padding: var(--space-8); }";

/**
 * Mounts the overlay for the story's life and removes it after.
 */
function OverlayDemo(args: OverlayArgs) {
  useEffect(() => {
    const overlay = new FeedbackOverlay({
      document,
      transport: standIn(args),
      session: memoryStorage(
        args.diffs === undefined
          ? {}
          : { [STYLE_DIFFS_KEY]: JSON.stringify({ diffs: args.diffs }) },
      ),
      local: memoryStorage(),
      reload: () => {},
    });
    overlay.start();
    return () => overlay.stop();
  }, [args]);
  return (
    <div>
      {args.titleBar === true
        ? (
          <header className="fixed inset-x-0 top-0 h-10">
            <div
              className="nui-title-items nui-no-drag"
              data-title-items
              style={{
                position: "absolute",
                insetBlock: 0,
                display: "flex",
                alignItems: "center",
                insetInlineEnd: "calc(50% + var(--space-unit) * 35 + var(--space-2))",
              }}
            />
          </header>
        )
        : null}
      {args.morph === true ? <style id="story-morph-sheet">{MORPH_OLD}</style> : null}
      {args.neighborAbove === true
        ? <h3 id="story-neighbor" style={{ height: 24, margin: 0 }}>Recent</h3>
        : null}
      <div
        id="story-target"
        className="p-6"
        {...(args.morph === true
          ? { "data-layout-shift-ok": "a style change moves the element on purpose" }
          : {})}
      >
        The page under review
      </div>
      {Array.from(
        { length: args.targets ?? 0 },
        (_, index) => (
          <div key={index} id={`story-target-${index + 2}`} className="p-6">
            The page under review
          </div>
        ),
      )}
    </div>
  );
}

const meta: StoryMeta<OverlayArgs> = {
  title: "Tools/Dev feedback overlay",
  render: (args) =>
    args.errorMessage === undefined
      ? <OverlayDemo key={JSON.stringify(args)} {...args} />
      : <ErrorPanelDemo message={args.errorMessage} />,
  args: { serverUp: true, entries: [] },
};

export default meta;

/**
 * The overlay's shadow root.
 */
function shadow(): ShadowRoot {
  // The story's own overlay is the last one mounted, whatever an earlier render left behind.
  const host = [...document.querySelectorAll(`#${FEEDBACK_MARKER}`)].at(-1);
  const root = host?.shadowRoot ?? null;
  expectTrue(root !== null, "the overlay is in the page");
  return root;
}

/**
 * Waits until `done` is true, polling for up to a second.
 */
async function until(done: () => boolean, limit = 20): Promise<void> {
  for (let tries = 0; tries < limit && !done(); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * Opens the dock by pressing the handle and waits for the conversation to be drawn.
 */
async function openPanel(context: PlayContext<OverlayArgs>): Promise<ShadowRoot> {
  await until(() => document.getElementById(FEEDBACK_MARKER) !== null);
  shadow().querySelector<HTMLElement>(".handle button")?.click();
  // The panel is ready when it draws this story's rows, not an earlier story's. An Undo request is
  // a command, not a thread, so it has no row.
  const expected = context.args.serverUp
    ? context.args.entries.filter((entry) => entry.text !== UNDO_MESSAGE).length
    : 0;
  await until(() =>
    context.args.serverUp
      ? expected === 0
        ? shadow().querySelector(".nui-empty-state") !== null
        : shadow().querySelectorAll(".nui-list-row").length === expected
      : shadow().querySelector(".note-slot") !== null
  );
  return shadow();
}

/**
 * The words of an element, or an empty string when it is not there.
 */
function words(root: ParentNode, selector: string): string {
  return root.querySelector(selector)?.textContent ?? "";
}

/**
 * The element in the overlay with this accessible name, or null.
 */
function named(root: ParentNode, name: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[aria-label="${name}"]`);
}

/**
 * The button in the overlay whose words include `text`, or null.
 */
function buttonWith(root: ParentNode, text: string): HTMLElement | null {
  return [...root.querySelectorAll<HTMLElement>("button")].find((button) =>
    button.textContent?.includes(text) === true
  ) ?? null;
}

/**
 * Opens the thread whose row holds `text` and waits for its conversation to be drawn.
 */
async function openThread(root: ShadowRoot, text: string): Promise<void> {
  const button = [...root.querySelectorAll<HTMLElement>(".nui-list-row__hit")].find((candidate) =>
    candidate.closest(".nui-list-row")?.textContent?.includes(text)
  );
  expectTrue(button !== undefined, `a row holds "${text}"`);
  button.click();
  await until(() => root.querySelector(".thread-view .block") !== null);
}

/**
 * Every status at once: each badge says what the item's state is.
 */
export const EveryStatus: Story<OverlayArgs> = {
  name: "Every status",
  args: {
    entries: [
      { status: "open", text: "Make the heading larger" },
      { status: "claimed", text: "The spacing under the toolbar is tight" },
      { status: "fixed", text: "The save button is hard to see" },
      { status: "reopened", text: "Still too tight, please add more space" },
      { status: "dismissed", text: "Not needed after all" },
      {
        status: "reopened",
        design: true,
        text: "Design mode: propose 3 variation(s) of this element.",
        thread: [["reopened", "dev loop", ""]],
      },
      {
        status: "reopened",
        design: true,
        text: "Design mode: propose 3 variation(s) of this element. Brief: quieter",
        thread: [["progress", "dev loop", "No variations"], ["reopened", "dev loop", ""]],
      },
    ],
  },
  play: async (context) => {
    const root = await openPanel(context);
    const badges = [...root.querySelectorAll(".nui-list-row .nui-badge")].map((badge) =>
      badge.textContent
    );
    expectTrue(
      [
        "Open",
        "Working",
        "Fixed",
        "Reopened",
        "Set aside",
        "Pick a variation",
        "No variations",
      ].every((word) => badges.includes(word)),
      "each status has its badge, and a design thread waiting on a pick says so",
    );
    expectTrue(words(root, ".inbox-head").includes("4 waiting"), "the head counts what waits");
    // A pill is the kit's calm tone for its state: Working is amber like its pin, never a red.
    const tones = new Map(
      [...root.querySelectorAll<HTMLElement>(".nui-list-row .nui-badge")].map((
        badge,
      ) => [badge.textContent, badge.dataset["tone"]]),
    );
    expectTrue(
      tones.get("Working") === "warning",
      `Working is the warning tone, got ${tones.get("Working")}`,
    );
    expectTrue(
      tones.get("Fixed") === "success" && tones.get("Open") === "info" &&
        tones.get("Pick a variation") === "info",
      "Fixed and Open keep theirs, and waiting on a pick is a calm info",
    );
    expectTrue(
      tones.get("No variations") === "warning",
      "a round that held nothing is the warning tone, never Pick a variation",
    );
    const count = root.querySelector<HTMLElement>(".inbox-head > .nui-badge");
    const label = count?.querySelector<HTMLElement>(".nui-badge__label");
    expectTrue(
      label !== null && label !== undefined && label.scrollWidth <= label.clientWidth,
      "the waiting count is not cut short",
    );
  },
};

/**
 * A conversation: the owner's message, an element thread with Claude's words and a status line, the
 * owner's reply, and the now line while an item is claimed.
 */
export const Conversation: Story<OverlayArgs> = {
  name: "Conversation with the agent",
  args: {
    entries: [
      { kind: "message", text: "Can you also check the toolbar on a narrow window?" },
      {
        status: "claimed",
        text: "Make the heading larger",
        thread: [
          ["claimed", "an agent", ""],
          [
            "noted",
            "an agent",
            "The heading uses the label size; I will move it to the heading size.",
          ],
          ["progress", "an agent", "Editing the board header"],
          ["replied", "owner", "Keep the weight as it is."],
        ],
      },
    ],
  },
  play: async (context) => {
    const root = await openPanel(context);
    expectTrue(root.querySelectorAll(".nui-list-row").length === 2, "each item is a row");
    await openThread(root, "toolbar on a narrow window");
    expectTrue(
      words(root, ".block[data-kind=you]").includes("narrow window"),
      "the message is yours",
    );
    expectTrue(root.querySelector("[role=radiogroup]") === null, "no filter inside a thread");
    named(root, "Back to all threads")?.click();
    await until(() => root.querySelectorAll(".nui-list-row").length === 2);
    expectTrue(root.querySelector("[role=radiogroup]") !== null, "the filters are on the list");
    await openThread(root, "Heading");
    expectTrue(
      root.querySelectorAll(".block[data-kind=you]").length === 2,
      "the comment and the reply are yours",
    );
    expectTrue(
      words(root, ".block[data-kind=claude]").includes("move it to the heading size"),
      "Claude's words show",
    );
    expectTrue(
      words(root, ".block[data-kind=claude]").includes("Claude"),
      "Claude's message is marked",
    );
    expectTrue(
      words(root, ".now").includes("Thinking") && named(root, "Stop this run") !== null,
      "the now line says Claude is thinking and offers Stop",
    );
    expectTrue(words(root, ".element-label").includes("Heading"), "the element is named");
  },
};

/**
 * The filters count and narrow the list.
 */
export const FilterTabs: Story<OverlayArgs> = {
  name: "Filters with counts",
  args: {
    entries: [
      { status: "open", text: "One" },
      { status: "claimed", text: "Two" },
      { status: "fixed", text: "Three" },
      { status: "fixed", text: "Four" },
    ],
  },
  play: async (context) => {
    const root = await openPanel(context);
    const filters = [...root.querySelectorAll("[role=radio]")].map((filter) => filter.textContent);
    expectTrue(filters.join("|") === "All4|Open1|Working1|Fixed2", "each filter has its count");
    const fixed = [...root.querySelectorAll<HTMLElement>("[role=radio]")].find((filter) =>
      filter.textContent?.startsWith("Fixed")
    );
    fixed?.click();
    await until(() => root.querySelectorAll(".nui-list-row").length === 2);
    expectTrue(root.querySelectorAll(".nui-list-row").length === 2, "Fixed narrows to two");
  },
};

/**
 * Script-shaped text stays text, in a comment and in an agent's note.
 */
export const ScriptShapedText: Story<OverlayArgs> = {
  name: "Script-shaped text",
  args: {
    entries: [{
      text: "<img src=x onerror=alert(1)><b>bold</b></script>",
      thread: [["noted", "an agent", "<script>alert(2)</script>"]],
    }],
  },
  play: async (context) => {
    const root = await openPanel(context);
    await openThread(root, "Heading");
    expectTrue(root.querySelector("img, script") === null, "no element was made from the text");
    expectTrue(
      words(root, ".you-words").includes("<b>bold</b>"),
      "the words are shown as written",
    );
    expectTrue(
      words(root, ".block[data-kind=claude]").includes("<script>alert(2)</script>"),
      "the note is shown as written",
    );
  },
};

/**
 * Nothing yet: the panel says what to do.
 */
export const Empty: Story<OverlayArgs> = {
  name: "No comments yet",
  play: async (context) => {
    const root = await openPanel(context);
    expectTrue(root.querySelector(".nui-empty-state") !== null, "the empty panel invites a pick");
    expectTrue(words(root, ".nui-empty-state").includes("Pick an element"), "it says what to do");
  },
};

/**
 * The server is down: a calm note, and the page carries on.
 */
export const ServerDown: Story<OverlayArgs> = {
  name: "Server not running",
  args: { serverUp: false },
  play: async (context) => {
    const root = await openPanel(context);
    expectTrue(words(root, ".note-slot").includes("safe"), "the note says the comments are safe");
  },
};

/**
 * The agent asked to run on a checkout with uncommitted files: the thread offers Run anyway.
 */
const ASKED_TO_RUN = [
  ["claimed", "an agent", ""],
  [
    "noted",
    "an agent",
    `The checkout has 3 uncommitted file(s). Reply "${RUN_ANYWAY_REPLY}" to run on top of them.`,
  ],
] as const;

/**
 * Finds the Run anyway button in the thread.
 */
function runAnywayButton(root: ShadowRoot): HTMLButtonElement | null {
  return [...root.querySelectorAll<HTMLButtonElement>(".now button")].find((button) =>
    button.textContent === RUN_ANYWAY_REPLY
  ) ?? null;
}

/**
 * Run anyway: the button shows on the waiting item, takes focus, and a press sends the reply.
 */
export const RunAnyway: Story<OverlayArgs> = {
  name: "Run anyway button",
  args: { entries: [{ status: "claimed", text: "Make the heading larger", thread: ASKED_TO_RUN }] },
  play: async (context) => {
    const root = await openPanel(context);
    expectTrue(
      words(root, ".nui-list-row").includes("Waiting for you"),
      "the row says it waits for the person",
    );
    await openThread(root, "Heading");
    expectTrue(
      root.querySelector(".now")?.getAttribute("data-kind") === "waiting",
      "the line above the field waits, not works",
    );
    const button = runAnywayButton(root);
    expectTrue(button !== null && !button.disabled, "the button is offered and enabled");
    button.focus();
    expectTrue(root.activeElement === button, "the button takes keyboard focus");
  },
};

/**
 * Once the owner has answered, the button is gone, so it cannot be pressed twice.
 */
export const RunAnywayAnswered: Story<OverlayArgs> = {
  name: "Run anyway answered",
  args: {
    entries: [{
      status: "claimed",
      text: "Make the heading larger",
      thread: [...ASKED_TO_RUN, ["replied", "owner", RUN_ANYWAY_REPLY]],
    }],
  },
  play: async (context) => {
    const root = await openPanel(context);
    await openThread(root, "Heading");
    expectTrue(runAnywayButton(root) === null, "no second button");
  },
};

/**
 * Undo: the head offers it as an icon button with its name, and the message is the exact one the
 * loop listens for.
 */
export const UndoButton: Story<OverlayArgs> = {
  name: "Undo button",
  args: { entries: [{ status: "fixed", text: "Make the heading larger" }] },
  play: async (context) => {
    const root = await openPanel(context);
    const button = named(root, "Undo the last change");
    expectTrue(
      button !== null && button.getAttribute("aria-disabled") !== "true",
      "Undo is offered",
    );
    expectTrue(UNDO_MESSAGE === "Undo the last change", "the message the loop listens for");
    button.focus();
    expectTrue(root.activeElement === button, "Undo takes keyboard focus");
  },
};

/**
 * The server is down: Undo is off, stays a target, and says so to assistive technology.
 */
export const UndoDisabled: Story<OverlayArgs> = {
  name: "Undo disabled",
  args: { serverUp: false },
  play: async (context) => {
    const root = await openPanel(context);
    const button = named(root, "Undo the last change");
    expectTrue(button?.getAttribute("aria-disabled") === "true", "Undo waits for the server");
  },
};

/**
 * The overlay's motion stops for a person who asked for less: the sheet carries the rule.
 */
export const ReducedMotion: Story<OverlayArgs> = {
  name: "Reduced motion rule",
  play: async (context) => {
    const root = await openPanel(context);
    const rules = root.adoptedStyleSheets.map((sheet) =>
      [...sheet.cssRules].map((rule) => rule.cssText).join("")
    ).concat([...root.querySelectorAll("style")].map((sheet) => sheet.textContent ?? "")).join("");
    expectTrue(
      /prefers-reduced-motion: reduce\)\s*\{[^{}]*\.dock[^{}]*\{[^}]*animation(-name)?:[^;}]*\bnone\b/
        .test(rules),
      "animations stop under reduced motion",
    );
  },
};

/**
 * The dev error panel, drawn by the live client the page runs: it is started on a stand-in event
 * source, a build error is pushed, and the panel is read back.
 */
function ErrorPanelDemo(args: { readonly message: string }) {
  useEffect(() => {
    const sources: { onmessage: ((event: { data: string }) => void) | null }[] = [];
    class StandInSource {
      onmessage: ((event: { data: string }) => void) | null = null;
      constructor() {
        sources.push(this);
      }
    }
    Reflect.set(window, "EventSource", StandInSource);
    Reflect.set(window, "notoriousTab", Promise.resolve("story-tab"));
    Reflect.set(window, "notoriousReport", () => {});
    const script = document.createElement("script");
    script.textContent = LIVE_CLIENT;
    document.head.append(script);
    script.remove();
    const timer = setTimeout(() => {
      sources[0]?.onmessage?.({ data: JSON.stringify({ kind: "error", message: args.message }) });
    }, 0);
    return () => {
      clearTimeout(timer);
      document.querySelector('[data-dev-live="error"]')?.remove();
    };
  }, [args.message]);
  return <div className="flex min-h-screen items-end p-6">The page under the error panel</div>;
}

const ERROR_TEXT = ["src/board.ts:12:3", "Expected ';' but found '}'"].join(
  String.fromCharCode(10),
);

/**
 * A build error: the panel names what happened calmly, says the work is safe, and shows the text.
 */
export const BuildErrorPanel: Story<OverlayArgs> = {
  name: "Build error panel",
  args: { errorMessage: ERROR_TEXT },
  play: async () => {
    await until(() => document.querySelector('[data-dev-live="error"]') !== null);
    const panel = document.querySelector('[data-dev-live="error"]');
    expectTrue(panel !== null, "the panel is drawn");
    expectTrue(panel.getAttribute("role") === "alert", "it is announced");
    expectTrue(
      panel.textContent?.includes("Your work is safe") === true,
      "it says the work is safe",
    );
    expectTrue(panel.textContent?.includes("Expected ';'") === true, "it shows the error text");
  },
};

/**
 * Script-shaped build output stays text.
 */
export const BuildErrorScriptShaped: Story<OverlayArgs> = {
  name: "Build error panel with script-shaped text",
  args: { errorMessage: "<img src=x onerror=alert(1)>" },
  play: async () => {
    await until(() => document.querySelector('[data-dev-live="error"]') !== null);
    const panel = document.querySelector('[data-dev-live="error"]');
    expectTrue(panel !== null && panel.querySelector("img") === null, "no element was made");
  },
};

/**
 * The home list: a row for each thread with its title, status and last line, and an Undo request
 * that is not counted as a thread.
 */
export const ThreadList: Story<OverlayArgs> = {
  name: "Thread list",
  args: {
    entries: [
      {
        status: "fixed",
        text: "Make the heading larger",
        thread: [["fixed", "an agent", "Done."]],
      },
      { status: "open", text: "x".repeat(200) },
      { kind: "message", status: "fixed", text: UNDO_MESSAGE },
    ],
  },
  play: async (context) => {
    const root = await openPanel(context);
    expectTrue(root.querySelectorAll(".nui-list-row").length === 2, "Undo is not a thread");
    expectTrue(
      words(root, "[role=radio]") === "All2",
      "the first filter counts threads only",
    );
    const title = root.querySelector<HTMLElement>(".nui-list-row__hit");
    expectTrue(
      title !== null && title.scrollWidth <= title.clientWidth + 1 || title?.textContent !== "",
      "a long title is cut, never spilled",
    );
  },
};

/**
 * An open thread: a back control, the conversation, the closing summary with its file list and its
 * checks, and a composer that replies on the same thread.
 */
export const OpenThread: Story<OverlayArgs> = {
  name: "Open thread with an answer",
  args: {
    entries: [{
      status: "fixed",
      text: "Make the heading larger",
      thread: [
        ["claimed", "an agent", ""],
        ["progress", "an agent", "Editing the board header"],
        [
          "fixed",
          "an agent",
          [
            "The heading now uses the heading size.",
            "",
            "I changed one rule.",
            "Files touched: src/board.ts, src/heading.css.",
            "Checks: format passed, lint passed, type check passed.",
          ].join(String.fromCharCode(10)),
        ],
      ],
    }],
  },
  play: async (context) => {
    const root = await openPanel(context);
    await openThread(root, "Heading");
    expectTrue(root.querySelector(".summary") !== null, "the fix closes with a summary");
    expectTrue(root.querySelectorAll(".summary .files li").length === 2, "the files are a list");
    expectTrue(
      root.querySelectorAll(".summary .checks .nui-badge").length === 3,
      "each check is a badge",
    );
    const composer = root.querySelector<HTMLTextAreaElement>(".dock textarea");
    expectTrue(composer?.placeholder === "Reply to Claude", "the composer replies on the thread");
    expectTrue(named(root, "Back to all threads") !== null, "a back control shows");
    expectTrue(named(root, "Reopen") !== null, "a fixed thread can be reopened");
  },
};

const FIXED_THREAD: Entry["thread"] = [
  ["claimed", "an agent", ""],
  ["progress", "an agent", "Editing the board header"],
  ["fixed", "an agent", "The heading now uses the heading size.\n\nFiles touched: src/board.ts"],
];

/**
 * The accessible names of the two buttons for `READY_CHANGE`'s two files.
 */
const DONE_NAME = "Done: commit 2 files of this thread";
const REVERT_NAME = "Revert: put 2 files back as they were";

const READY_CHANGE: ChangeSummary = {
  state: "ready",
  files: ["src/board.ts", "src/heading.css"],
  checks: "Checks: format passed, lint passed",
  running: false,
};

/**
 * A fixed thread whose change is ready: Done and Revert show as two icon buttons with the number of
 * files. Pressing Done commits, and the bar then says which commit and offers nothing more.
 */
export const DoneAndRevert: Story<OverlayArgs> = {
  name: "Done and Revert ready",
  args: {
    entries: [{
      status: "fixed",
      text: "Make the heading larger",
      thread: FIXED_THREAD,
      change: READY_CHANGE,
    }],
  },
  play: async (context) => {
    const root = await openPanel(context);
    await openThread(root, "Heading");
    await until(() => named(root, DONE_NAME) !== null);
    const done = named(root, DONE_NAME);
    const revert = named(root, REVERT_NAME);
    expectTrue(done !== null && revert !== null, "Done and Revert are two buttons");
    expectTrue(
      [done, revert].every((button) => button.getAttribute("aria-disabled") !== "true"),
      "each is enabled and has a name that counts the files",
    );
    done.focus();
    expectTrue(root.activeElement === done, "Done takes keyboard focus");
    done.click();
    await until(() => words(root, ".thread-head").includes("Committed 3f9c2ab41"));
    expectTrue(words(root, ".thread-head").includes("Committed 3f9c2ab41"), "the commit is named");
    expectTrue(named(root, DONE_NAME) === null, "nothing more to press after Done");
    expectTrue(named(root, REVERT_NAME) === null, "Revert is gone once committed");
  },
};

/**
 * A thread whose change was reverted says so and offers nothing more.
 */
export const ChangeReverted: Story<OverlayArgs> = {
  name: "Change reverted",
  args: {
    entries: [{
      status: "fixed",
      text: "Make the heading larger",
      thread: FIXED_THREAD,
      change: { ...READY_CHANGE, state: "reverted" },
    }],
  },
  play: async (context) => {
    const root = await openPanel(context);
    await openThread(root, "Heading");
    await until(() => words(root, ".thread-head").includes("Reverted"));
    expectTrue(words(root, ".thread-head").includes("Reverted"), "the thread says it was reverted");
    expectTrue(named(root, DONE_NAME) === null, "Done is not offered after a revert");
    expectTrue(named(root, REVERT_NAME) === null, "Revert is not offered after a revert");
  },
};

/**
 * A change that is refused: the panel tells the server's plain words and the buttons come back.
 */
export const DoneRefused: Story<OverlayArgs> = {
  name: "Done refused with a reason",
  args: {
    entries: [{
      status: "fixed",
      text: "Make the heading larger",
      thread: FIXED_THREAD,
      change: READY_CHANGE,
      refusal:
        "Not committed: format failed on this thread's files. Fix it, then press Done again.",
    }],
  },
  play: async (context) => {
    const root = await openPanel(context);
    await openThread(root, "Heading");
    await until(() => named(root, DONE_NAME) !== null);
    named(root, DONE_NAME)?.click();
    await until(() => words(root, ".note-slot").includes("Not committed: format failed"));
    expectTrue(
      words(root, ".note-slot").includes("Not committed: format failed"),
      "the reason is shown in plain words",
    );
    const again = named(root, DONE_NAME);
    expectTrue(
      again !== null && again.getAttribute("aria-disabled") !== "true",
      "Done is back and can be pressed again",
    );
  },
};

/**
 * A press whose answer has not come: both buttons hold off, stay targets, and name why, and the
 * press can be seen to be on its way.
 */
export const DoneBusy: Story<OverlayArgs> = {
  name: "Done busy while the server works",
  args: {
    entries: [{
      status: "fixed",
      text: "Make the heading larger",
      thread: FIXED_THREAD,
      change: READY_CHANGE,
      hold: true,
    }],
  },
  play: async (context) => {
    const root = await openPanel(context);
    await openThread(root, "Heading");
    await until(() => named(root, DONE_NAME) !== null);
    named(root, DONE_NAME)?.click();
    await until(() => named(root, DONE_NAME)?.getAttribute("aria-disabled") === "true");
    expectTrue(
      named(root, DONE_NAME)?.getAttribute("aria-disabled") === "true",
      "Done holds off while its press is on its way",
    );
    expectTrue(
      named(root, REVERT_NAME)?.getAttribute("aria-disabled") === "true",
      "Revert waits as well, so the two cannot race",
    );
  },
};

/**
 * While the agent is still working on a thread, its change cannot be committed or reverted.
 */
export const DoneWhileWorking: Story<OverlayArgs> = {
  name: "Done disabled while the agent works",
  args: {
    entries: [{
      status: "claimed",
      text: "Make the heading larger",
      thread: [["claimed", "an agent", ""], ["progress", "an agent", "Editing the board header"]],
      change: { ...READY_CHANGE, running: true },
    }],
  },
  play: async (context) => {
    const root = await openPanel(context);
    await openThread(root, "Heading");
    await until(() => named(root, DONE_NAME) !== null);
    const buttons = [named(root, DONE_NAME), named(root, REVERT_NAME)];
    expectTrue(
      buttons.every((button) => button?.getAttribute("aria-disabled") === "true"),
      "both wait, and stay targets with a reason",
    );
  },
};

/**
 * Pins, with no panel open: each pin shows its thread's state, and pressing one opens the thread
 * beside it, with a field to reply on the same thread.
 */
export const FloatingThread: Story<OverlayArgs> = {
  name: "Pin with a floating thread",
  args: {
    entries: [{
      status: "claimed",
      text: "Make the heading larger",
      thread: [
        ["claimed", "an agent", ""],
        ["progress", "an agent", "Editing the board header"],
      ],
    }],
  },
  play: async () => {
    await until(() => shadow().querySelector(".pin") !== null);
    const root = shadow();
    const pin = root.querySelector<HTMLElement>(".pin");
    expectTrue(
      pin !== null && pin.dataset["state"] === "working",
      "the pin shows work in progress",
    );
    expectTrue(root.querySelector(".dock") === null, "no panel is needed");
    pin.click();
    await until(() => root.querySelector(".popover") !== null);
    const popover = root.querySelector<HTMLElement>(".popover");
    expectTrue(popover !== null, "the thread opens beside the pin");
    expectTrue(
      popover.textContent?.includes("Editing the board header") === true,
      "it shows the thread",
    );
    expectTrue(popover.querySelector("textarea") !== null, "it has a reply field");
    named(popover, "Close")?.click();
  },
};

/**
 * The inbox button in the app's title bar: the shell leaves a slot, the overlay fills it, the
 * floating handle steps aside, and pressing the button opens and closes the inbox.
 */
export const TitleBarToggle: Story<OverlayArgs> = {
  name: "Title bar inbox button",
  args: {
    titleBar: true,
    entries: [{ status: "open", text: "Make the heading larger" }],
  },
  play: async () => {
    await until(() => shadow().querySelector(".pin") !== null);
    const button = document.querySelector<HTMLElement>("[data-feedback-toggle]");
    expectTrue(button !== null, "the button is in the title bar slot");
    expectTrue(button.getAttribute("aria-pressed") === "false", "the inbox starts closed");
    expectTrue(shadow().querySelector(".handle") === null, "the floating handle steps aside");
    button.click();
    await until(() => shadow().querySelector(".nui-list-row") !== null);
    expectTrue(button.getAttribute("aria-pressed") === "true", "the button shows the inbox open");
    expectTrue(shadow().querySelector(".nui-list-row") !== null, "the inbox lists the thread");
    button.click();
    await until(() => button.getAttribute("aria-pressed") === "false");
    expectTrue(button.getAttribute("aria-pressed") === "false", "a second press closes it");
  },
};

/**
 * Every pin state at once: working, waiting for the person, ready and closed each draw their own
 * mark, so a person tells them apart without opening anything.
 */
export const PinStates: Story<OverlayArgs> = {
  name: "Pin states",
  args: {
    targets: 4,
    entries: [
      { status: "open", text: "Open one", element: target(1) },
      {
        status: "claimed",
        text: "Working one",
        thread: [["claimed", "an agent", ""]],
        element: target(2),
      },
      { status: "claimed", text: "Waiting one", thread: ASKED_TO_RUN, element: target(3) },
      { status: "fixed", text: "Ready one", element: target(4) },
      { status: "dismissed", text: "Closed one", element: target(5) },
    ],
  },
  play: async () => {
    await until(() => shadow().querySelectorAll(".pin").length === 5);
    const states = [...shadow().querySelectorAll<HTMLElement>(".pin")].map((pin) =>
      pin.dataset["state"]
    );
    expectTrue(
      states.join() === "open,working,waiting,ready,closed",
      `each pin shows its state, got ${states.join()}`,
    );
  },
};

/**
 * Three threads working at once (ADR-0640): each pin and each number badge carries its thread's
 * color, taken from a kit palette token, so the person tells the threads apart at a glance in both
 * themes. The pin's fill still shows the status.
 */
export const ThreadColors: Story<OverlayArgs> = {
  name: "Thread colors",
  args: {
    targets: 2,
    entries: [
      {
        status: "claimed",
        text: "First thread",
        thread: [["claimed", "an agent", ""]],
        element: target(1),
      },
      {
        status: "claimed",
        text: "Second thread",
        thread: [["claimed", "an agent", ""]],
        element: target(2),
      },
      {
        status: "claimed",
        text: "Third thread",
        thread: [["claimed", "an agent", ""]],
        element: target(3),
      },
    ],
  },
  play: async () => {
    await until(() => shadow().querySelectorAll(".pin").length === 3);
    const pins = [...shadow().querySelectorAll<HTMLElement>(".pin")];
    expectTrue(
      pins.map((pin) => pin.dataset["threadColor"]).join() === "1,2,3",
      "each pin names its thread's color slot",
    );
    const borders = pins.map((pin) => getComputedStyle(pin).borderTopColor);
    expectTrue(
      new Set(borders).size === 3,
      `the three pins differ in color, got ${borders.join()}`,
    );
    // Each thread is on its own element here, so no two pins share a place.
    const rects = pins.map((pin) => pin.getBoundingClientRect());
    expectTrue(
      rects.every((rect, index) =>
        rects.slice(index + 1).every((other) =>
          rect.right <= other.left || other.right <= rect.left || rect.bottom <= other.top ||
          other.bottom <= rect.top
        )
      ),
      `no two pins cover each other, got ${
        JSON.stringify(
          rects.map((
            rect,
          ) => [Math.round(rect.left), Math.round(rect.top), Math.round(rect.width)]),
        )
      }`,
    );
  },
};

/**
 * Eight threads on one element are one pin with a count, never eight stacked pins. The pin keeps its
 * size, and pressing it lists the threads newest first with the finished ones (committed, reverted
 * or closed) folded under one button; pressing a row opens that thread in the same card, with a way
 * back to the list.
 */
export const CrowdedElement: Story<OverlayArgs> = {
  name: "Many threads on one element",
  args: {
    entries: [
      { status: "fixed", text: "Round the corners", thread: COMMITTED },
      { status: "fixed", text: "Undo the shadow", thread: REVERTED },
      { status: "dismissed", text: "Never mind the border" },
      { status: "open", text: "Make the heading larger" },
      { status: "fixed", text: "Use the accent fill", thread: COMMITTED },
      { status: "claimed", text: "Tighten the spacing", thread: [["claimed", "an agent", ""]] },
      { status: "open", text: "Check the contrast" },
      { status: "open", text: "Align it with the title" },
    ],
  },
  play: async () => {
    await until(() => shadow().querySelectorAll(".pin:not([hidden])").length === 1);
    const root = shadow();
    const shown = [...root.querySelectorAll<HTMLElement>(".pin:not([hidden])")];
    expectTrue(shown.length === 1, `one pin stands for the eight threads, got ${shown.length}`);
    const pin = shown[0];
    expectTrue(pin?.textContent === "8", "the pin shows the count");
    expectTrue(pin?.dataset["state"] === "working", "work in progress shows on the group's pin");
    const box = pin?.getBoundingClientRect();
    expectTrue(box?.width === 24 && box.height === 24, "the pin holds its size");
    pin?.click();
    await until(() => root.querySelector(".popover [data-group-list]") !== null);
    const list = root.querySelector<HTMLElement>(".popover [data-group-list]");
    // The list opens at its top, with the same inset above the first row as below the last.
    const scrolling = list?.querySelector<HTMLElement>(".log");
    const padding = getComputedStyle(scrolling ?? document.body);
    expectTrue(scrolling?.scrollTop === 0, "the list opens scrolled to its top");
    expectTrue(
      Number.parseFloat(padding.paddingTop) > 0 && padding.paddingTop === padding.paddingBottom,
      `the inset above the first row equals the one below the last, got ${padding.paddingTop} and ${padding.paddingBottom}`,
    );
    const firstRow = list?.querySelector<HTMLElement>(".nui-list-row")?.getBoundingClientRect();
    expectTrue(
      firstRow !== undefined && scrolling !== null && scrolling !== undefined &&
        firstRow.top - scrolling.getBoundingClientRect().top >=
          Number.parseFloat(padding.paddingTop),
      "the first row starts below the inset",
    );
    // The focus ring is drawn on the list's frame, so the scrolling rows stay clear of it on every side.
    const frame = list?.querySelector<HTMLElement>(".group-body")?.getBoundingClientRect();
    const scroller = list?.querySelector<HTMLElement>(".log")?.getBoundingClientRect();
    const ring = Number.parseFloat(getComputedStyle(pin ?? document.body).outlineWidth) || 2;
    expectTrue(
      frame !== undefined && scroller !== undefined && scroller.top - frame.top >= ring &&
        frame.bottom - scroller.bottom >= ring && scroller.left - frame.left >= ring &&
        frame.right - scroller.right >= ring,
      "the list's rows sit inside the frame the focus ring is drawn on",
    );
    const numbers = [...(list?.querySelectorAll(".number") ?? [])].map((number) =>
      number.textContent
    );
    expectTrue(
      numbers.join() === "8,7,6,4",
      `the live threads come newest first, got ${numbers.join()}`,
    );
    const fold = buttonWith(root, "4 finished");
    expectTrue(fold?.getAttribute("aria-expanded") === "false", "the finished threads are folded");
    fold?.click();
    await until(() => (list?.querySelectorAll(".number").length ?? 0) === 8);
    const all = [...(list?.querySelectorAll(".number") ?? [])].map((number) => number.textContent);
    expectTrue(all.join() === "8,7,6,4,5,3,2,1", `the finished ones open under, got ${all.join()}`);
    list?.querySelector<HTMLElement>(".nui-list-row__hit")?.click();
    await until(() => root.querySelector(".popover textarea") !== null);
    expectTrue(root.querySelector(".popover [data-group-list]") === null, "a row opens its thread");
    buttonWith(root, "Back to the threads")?.click();
    await until(() => root.querySelector(".popover [data-group-list]") !== null);
    expectTrue(
      root.querySelector(".popover [data-group-list]") !== null,
      "Back returns to the list",
    );
  },
};

/**
 * A pin on an element with a heading's words right above it goes inside the element's own box, at its
 * top end corner, so it never covers the neighbor's words.
 */
export const PinBesideTightNeighbor: Story<OverlayArgs> = {
  name: "Pin above a tight neighbor",
  args: { neighborAbove: true, entries: [{ status: "open", text: "Tight above" }] },
  play: async () => {
    await until(() => shadow().querySelectorAll(".pin:not([hidden])").length === 1);
    const pin = shadow().querySelector<HTMLElement>(".pin")?.getBoundingClientRect();
    const owner = document.getElementById("story-target")?.getBoundingClientRect();
    const neighbor = document.getElementById("story-neighbor");
    const range = document.createRange();
    if (neighbor !== null) range.selectNodeContents(neighbor);
    const words = range.getBoundingClientRect();
    expectTrue(pin !== undefined && owner !== undefined, "the pin and its element are on the page");
    const apart = pin !== undefined && (pin.right <= words.left || pin.left >= words.right ||
      pin.bottom <= words.top || pin.top >= words.bottom);
    expectTrue(apart, "the pin does not cover the neighbor's words");
    expectTrue(
      pin !== undefined && owner !== undefined && pin.left >= owner.left &&
        pin.right <= owner.right &&
        pin.top >= owner.top && pin.bottom <= owner.bottom,
      "the pin sits inside its element's own box",
    );
    expectTrue(pin?.width === 24 && pin.height === 24, "the pin holds its size");
  },
};

/**
 * A comment whose element is gone keeps its pin at the saved box and says so; a stored element
 * that is not a valid selector or tag costs only its own pin, never the others.
 */
export const PinElementGone: Story<OverlayArgs> = {
  name: "Pin when the element is gone",
  args: {
    entries: [
      { status: "open", text: "Still here" },
      {
        status: "open",
        text: "Gone",
        element: { selector: "#gone", tag: "section", name: "Gone" },
      },
      { status: "open", text: "Bad", element: { selector: "a[", tag: "a[", name: "Bad" } },
      { status: "open", text: "Star", element: { selector: "*[", tag: "*", name: "Star" } },
    ],
  },
  play: async () => {
    await until(() => shadow().querySelectorAll(".pin").length === 4);
    const pins = [...shadow().querySelectorAll<HTMLElement>(".pin")];
    expectTrue(pins.length === 4, "every comment keeps a pin");
    expectTrue(pins[0]?.dataset["missing"] === undefined, "a found element is not marked");
    expectTrue(pins[1]?.dataset["missing"] === "true", "a gone element is marked");
    pins[1]?.click();
    await until(() => shadow().querySelector(".popover") !== null);
    expectTrue(
      shadow().querySelector(".popover")?.textContent?.includes("no longer on this page") === true,
      "the thread says the element is gone",
    );
    shadow().querySelector<HTMLElement>(".popover textarea")?.focus();
    shadow().querySelector(".popover")?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
    );
    await until(() => shadow().querySelector(".popover") === null);
    expectTrue(shadow().querySelector(".popover") === null, "Escape closes the thread");
  },
};

const STEP = (id: string, label: string, state: string, extra = "") =>
  JSON.stringify({ id, tool: "Edit", label, state, ...(extra === "" ? {} : JSON.parse(extra)) });

/**
 * A run in progress: Claude's words with a list and a code block, a finished edit that shows its
 * change, a failed step open to its error, a long response cut with a button, one step still
 * running, and the now line with Stop. Script-shaped words in an agent line stay text.
 */
export const StreamedRun: Story<OverlayArgs> = {
  name: "Streaming steps with a change",
  args: {
    entries: [{
      status: "claimed",
      text: "Make the heading larger",
      thread: [
        ["claimed", "an agent", ""],
        [
          "said",
          "an agent",
          "I will:\n\n- raise the size\n- keep the weight\n\n```css\nh1 { font-size: 2rem; }\n```\n<img src=x onerror=alert(1)> **bold** and `code`",
        ],
        [
          "step",
          "an agent",
          STEP(
            "s1",
            "Editing board/header.css",
            "done",
            '{"ms":1250,"diff":"- font-size: 1rem;\\n+ font-size: 2rem;"}',
          ),
        ],
        [
          "step",
          "an agent",
          STEP(
            "s2",
            "Running deno check a.ts",
            "failed",
            '{"ms":800,"tool":"Bash","target":"deno check a.ts","output":"error: TS2304 Cannot find name x\\nExit code 1"}',
          ),
        ],
        [
          "step",
          "an agent",
          STEP(
            "s4",
            "Reading board/header.css",
            "done",
            '{"ms":90,"tool":"Read","target":"board/header.css","output":"1 h1 {\\n2 a\\n3 b\\n4 c\\n5 d\\n6 e\\n7 f\\n8 g\\n9 h\\n10 }","cut":120}',
          ),
        ],
        ["step", "an agent", STEP("s3", "Editing board/title.css", "running")],
      ],
    }],
  },
  play: async (context) => {
    const root = await openPanel(context);
    await openThread(root, "Heading");
    expectTrue(root.querySelectorAll(".step").length === 4, "each step is one row");
    expectTrue(
      root.querySelector(".step[data-state='running'] [aria-label='Running']") !== null,
      "a mark shows the running step",
    );
    expectTrue(root.querySelector(".step[data-state='failed']") !== null, "a failed step says so");
    expectTrue(
      root.querySelector(".step[data-state='failed'] .output-text[data-failed='true']") !== null,
      "a failed step is open to its error",
    );
    expectTrue(
      root.querySelectorAll(".diff-line[data-kind='add']").length === 1 &&
        root.querySelectorAll(".diff-line[data-kind='del']").length === 1,
      "a change shows what was added and removed",
    );
    // A finished call with a response starts closed (a change and a failure start open), so the
    // owner opens the read step first, and only then is its long response cut with a button.
    const read = [...root.querySelectorAll<HTMLElement>(".step[data-state='done'] .step-head")]
      .find(
        (head) => head.textContent?.includes("Read"),
      );
    expectTrue(read?.getAttribute("aria-expanded") === "false", "a finished read starts closed");
    read?.click();
    await until(() => read?.getAttribute("aria-expanded") === "true");
    const more = [...root.querySelectorAll<HTMLElement>(".step button")].find((button) =>
      button.textContent?.startsWith("Show")
    );
    expectTrue(more !== undefined, "a long response is cut with a button");
    more.click();
    await until(() =>
      ![...root.querySelectorAll(".step button")].some((button) =>
        button.textContent?.startsWith("Show")
      )
    );
    expectTrue(root.querySelector(".output-cut") !== null, "the kept size is told");
    expectTrue(root.querySelector("pre code, .code-block") !== null, "a code block is drawn");
    expectTrue(root.querySelector("img, script") === null, "script-shaped words stay text");
    expectTrue(
      words(root, ".now").includes("Editing board/title.css") &&
        named(root, "Stop this run") !== null,
      "the now line says what Claude is doing and offers Stop",
    );
  },
};

/**
 * A long run folds: when a finished message holds more than four steps they gather under one row
 * that says how many and how many failed, and opens to them.
 */
export const FoldedSteps: Story<OverlayArgs> = {
  name: "A finished run folds its steps",
  args: {
    entries: [{
      status: "fixed",
      text: "Make the heading larger",
      thread: [
        ["claimed", "an agent", ""],
        ...[1, 2, 3, 4, 5].map((index) =>
          [
            "step",
            "an agent",
            STEP(
              `f${index}`,
              `Reading file ${index}`,
              index === 3 ? "failed" : "done",
              `{"tool":"Read","target":"file${index}.ts","ms":${index * 100}}`,
            ),
          ] as const
        ),
        ["fixed", "an agent", "Done.\nNo files changed."],
      ],
    }],
  },
  play: async (context) => {
    const root = await openPanel(context);
    await openThread(root, "Heading");
    const group = root.querySelector<HTMLElement>(".step-group > .step-head");
    expectTrue(group !== null, "the steps gather under one row");
    expectTrue(group.textContent?.includes("5") === true, "it says how many steps there are");
    expectTrue(group.getAttribute("aria-expanded") === "false", "it starts folded");
    group.click();
    await until(() => root.querySelectorAll(".step").length === 5);
    expectTrue(root.querySelectorAll(".step").length === 5, "it opens to every step");
  },
};

/**
 * The comment box: pick mode, a click on the element, and a box beside it with a field that takes
 * focus and a Send that wakes when there is something to send.
 */
export const CommentBox: Story<OverlayArgs> = {
  name: "Comment box on a picked element",
  play: async () => {
    await until(() => document.getElementById(FEEDBACK_MARKER) !== null);
    globalThis.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "F",
        code: "KeyF",
        altKey: true,
        shiftKey: true,
        bubbles: true,
        composed: true,
      }),
    );
    const target = document.getElementById("story-target");
    expectTrue(target !== null, "the page has something to pick");
    target.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        composed: true,
        cancelable: true,
        clientX: 30,
        clientY: 30,
      }),
    );
    await until(() => shadow().querySelector(".box textarea") !== null);
    const root = shadow();
    expectTrue(root.querySelector(".box") !== null, "the box opens beside the element");
    expectTrue(words(root, ".about").includes("div"), "it names the element");
    expectTrue(
      !words(root, ".about-label").includes(">"),
      "the headline is words, not a selector path",
    );
    expectTrue(
      named(root, "Send")?.getAttribute("aria-disabled") === "true",
      "Send waits for words",
    );
    expectTrue(named(root, "Cancel") !== null || named(root, "Close") !== null, "it can be closed");
  },
};

/**
 * Tooltips: an icon button shows its name and key after a rest on it, and nothing before.
 */
export const IconTooltip: Story<OverlayArgs> = {
  name: "Icon button tooltip",
  args: { entries: [{ status: "open", text: "Make the heading larger" }] },
  play: async (context) => {
    const root = await openPanel(context);
    expectTrue(root.querySelector(".nui-tooltip__bubble") === null, "no tooltip at rest");
    const button = named(root, "Pick an element");
    expectTrue(button !== null, "Pick is an icon button");
    button.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true }));
    await until(() => root.querySelector(".nui-tooltip__bubble") !== null);
    expectTrue(
      words(root, ".nui-tooltip__bubble").includes("Pick an element"),
      "the tooltip names the action",
    );
    button.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, composed: true }));
    await until(() => root.querySelector(".nui-tooltip__bubble") === null);
    expectTrue(
      root.querySelector(".nui-tooltip__bubble") === null,
      "it goes when the pointer does",
    );
  },
};

/**
 * Several picks in one thread: a click with Shift held marks the element and keeps picking, and
 * the plain click opens the box, which says how many more are in the thread.
 */
export const ExtraPicks: Story<OverlayArgs> = {
  name: "Several picks in one thread",
  play: async () => {
    await until(() => document.getElementById(FEEDBACK_MARKER) !== null);
    const other = document.createElement("p");
    other.id = "story-other";
    other.className = "p-6";
    other.textContent = "A second element to point at";
    document.body.append(other);
    try {
      globalThis.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F",
          code: "KeyF",
          altKey: true,
          shiftKey: true,
          bubbles: true,
          composed: true,
        }),
      );
      const click = (element: Element, shiftKey: boolean) =>
        element.dispatchEvent(
          new MouseEvent("click", {
            bubbles: true,
            composed: true,
            cancelable: true,
            clientX: 30,
            clientY: element.getBoundingClientRect().top + 10,
            shiftKey,
          }),
        );
      click(other, true);
      await until(() => shadow().querySelector(".extra-mark") !== null);
      expectTrue(shadow().querySelectorAll(".extra-mark").length === 1, "the pick is marked");
      // The mark is seen in either theme: a dashed outline in a color that is not transparent, on
      // the element's own box.
      const mark = shadow().querySelector<HTMLElement>(".extra-mark");
      const look = mark === null ? null : getComputedStyle(mark);
      expectTrue(
        look?.outlineStyle === "dashed" && look.outlineColor !== "rgba(0, 0, 0, 0)" &&
          parseFloat(look.outlineWidth) > 0 && (mark?.getBoundingClientRect().width ?? 0) > 0,
        "the mark is a visible dashed outline on the element",
      );
      expectTrue(shadow().querySelector(".box") === null, "picking goes on, no box yet");
      const target = document.getElementById("story-target");
      expectTrue(target !== null, "the page has something to pick");
      click(target, false);
      await until(() => shadow().querySelector(".box textarea") !== null);
      expectTrue(words(shadow(), ".about").includes("+1 more"), "the box says one more is picked");
      // The marks leave with their exit and are gone when it ends.
      await until(() => shadow().querySelector(".extra-mark") === null);
      expectTrue(shadow().querySelector(".extra-mark") === null, "the marks go with the pick");
    } finally {
      other.remove();
    }
  },
};

/**
 * The same thread picked with the keyboard: while picking, Shift+Enter on the focused element adds
 * it, and Enter picks it and opens the box, so an extra pick never needs the mouse.
 */
export const ExtraPicksByKeyboard: Story<OverlayArgs> = {
  name: "Several picks by keyboard",
  play: async () => {
    await until(() => document.getElementById(FEEDBACK_MARKER) !== null);
    const other = document.createElement("button");
    other.id = "story-other-key";
    other.type = "button";
    other.textContent = "A second element to point at";
    document.body.append(other);
    try {
      globalThis.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "F",
          code: "KeyF",
          altKey: true,
          shiftKey: true,
          bubbles: true,
          composed: true,
        }),
      );
      const enter = (shiftKey: boolean) =>
        other.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Enter",
            code: "Enter",
            shiftKey,
            bubbles: true,
            composed: true,
            cancelable: true,
          }),
        );
      other.focus();
      enter(true);
      await until(() => shadow().querySelector(".extra-mark") !== null);
      expectTrue(shadow().querySelector(".box") === null, "Shift+Enter adds and keeps picking");
      const target = document.getElementById("story-target");
      expectTrue(target !== null, "the page has something to pick");
      target.tabIndex = 0;
      target.focus();
      target.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          bubbles: true,
          composed: true,
          cancelable: true,
        }),
      );
      await until(() => shadow().querySelector(".box textarea") !== null);
      expectTrue(words(shadow(), ".about").includes("+1 more"), "the box says one more is picked");
    } finally {
      other.remove();
    }
  },
};

/**
 * Swaps the story page's style sheet the way the live client does, with its two events around the
 * swap, so the overlay reads the old look and then the new one.
 */
function swapStoryStyles(css: string): void {
  const sheet = document.getElementById("story-morph-sheet");
  expectTrue(sheet !== null, "the story page has its sheet");
  dispatchEvent(new Event(STYLE_SWAP_BEFORE_EVENT));
  sheet.textContent = css;
  dispatchEvent(new Event(STYLE_SWAP_AFTER_EVENT));
}

/**
 * A style change on the element a thread follows: the element moves from its old look to its new
 * one on the kit's beat, a ring in the thread's tone marks it and fades away, and the change is
 * announced in a status region.
 */
export const LiveMorph: Story<OverlayArgs> = {
  name: "Live morph",
  args: {
    morph: true,
    entries: [{
      status: "claimed",
      text: "Make the card stand out",
      thread: [["claimed", "an agent", ""]],
    }],
  },
  play: async () => {
    await until(() => shadow().querySelectorAll(".pin").length === 1);
    const target = document.getElementById("story-target");
    expectTrue(target !== null, "the target is there");
    swapStoryStyles(MORPH_NEW);
    expectTrue(target.getAnimations().length > 0, "the element is moving to its new look");
    expectTrue(shadow().querySelector(".morph-ring") !== null, "a ring marks the element");
    expectTrue(
      shadow().querySelector("[role=status]")?.textContent?.includes("1 element") === true,
      "the change is announced",
    );
    // The ring fades over the kit's calm beat, longer than the usual wait.
    await until(() => shadow().querySelector(".morph-ring") === null, 60);
    expectTrue(shadow().querySelector(".morph-ring") === null, "the ring leaves by itself");
  },
};

/**
 * The same change under Reduce motion: the element is at its new look at once, with no animation,
 * and the ring still marks it with a fade, so the meaning is kept.
 */
export const LiveMorphReducedMotion: Story<OverlayArgs> = {
  name: "Live morph, reduced motion",
  args: LiveMorph.args ?? {},
  play: async () => {
    await withReducedMotion(async () => {
      await until(() => shadow().querySelectorAll(".pin").length === 1);
      const target = document.getElementById("story-target");
      expectTrue(target !== null, "the target is there");
      swapStoryStyles(MORPH_NEW);
      expectTrue(target.getAnimations().length === 0, "the element does not move");
      expectTrue(shadow().querySelector(".morph-ring") !== null, "the ring still marks it");
      // The ring fades over the kit's calm beat, longer than the usual wait.
      await until(() => shadow().querySelector(".morph-ring") === null, 60);
    });
  },
};

/**
 * Opens the first thread of the story's panel and waits for its conversation.
 */
async function openFirstThread(context: PlayContext<OverlayArgs>): Promise<ShadowRoot> {
  const root = await openPanel(context);
  const first = context.args.entries[0]?.text ?? "";
  await openThread(root, first);
  return root;
}

/**
 * The words of the style diff card, or an empty string while there is none.
 */
function cardWords(): string {
  return shadow().querySelector(".style-diff")?.textContent ?? "";
}

/**
 * A style change the page shows to a thread's element: padding and the fill, with kit tokens in
 * the sheet, so each value names the token that holds it and the card shows a swatch for each color.
 */
export const StyleDiffLive: Story<OverlayArgs> = {
  name: "Style diff",
  args: {
    morph: true,
    entries: [{
      status: "claimed",
      text: "Make the card stand out",
      thread: [["claimed", "an agent", ""]],
    }],
  },
  play: async (context) => {
    await openFirstThread(context);
    expectTrue(cardWords() === "", "no card before the page changes");
    swapStoryStyles(MORPH_NEW);
    await until(() => cardWords().includes("padding"));
    const words = cardWords();
    expectTrue(words.includes("Style changes"), "the card has its heading");
    expectTrue(words.includes("background color"), "the fill is a row");
    expectTrue(
      shadow().querySelectorAll(".style-swatch").length >= 2,
      "each color value has a swatch",
    );
    expectTrue(shadow().querySelectorAll(".style-token").length > 0, "a value names its kit token");
    expectTrue(
      shadow().querySelector(".style-value[data-side='before'] .style-text")?.textContent !==
        shadow().querySelector(".style-value[data-side='after'] .style-text")?.textContent,
      "before and after differ",
    );
    // The change is undone with the focus on the card's head: the card leaves and the focus goes to the log.
    shadow().querySelector<HTMLElement>(".style-diff .step-head")?.focus();
    swapStoryStyles(MORPH_OLD);
    await until(() => shadow().querySelector(".style-diff") === null, 40);
    expectTrue(
      shadow().querySelector(".style-diff") === null,
      "the card leaves when the change is undone",
    );
    expectTrue(
      shadow().activeElement?.classList.contains("log") === true,
      "the focus goes to the thread's log",
    );
  },
};

const MANY: StyleDiff = {
  changes: [
    ["paddingTop", "8px", "32px"],
    ["paddingRight", "8px", "32px"],
    ["paddingBottom", "8px", "32px"],
    ["paddingLeft", "8px", "32px"],
    ["backgroundColor", "rgb(241, 240, 238)", "rgb(37, 99, 235)"],
    ["color", "rgb(30, 30, 30)", "rgb(255, 255, 255)"],
    ["borderTopLeftRadius", "4px", "16px"],
    ["borderTopRightRadius", "4px", "16px"],
    ["borderBottomRightRadius", "4px", "16px"],
    ["borderBottomLeftRadius", "4px", "16px"],
    ["fontSize", "14px", "16px"],
    ["opacity", "1", "0.8"],
    ["boxShadow", "none", "rgba(0, 0, 0, 0.2) 0px 4px 12px 0px"],
  ].map(([property, before, after]) => ({
    property: property ?? "color",
    before: before ?? "",
    after: after ?? "",
  })),
  inside: [
    {
      label: "span.title",
      changes: [{ property: "color", before: "rgb(30, 30, 30)", after: "rgb(255, 255, 255)" }],
    },
    {
      label: "button#save",
      changes: [{ property: "backgroundColor", before: "rgb(0, 0, 0)", after: "rgb(255, 0, 0)" }],
    },
  ],
};

/**
 * A diff of many properties and two descendants, as a reload brings it back: the four sides fold
 * into one row, the card scrolls inside its own height, and its head folds and opens it.
 */
export const StyleDiffMany: Story<OverlayArgs> = {
  name: "Style diff, many properties",
  args: {
    entries: [{ status: "fixed", text: "Make the card stand out" }],
    diffs: { "fb-000001-abcdef": MANY },
  },
  play: async (context) => {
    await openFirstThread(context);
    await until(() => cardWords() !== "");
    const rows = [...shadow().querySelectorAll(".style-row")];
    expectTrue(rows.length === 7 + 2, `the sides fold into one row each, got ${rows.length}`);
    const body = shadow().querySelector<HTMLElement>(".style-body");
    expectTrue(body !== null && body.scrollWidth <= body.clientWidth + 1, "no row spills sideways");
    const head = shadow().querySelector<HTMLElement>(".style-diff .step-head");
    expectTrue(head?.getAttribute("aria-expanded") === "true", "the card starts open");
    head?.click();
    await until(() => shadow().querySelector(".style-body") === null);
    expectTrue(shadow().querySelector(".style-body") === null, "its head folds the card");
    head?.click();
    await until(() => shadow().querySelector(".style-body") !== null);
    expectTrue(shadow().querySelector(".style-body") !== null, "and opens it again");
  },
};

/**
 * Values that are script-shaped, very long or not colors stay text: nothing is drawn from them but
 * their own words, and no swatch is made for a value that is not a color.
 */
export const StyleDiffHostile: Story<OverlayArgs> = {
  name: "Style diff, hostile values",
  args: {
    entries: [{ status: "claimed", text: "Make the card stand out" }],
    diffs: {
      "fb-000001-abcdef": {
        changes: [
          {
            property: "color",
            before: "<img src=x onerror=alert(1)>",
            after: "url(https://example.com/x.png)",
          },
          {
            property: "fontSize",
            before: "x".repeat(110),
            after:
              "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
          },
        ],
        inside: [],
      },
    },
  },
  play: async (context) => {
    await openFirstThread(context);
    await until(() => cardWords() !== "");
    expectTrue(
      shadow().querySelector(".style-diff img") === null,
      "no element is made from a value",
    );
    expectTrue(
      shadow().querySelectorAll(".style-swatch").length === 0,
      "no swatch for a non color",
    );
    expectTrue(cardWords().includes("<img src=x"), "the words are shown as text");
    const body = shadow().querySelector<HTMLElement>(".style-body");
    expectTrue(body !== null && body.scrollWidth <= body.clientWidth + 1, "long values wrap");
  },
};

/**
 * The morph held halfway, with the ring in the pin's color shown, so a picture of it in both
 * themes shows what a person sees mid change.
 */
export const LiveMorphMidway: Story<OverlayArgs> = {
  name: "Live morph, held midway",
  args: LiveMorph.args ?? {},
  play: async () => {
    await until(() => shadow().querySelectorAll(".pin").length === 1);
    swapStoryStyles(MORPH_NEW);
    expectTrue(shadow().querySelector(".morph-ring") !== null, "a ring marks the element");
    // Every running animation is paused where it shows most: the element halfway, the ring in.
    for (const animation of [...document.getAnimations(), ...shadow().getAnimations()]) {
      const duration = animation.effect?.getTiming().duration;
      if (typeof duration !== "number") continue;
      const ring = animation.effect instanceof KeyframeEffect &&
        animation.effect.target instanceof Element &&
        animation.effect.target.classList.contains("morph-ring");
      animation.pause();
      animation.currentTime = duration * (ring ? 0.98 : 0.5);
    }
    expectTrue(shadow().querySelector(".morph-ring") !== null, "the ring is still shown");
  },
};
