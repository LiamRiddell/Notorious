/// <reference lib="dom" />
/**
 * @module
 * The design view of the feedback panel (ADR-0639, ADR-0646), drawn on a stand-in transport that
 * plays the server and the dev loop: the brief, the agent at work (skeleton rows in the final layout),
 * a round (option rows with thumbnails, the original and a variation shown), the pick being written,
 * the result, a refusal, an empty reply, an element that left the page, and long words. The view is
 * drawn with the kit's own components and tokens, so each story runs in both themes
 * (storybook/scripts/interactionTests.ts). The overlay is a development tool and never part of the
 * app; these stories keep the view's look and keys honest.
 */
import { Nui } from "@notorious/ui/kit";
import { useEffect } from "react";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { FEEDBACK_MARKER } from "../marker.ts";
import type { FeedbackTransport, Outcome } from "../overlay/client.ts";
import { FeedbackOverlay } from "../overlay/ui.ts";
import type { FeedbackView } from "../schema.ts";
import { foldVariations, variationSetOf } from "../variationFold.ts";
import { NO_VARIATIONS_WORDS, placeholderRationale, RATIONALE_WORDS } from "../variations.ts";
import { type VariationSet } from "../variationSet.ts";

/**
 * What a story is given: where the request stands, and whether the variations hold long words.
 */
interface CardArgs {
  readonly phase: "generating" | "ready" | "refused" | "picked" | "applied";
  readonly longWords?: boolean;
  /** The target leaves the page before the round arrives. */
  readonly detached?: boolean;
  /** The round carries a note about a variation the checks left out. */
  readonly partlyRefused?: boolean;
  /** A refused round where the agent said why it proposed nothing. */
  readonly explained?: boolean;
  /**
   * A round still being streamed: two rows are in (the second with its rationale still to come)
   * and the third is on its way; "failed" is the same round after the reply broke off.
   */
  readonly streaming?: "arriving" | "failed";
  /** The picked element is the board's canvas, which has no picture to show in a row. */
  readonly canvas?: boolean;
}

const ID = "fb-000001-abcdef";
const TOKENS = new Set([
  "--primary",
  "--primary-foreground",
  "--space-6",
  "--space-2",
  "--radius-full",
  "--selection",
  "--selection-foreground",
]);

/**
 * A variation made of kit tokens, with its rationale.
 */
function variation(
  title: string,
  why: string,
  declarations: { property: string; value: string }[],
  hover: { property: string; value: string }[] = [],
  props = [{ component: "Button", prop: "variant", value: "default" }],
) {
  return {
    title,
    reason: "Gives the primary action the kit's strongest fill.",
    rationale: {
      changed: `${title}: a stronger fill for the primary action.`,
      why,
      accessibility: "The label keeps the kit's own contrast pairing on the fill.",
    },
    // A variation that sets a fill also sets its hover fill, as the prompt asks, because a variation
    // outweighs the kit's own state styles.
    rules: [
      { selector: "&", declarations },
      ...(hover.length === 0 ? [] : [{ selector: "&:hover", declarations: hover }]),
    ],
    props,
  };
}

/**
 * What the stand-in server answers for a phase.
 */
function answer(args: CardArgs, revised = false, round?: number): VariationSet {
  const at = "2026-12-14T10:00:00.000Z";
  const why = args.longWords === true
    ? "Hierarchy: the action is the one thing on this surface that starts a change, so it takes the strongest fill in the kit, and "
      .repeat(2) +
      "Supercalifragilisticexpialidocious_Supercalifragilisticexpialidocious_Supercalifragilistic."
    : "Gives the primary action the kit's strongest fill, so it reads first without changing its size.";
  const stored = {
    round: 1,
    variations: [
      variation("Ink fill", why, [
        { property: "background-color", value: "var(--primary)" },
        { property: "color", value: "var(--primary-foreground)" },
      ], [{ property: "background-color", value: "var(--selection)" }, {
        property: "color",
        value: "var(--selection-foreground)",
      }]),
      variation(
        "Round pill",
        "Rounder ends match the kit's pill buttons and add rhythm.",
        [
          { property: "border-radius", value: "var(--radius-full)" },
          { property: "padding", value: "var(--space-6)" },
        ],
        [],
        [{ component: "Button", prop: "size", value: "lg" }],
      ),
      variation("Accent quiet", "The selection color ties the action to the focus ring.", [
        { property: "background-color", value: "var(--selection)" },
        { property: "color", value: "var(--selection-foreground)" },
      ], [{ property: "background-color", value: "var(--primary)" }, {
        property: "color",
        value: "var(--primary-foreground)",
      }], [{ component: "Button", prop: "tone", value: "quiet" }]),
    ],
    refused: args.partlyRefused === true
      ? ["Variation C was left out: a value was not a kit token."]
      : [],
  };
  const kit = { tokens: TOKENS };
  if (args.streaming !== undefined) {
    const [first, second] = stored.variations.slice(0, 2);
    const rows = {
      round: 1,
      variations: first === undefined || second === undefined ? [] : [
        first,
        { ...second, rationale: placeholderRationale(RATIONALE_WORDS.pending) },
      ],
      refused: [],
    };
    const failed = args.streaming === "failed"
      ? [
        {
          kind: "refused",
          at,
          reason: "Some variations arrived and are kept; the rest of the reply failed.",
        } as const,
      ]
      : [];
    return variationSetOf(
      ID,
      foldVariations([{ kind: "rows", at, round: 1, stored: rows, index: 3 } as const, ...failed]),
      kit,
    );
  }
  if (args.phase === "refused") {
    const refused = [{
      kind: "refused",
      at,
      reason: args.explained === true
        ? "Claude did not propose any variations for this element: the button already uses the quietest variant. Revise the brief or try again."
        : NO_VARIATIONS_WORDS,
    }] as const;
    return variationSetOf(ID, foldVariations(refused), kit);
  }
  // After a revise the stand-in loop has answered at once with a second round made from B.
  const second = {
    round: 2,
    note: "calmer, keep the ink",
    from: 2,
    fromRound: 1,
    variations: [
      variation(
        "Calm ink fill",
        "Ink fill with the room of the second look, so it reads first and rests.",
        [
          { property: "background-color", value: "var(--primary)" },
          { property: "color", value: "var(--primary-foreground)" },
          { property: "padding", value: "var(--space-6)" },
        ],
      ),
      variation("Calmer ink fill", "The selection color ties the action to the focus ring.", [
        { property: "background-color", value: "var(--selection)" },
        { property: "color", value: "var(--selection-foreground)" },
      ]),
    ],
    refused: [],
  };
  const events = args.phase === "generating" ? [] : revised
    ? [
      { kind: "round", at, round: 1, stored } as const,
      { kind: "revise", at, round: 1, index: 2, note: "calmer, keep the ink" } as const,
      { kind: "round", at, round: 2, stored: second } as const,
    ]
    : [{ kind: "round", at, round: 1, stored } as const];
  const picked = args.phase === "picked" || args.phase === "applied"
    ? [{ kind: "pick", at, round: 1, index: 2 } as const]
    : [];
  const applied = args.phase === "applied"
    ? [{ kind: "applied", at, round: 1, index: 2 } as const]
    : [];
  const set = variationSetOf(ID, foldVariations([...events, ...picked, ...applied]), kit, round);
  return args.phase === "generating" ? { ...set, phase: "generating" } : set;
}

/**
 * The stand-in transport: a design request becomes a thread, and its variations are the phase's.
 */
function standIn(args: CardArgs): FeedbackTransport {
  const items: FeedbackView[] = [];
  let revised = false;
  const ok = <Value,>(value: Value): Outcome<Value> => ({ ok: true, value });
  return {
    change: () =>
      Promise.resolve(ok({ state: "none" as const, files: [], checks: "", running: false })),
    conclude: () => Promise.resolve(ok(null)),
    list: () => Promise.resolve(ok(structuredClone(items))),
    submit: (capture) => {
      items.push({
        id: ID,
        number: 1,
        status: "claimed",
        generation: 0,
        receivedAt: "2026-12-14T10:00:00.000Z",
        kind: "comment",
        text: capture.comment,
        capture,
        history: [{
          kind: "step",
          by: "agent",
          text: "Reading Button.tsx and the kit tokens",
          at: "2026-12-14T10:00:01.000Z",
        }],
        eventCount: 1,
      });
      return Promise.resolve(ok(ID));
    },
    message: () => Promise.resolve(ok(ID)),
    reply: () => Promise.resolve(ok(ID)),
    act: () => Promise.resolve(ok(null)),
    variations: (_id, round) => {
      if (args.detached === true) document.getElementById("story-target")?.remove();
      return Promise.resolve(ok(answer(args, revised, round)));
    },
    pickVariation: () => Promise.resolve(ok(null)),
    reviseVariations: () => {
      revised = true;
      return Promise.resolve(ok(null));
    },
    discardVariations: () => Promise.resolve(ok(null)),
    listen: () => () => {},
  };
}

const memory = (): Pick<Storage, "getItem" | "setItem" | "removeItem"> => {
  const held = new Map<string, string>();
  return {
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
  };
};

/**
 * Mounts the overlay for the story's life, with a styled target the card can vary.
 */
function CardDemo(args: CardArgs) {
  useEffect(() => {
    const overlay = new FeedbackOverlay({
      document,
      transport: standIn(args),
      session: memory(),
      local: memory(),
      reload: () => {},
    });
    overlay.start();
    return () => overlay.stop();
  }, [args]);
  return (
    <div className="p-6">
      {args.canvas === true
        ? <canvas id="story-target" width={240} height={80} className="rounded-md border" />
        : (
          <Nui.Button id="story-target" variant="outline">
            Save board
          </Nui.Button>
        )}
    </div>
  );
}

const meta: StoryMeta<CardArgs> = {
  title: "Tools/Dev feedback design panel",
  render: (args) => <CardDemo key={JSON.stringify(args)} {...args} />,
  args: { phase: "ready" },
};

export default meta;

/**
 * The overlay's shadow root: the last one mounted, whatever an earlier render left behind.
 */
function shadow(): ShadowRoot {
  const host = [...document.querySelectorAll(`#${FEEDBACK_MARKER}`)].at(-1);
  const root = host?.shadowRoot ?? null;
  expectTrue(root !== null, "the overlay is in the page");
  return root;
}

async function until(done: () => boolean): Promise<void> {
  for (let tries = 0; tries < 40 && !done(); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

const key = (name: string, extra: KeyboardEventInit = {}) =>
  globalThis.dispatchEvent(
    new KeyboardEvent("keydown", { key: name, bubbles: true, composed: true, ...extra }),
  );

/**
 * Picks the story's target in design mode, as the owner does, and waits for the design view.
 */
async function openPanel(): Promise<ShadowRoot> {
  await until(() => document.getElementById(FEEDBACK_MARKER) !== null);
  key("D", { code: "KeyD", altKey: true, shiftKey: true });
  const target = document.getElementById("story-target");
  expectTrue(target !== null, "the page has an element to pick");
  target.dispatchEvent(
    new MouseEvent("click", {
      bubbles: true,
      composed: true,
      cancelable: true,
      clientX: 30,
      clientY: 30,
    }),
  );
  await until(() => shadow().querySelector(".design-panel") !== null);
  return shadow();
}

/**
 * Asks for the variations, as the owner does with Enter in the brief.
 */
async function propose(root: ShadowRoot, phase: string): Promise<void> {
  const field = root.querySelector<HTMLElement>(".design-panel textarea");
  expectTrue(field !== null, "the brief has a field");
  field.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }),
  );
  await until(() => root.querySelector<HTMLElement>(".design-panel")?.dataset["phase"] === phase);
}

/**
 * True when every segmented control in the card starts at its own padding and holds no child in the
 * row but its items: the sliding thumb is drawn under them, not as a slot of its own.
 */
function noBlankSlot(root: ShadowRoot): boolean {
  const controls = [
    ...root.querySelectorAll<HTMLElement>(".design-panel [data-slot='segmented-control']"),
  ];
  return controls.length > 0 && controls.every((control) => {
    const items = [...control.querySelectorAll<HTMLElement>(".nui-segmented-control__item")];
    const first = items[0]?.getBoundingClientRect();
    if (first === undefined) return false;
    const inFlow = [...control.children].filter((child) =>
      !child.matches(".nui-segmented-control__item") &&
      getComputedStyle(child).position !== "absolute"
    );
    return first.left - control.getBoundingClientRect().left <= 8 && inFlow.length === 0;
  });
}

const phaseOf = (root: ShadowRoot) =>
  root.querySelector<HTMLElement>(".design-panel")?.dataset["phase"];
const worn = () => document.getElementById("story-target")?.getAttribute("data-nv") ?? "";
const rowsOf = (
  root: ShadowRoot,
) => [...root.querySelectorAll<HTMLElement>(".design-options .design-row:not([data-skeleton])")];

/**
 * True when the footer is whole on screen and the body scrolls inside the panel, never the footer.
 */
function footerInView(root: ShadowRoot): boolean {
  const foot = root.querySelector(".design-foot")?.getBoundingClientRect();
  const dock = root.querySelector(".dock")?.getBoundingClientRect();
  if (foot === undefined || dock === undefined) return false;
  return foot.bottom <= innerHeight + 1 && foot.top >= 0 && foot.right <= dock.right + 1 &&
    foot.left >= dock.left - 1;
}

/**
 * The brief: the element, an optional note, the count, and the keys, in the panel.
 */
export const Brief: Story<CardArgs> = {
  name: "Brief",
  play: async () => {
    const root = await openPanel();
    expectTrue(phaseOf(root) === "brief", "the view starts at the brief");
    expectTrue(root.querySelector(".dock .design-panel") !== null, "it is in the docked panel");
    expectTrue(
      root.querySelector(".design-about .about-label")?.textContent === "Button \u00b7 Save board",
      "it names the element in words, not as a path",
    );
    expectTrue(noBlankSlot(root), "the count control has no blank slot before its first item");
    expectTrue(root.querySelector('[role="radiogroup"]') !== null, "the count is a kit switcher");
    expectTrue(
      root.querySelector(".design-hint")?.textContent?.includes("Enter proposes") === true,
      "the keys are shown",
    );
    expectTrue(
      root.querySelector(".design-ring") !== null && root.querySelector(".design-tag") !== null,
      "the picked element has a ring and a name tag",
    );
    expectTrue(footerInView(root), "the footer is in view");
  },
};

/**
 * The agent at work: skeleton rows in the final layout of the list and the thread's latest words.
 */
export const Generating: Story<CardArgs> = {
  name: "The agent at work",
  args: { phase: "generating" },
  play: async () => {
    const root = await openPanel();
    await propose(root, "generating");
    await until(() =>
      root.querySelector(".design-working")?.textContent?.includes("Button.tsx") === true
    );
    expectTrue(
      root.querySelectorAll(".design-row[data-skeleton]").length === 4,
      "four skeleton rows hold the layout of the original and three variations",
    );
    expectTrue(root.querySelector(".nui-spinner") === null, "no spinner");
    expectTrue(
      root.querySelector(".design-working")?.textContent?.includes("Button.tsx") === true,
      "the thread's step is shown",
    );
    expectTrue(footerInView(root), "the footer is in view");
  },
};

/**
 * A round: option rows with thumbnails, a key badge, a title and one line of reason; A is worn.
 */
export const Ready: Story<CardArgs> = {
  name: "A round, variation A shown",
  play: async () => {
    const root = await openPanel();
    await propose(root, "ready");
    await until(() => worn().endsWith("-r1-v1"));
    expectTrue(worn().endsWith("-r1-v1"), "A is worn at once");
    const rows = rowsOf(root);
    expectTrue(rows.length === 4, "the original and three variations are rows");
    expectTrue(
      rows.map((row) => row.querySelector(".design-key")?.textContent).join("") === "0123",
      "each row has its key",
    );
    expectTrue(
      rows[1]?.querySelector(".design-row-title")?.textContent === "AInk fill",
      "the title names the look with its letter",
    );
    expectTrue(
      (rows[1]?.querySelector(".design-row-reason")?.textContent ?? "").length > 0,
      "one line of reason is under the title",
    );
    expectTrue(rows[1]?.getAttribute("aria-selected") === "true", "the shown row is selected");
    expectTrue(
      rows[1]?.querySelector(".design-uses")?.textContent?.includes("--primary") === false &&
        rows[1]?.querySelector(".design-uses")?.textContent?.includes("primary") === true,
      "the tokens are chips",
    );
    expectTrue(
      rows[1]?.querySelector<HTMLElement>(".design-uses .nui-badge")?.dataset["tone"] === "info",
      "a prop chip is a calm info tone, never the red of an error",
    );
    expectTrue(
      root.querySelector(".design-reason") === null,
      "the long reasons are behind Details, closed",
    );
    const details = [...(rows[1]?.querySelectorAll<HTMLElement>("button") ?? [])].find((button) =>
      button.textContent?.includes("Details")
    );
    details?.click();
    await until(() => root.querySelectorAll(".design-reason").length === 4);
    expectTrue(
      root.querySelectorAll(".design-reason").length === 4,
      "Details opens the summary, what changed, why and access",
    );
    expectTrue(
      rows.every((row) =>
        row.querySelector(".design-thumb")?.shadowRoot?.querySelector("[data-nv-copy]") !== null
      ),
      "every row has a thumbnail of the element",
    );
    expectTrue(footerInView(root), "the footer is in view");
    key("2");
    expectTrue(worn().endsWith("-v2"), "2 switches to B");
    key("0");
    expectTrue(worn().endsWith("-v0"), "0 shows the original");
    await until(() => rowsOf(root)[0]?.getAttribute("aria-selected") === "true");
    expectTrue(
      rowsOf(root)[0]?.getAttribute("aria-selected") === "true",
      "the original is selected",
    );
  },
};

/**
 * A click on a row wears its look, and nothing of design mode floats over the element.
 */
export const ClickARow: Story<CardArgs> = {
  name: "Clicking a row wears it, nothing covers the element",
  play: async () => {
    const root = await openPanel();
    await propose(root, "ready");
    await until(() => worn().endsWith("-r1-v1"));
    rowsOf(root)[3]?.click();
    expectTrue(worn().endsWith("-r1-v3"), "clicking row C wears C");
    const target = document.getElementById("story-target");
    const box = target?.getBoundingClientRect();
    expectTrue(box !== undefined, "the target is there");
    expectTrue(
      target?.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) ===
        true,
      "the element, or its label, is under the point, not a card or a layer",
    );
    expectTrue(
      root.querySelectorAll(".design, .design-compare, .popover, .box").length === 0,
      "no floating card or side by side layer exists",
    );
  },
};

/**
 * A kit prop change is shown on the element itself: the outline button takes the variation's
 * `variant`, a prop the element does not carry is said plainly, and Original puts it back.
 */
export const KitPropPreview: Story<CardArgs> = {
  name: "A kit prop change is previewed on the element",
  play: async () => {
    const root = await openPanel();
    await propose(root, "ready");
    const target = document.getElementById("story-target");
    expectTrue(target !== null, "the target is there");
    await until(() => target.getAttribute("data-variant") === "default");
    expectTrue(target.getAttribute("data-variant") === "default", "A wears variant: default");
    expectTrue(
      root.querySelector("[data-preview-note]") === null,
      "a prop that is shown needs no note",
    );
    key("3");
    expectTrue(target.getAttribute("data-variant") === "outline", "C does not change the variant");
    expectTrue(!target.hasAttribute("data-tone"), "an attribute the element lacks is never added");
    // The chosen row draws its Details button on the next render, so wait for it.
    const detailsOf = () =>
      [...rowsOf(root)[3]?.querySelectorAll<HTMLElement>("button") ?? []].find((button) =>
        button.textContent?.includes("Details")
      );
    await until(() => detailsOf() !== undefined);
    detailsOf()?.click();
    await until(() => root.querySelector("[data-preview-note]") !== null);
    expectTrue(
      root.querySelector("[data-preview-note]")?.textContent?.includes("cannot show") === true,
      "the details say the preview cannot show tone",
    );
    key("1");
    expectTrue(target.getAttribute("data-variant") === "default", "A again");
    key("0");
    expectTrue(target.getAttribute("data-variant") === "outline", "Original puts the variant back");
    key("Escape");
    await until(() => root.querySelector(".design-panel") === null);
    expectTrue(target.getAttribute("data-variant") === "outline", "closing leaves the original");
  },
};

/**
 * Keyboard only: every key of the view works with the pointer never used.
 */
export const KeyboardOnly: Story<CardArgs> = {
  name: "Keyboard only",
  play: async () => {
    const root = await openPanel();
    await propose(root, "ready");
    await until(() => worn().endsWith("-v1"));
    key("ArrowDown");
    expectTrue(worn().endsWith("-v2"), "Down goes to B");
    key("ArrowUp");
    key("ArrowUp");
    expectTrue(worn().endsWith("-v0"), "Up reaches the original");
    key("ArrowUp");
    expectTrue(worn().endsWith("-v3"), "Up wraps to the last");
    key("5");
    expectTrue(worn().endsWith("-v3"), "a key beyond the round does nothing");
    key("Escape");
    await until(() => document.getElementById("story-target")?.hasAttribute("data-nv") === false);
    expectTrue(
      !document.getElementById("story-target")?.hasAttribute("data-nv"),
      "Esc leaves no data-nv",
    );
    expectTrue(document.adoptedStyleSheets.length === 0, "and no stylesheet");
  },
};

/**
 * Revise by keyboard alone: R moves to the footer's field, the note is typed and sent with Enter,
 * round two arrives named after B, and Esc clears the note, then closes the view, leaving no
 * stylesheet and no data-nv.
 */
export const ReviseKeyboardOnly: Story<CardArgs> = {
  name: "Revise from the footer, keyboard only",
  args: { phase: "ready" },
  play: async () => {
    const root = await openPanel();
    await propose(root, "ready");
    await until(() => worn().endsWith("-r1-v1"));
    key("2");
    key("r");
    await until(() => root.querySelector("[data-design-note] input") !== null);
    const note = root.querySelector<HTMLInputElement>("[data-design-note] input");
    await until(() => root.activeElement === note);
    expectTrue(note !== null && root.activeElement === note, "R puts focus in the revise field");
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setValue?.call(note, "calmer, keep the ink");
    note.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
    note.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }),
    );
    await until(() => worn().endsWith("-r2-v1"));
    const text = () => root.querySelector(".design-panel")?.textContent ?? "";
    expectTrue(text().includes("B1") && text().includes("B2"), "round two is named after B");
    expectTrue(text().includes("Round 2 from B"), "the note that made it is kept");
    key("r");
    const again = root.querySelector<HTMLInputElement>("[data-design-note] input");
    setValue?.call(again, "words to clear");
    again?.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true }));
    again?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
    );
    await until(() =>
      root.querySelector<HTMLInputElement>("[data-design-note] input")?.value === ""
    );
    expectTrue(phaseOf(root) === "ready", "the first Esc clears the note only");
    key("Escape");
    await until(() => document.getElementById("story-target")?.hasAttribute("data-nv") === false);
    expectTrue(
      !document.getElementById("story-target")?.hasAttribute("data-nv"),
      "the last Esc leaves no data-nv",
    );
    expectTrue(document.adoptedStyleSheets.length === 0, "no stylesheet");
  },
};

/**
 * Long words in a variation's reasons wrap and never widen the panel; the footer stays in view.
 */
export const LongWords: Story<CardArgs> = {
  name: "Long words in the reasons",
  args: { phase: "ready", longWords: true },
  play: async () => {
    const root = await openPanel();
    await propose(root, "ready");
    expectTrue(phaseOf(root) === "ready", "the round is shown before the width is read");
    rowsOf(root)[1]?.querySelector<HTMLElement>("button")?.click();
    await new Promise((resolve) => setTimeout(resolve, 200));
    const body = root.querySelector<HTMLElement>(".design-body");
    expectTrue(
      body !== null && body.scrollWidth <= body.clientWidth + 1,
      "the panel does not scroll sideways",
    );
    expectTrue(footerInView(root), "the footer, Pick included, is on screen");
  },
};

/**
 * What the refused view must hold: the plain words with no schema wording, no empty area under
 * them, and the two kit buttons.
 */
function expectRefusedView(root: ShadowRoot, words: string): void {
  const body = root.querySelector<HTMLElement>(".design-body");
  const notice = root.querySelector<HTMLElement>(".design-refused");
  expectTrue(body?.textContent?.includes(words) === true, "the reason is told in plain words");
  expectTrue(
    !/must hold|at least 1|did not match the format/.test(body?.textContent ?? ""),
    "no schema wording reaches the person",
  );
  expectTrue(notice !== null, "the notice is there");
  const buttons = [
    ...root.querySelectorAll<HTMLElement>(".design-refused-actions [data-slot='button']"),
  ].map((button) => button.textContent?.trim());
  expectTrue(
    buttons.length === 2 && buttons[0]?.startsWith("Revise brief") === true &&
      buttons[1] === "Try again",
    "Revise brief and Try again are kit buttons",
  );
  expectTrue(
    !document.getElementById("story-target")?.hasAttribute("data-nv"),
    "nothing is worn",
  );
  expectTrue(footerInView(root), "the buttons are in the footer, in view");
}

/**
 * A round with no variations and no reason, after the loop asked once more: plain words and two
 * ways forward. Try again asks again; R goes back to the brief with its words kept.
 */
export const Refused: Story<CardArgs> = {
  name: "Refused reply",
  args: { phase: "refused" },
  play: async () => {
    const root = await openPanel();
    await propose(root, "refused");
    expectRefusedView(root, "Claude did not propose any variations for this element.");
    key("r");
    await until(() => phaseOf(root) === "brief");
    expectTrue(phaseOf(root) === "brief", "R goes back to the brief");
    await propose(root, "refused");
    const again = root.querySelector<HTMLElement>(
      ".design-refused-actions [data-slot='button']:last-child",
    );
    expectTrue(again !== null, "Try again is there");
    again.click();
    await until(() => phaseOf(root) === "generating" || phaseOf(root) === "refused");
    await until(() => phaseOf(root) === "refused");
    expectTrue(phaseOf(root) === "refused", "Try again asks again and the round is told again");
  },
};

/**
 * An empty reply the agent explained: its reason is shown, in plain words, with the same two buttons.
 */
export const EmptyWithReason: Story<CardArgs> = {
  name: "Empty reply with the agent's reason",
  args: { phase: "refused", explained: true },
  play: async () => {
    const root = await openPanel();
    await propose(root, "refused");
    expectRefusedView(root, "the button already uses the quietest variant");
  },
};

/**
 * The pick is being written into the source by a thread run.
 */
export const Picking: Story<CardArgs> = {
  name: "Pick being written",
  args: { phase: "picked" },
  play: async () => {
    const root = await openPanel();
    await propose(root, "picking");
    const body = root.querySelector(".design-body")?.textContent ?? "";
    expectTrue(body.includes("Writing"), "it says what is being written");
    expectTrue(body.includes("Done and Revert are in the thread"), "and where Done and Revert are");
    expectTrue(
      root.querySelectorAll(".design-row[data-skeleton]").length === 0,
      "no skeleton rows: the owner has chosen",
    );
  },
};

/**
 * Enter on a ready round shows the chosen look as its own selected row with a progress line, and
 * the head still names the round.
 */
export const WritingTheChosenLook: Story<CardArgs> = {
  name: "Pick being written shows the chosen look",
  play: async () => {
    const root = await openPanel();
    await propose(root, "ready");
    await until(() => worn().endsWith("-v1"));
    key("2");
    key("Enter");
    await until(() => phaseOf(root) === "picking");
    const chosen = root.querySelectorAll("[data-writing] .design-row");
    expectTrue(chosen.length === 1, "one row, the chosen look");
    expectTrue(chosen[0]?.getAttribute("data-selected") === "true", "it is selected");
    expectTrue(
      root.querySelector(".design-working")?.textContent?.includes("Writing B") === true,
      "the progress line names the look",
    );
    expectTrue(
      root.querySelector(".design-crumb")?.textContent === "Design · round 1",
      "the head keeps the round",
    );
  },
};

/**
 * The source holds the change: the preview is gone, and the panel says so.
 */
export const Applied: Story<CardArgs> = {
  name: "Applied to the source",
  args: { phase: "applied" },
  play: async () => {
    const root = await openPanel();
    await propose(root, "applied");
    expectTrue(phaseOf(root) === "applied", "the view follows the thread to applied");
    expectTrue(
      !document.getElementById("story-target")?.hasAttribute("data-nv"),
      "no data-nv is left",
    );
    expectTrue(document.adoptedStyleSheets.length === 0, "no stylesheet is left");
  },
};

/**
 * The element left the page before the round came back: told, with nothing worn.
 */
export const Detached: Story<CardArgs> = {
  name: "The element left the page",
  args: { phase: "ready", detached: true },
  play: async () => {
    const root = await openPanel();
    await propose(root, "detached");
    expectTrue(phaseOf(root) === "detached", "the view says the preview cannot be shown");
    expectTrue(
      root.querySelector(".design-body")?.textContent?.includes("left the page") === true,
      "in plain words",
    );
    expectTrue(document.adoptedStyleSheets.length === 0, "and no stylesheet is left");
  },
};

/**
 * A round still being streamed: the rows that are complete are on screen and can be picked, the
 * second one's rationale is still being written, and the third row is a pending row in the same
 * layout as a real one, so nothing jumps when it arrives.
 */
export const Streaming: Story<CardArgs> = {
  name: "A round still arriving",
  args: { phase: "ready", streaming: "arriving" },
  play: async () => {
    const root = await openPanel();
    await propose(root, "ready");
    await until(() => root.querySelector(".design-row[data-pending]") !== null);
    const rows = [...root.querySelectorAll<HTMLElement>(".design-options .design-row")];
    expectTrue(rows.length === 4, "the original, two rows and a pending row, in the final order");
    expectTrue(rows[3]?.hasAttribute("data-pending") === true, "the last row is the pending one");
    expectTrue(
      rows[3]?.textContent?.includes("Writing variation C") === true,
      "the pending row says which look is on its way",
    );
    expectTrue(rows[1]?.hasAttribute("data-pending") === false, "a complete row is a real row");
    expectTrue(
      root.querySelector(".design-hint")?.textContent?.includes("on the way") === true,
      "the hint says the rest are on the way",
    );
    expectTrue(root.querySelector(".design-panel textarea") === null, "Revise waits for the round");
    key("2");
    expectTrue(worn().endsWith("-v2"), "a key works on a row that has arrived");
    key("3");
    expectTrue(worn().endsWith("-v2"), "the key of a row still on its way does nothing");
    expectTrue(footerInView(root), "the footer is in view");
  },
};

/**
 * A reply that broke off partway: the rows already shown are kept and a calm note says the rest
 * failed; nothing pending is left.
 */
export const StreamBrokeOff: Story<CardArgs> = {
  name: "A round whose reply broke off",
  args: { phase: "ready", streaming: "failed" },
  play: async () => {
    const root = await openPanel();
    await propose(root, "ready");
    await until(() => (root.querySelector(".design-body")?.textContent ?? "").includes("failed"));
    expectTrue(root.querySelector(".design-row[data-pending]") === null, "no row is left pending");
    expectTrue(
      (root.querySelector(".design-body")?.textContent ?? "").includes(
        "the rest of the reply failed",
      ),
      "the note says the rest failed",
    );
    expectTrue(rowsOf(root).length === 3, "the original and the two rows that arrived stay");
  },
};

/**
 * A round where the checks left one variation out: the others are shown, with a warning.
 */
export const PartlyRefused: Story<CardArgs> = {
  name: "A round with one variation left out",
  args: { phase: "ready", partlyRefused: true },
  play: async () => {
    const root = await openPanel();
    await propose(root, "ready");
    const notice = root.querySelector(".design-body")?.textContent ?? "";
    expectTrue(notice.includes("left out"), "the warning names what was left out");
    expectTrue(rowsOf(root).length === 4, "the rest is shown");
  },
};

/**
 * Enter picks the shown variation and Esc closes the view, leaving nothing on the page.
 */
export const PickAndClose: Story<CardArgs> = {
  name: "Pick with Enter, close with Esc",
  play: async () => {
    const root = await openPanel();
    await propose(root, "ready");
    await until(() => worn().endsWith("-v1"));
    key("Enter");
    await until(() => phaseOf(root) === "picking");
    expectTrue(phaseOf(root) === "picking", "Enter sends the pick once");
    key("Escape");
    await until(() => root.querySelector(".design-panel") === null);
    expectTrue(root.querySelector(".design-panel") === null, "Esc closes the view");
    expectTrue(
      !document.getElementById("story-target")?.hasAttribute("data-nv"),
      "no data-nv is left",
    );
    expectTrue(document.adoptedStyleSheets.length === 0, "and no stylesheet");
  },
};

/**
 * A block drawn on the board's canvas has no picture in a row, and says so in a note that comes before
 * the rows: it is whole and inside the part of the panel that scrolls, in both themes, with the
 * footer still in view (it was cut at the foot of a long list).
 */
export const CanvasBlockNote: Story<CardArgs> = {
  name: "A canvas block: the note about pictures is whole",
  args: { phase: "ready", canvas: true },
  play: async () => {
    const root = await openPanel();
    await propose(root, "ready");
    const note = root.querySelector<HTMLElement>("[data-thumbnail-note]");
    const body = root.querySelector<HTMLElement>(".design-body");
    expectTrue(note !== null && body !== null, "the note and the list are in the panel");
    const at = note.getBoundingClientRect();
    const area = body.getBoundingClientRect();
    expectTrue(
      at.top >= area.top - 1 && at.bottom <= area.bottom + 1,
      "the note is inside the list",
    );
    expectTrue(note.scrollHeight <= note.clientHeight + 1, "no line of the note is cut");
    expectTrue(note.scrollWidth <= note.clientWidth + 1, "the note does not run past the panel");
    const firstRow = rowsOf(root)[0]?.getBoundingClientRect();
    expectTrue(
      firstRow !== undefined && at.bottom <= firstRow.top + 1,
      "the note comes before the rows",
    );
    expectTrue(footerInView(root), "the footer is in view");
  },
};
