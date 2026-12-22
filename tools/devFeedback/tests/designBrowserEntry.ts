/// <reference lib="dom" />
/**
 * @module
 * The page the browser test of design mode loads: the real overlay on a stand-in transport that
 * plays the server and the dev loop. A test sets what the stand-in answers (`harness.phase`) and
 * reads what the overlay asked for (`harness.calls`). Bundled by the test and never imported by
 * anything else, so it is not part of the tool.
 */
import type { FeedbackTransport, Outcome } from "../overlay/client.ts";
import { FeedbackOverlay } from "../overlay/ui.ts";
import type { FeedbackView } from "../schema.ts";
import { foldVariations, variationSetOf } from "../variationFold.ts";
import { copyOf, countNodes, neutralized } from "../overlay/sideBySideCopy.ts";
import { NO_VARIATIONS_WORDS } from "../variations.ts";
import { type VariationSet } from "../variationSet.ts";

const ID = "fb-000009-abcdef";
const tokens = new Set([
  "--primary",
  "--primary-foreground",
  "--space-6",
  "--space-2",
  "--radius-full",
  "--selection",
  "--selection-foreground",
  "--secondary-foreground",
  "--radius-lg",
]);

/**
 * The words of a reason: one sentence, or many when the test asks for a card taller than a window.
 */
const reason = (long: boolean): string =>
  long
    ? "Stronger hierarchy for the primary action while keeping the kit's rhythm. ".repeat(12)
    : "Stronger hierarchy for the primary action while keeping the kit's rhythm.";

const variation = (
  title: string,
  declarations: { property: string; value: string }[],
  long: boolean,
  props = [{ component: "Button", prop: "size", value: "lg" }],
) => ({
  title,
  reason: "Stronger hierarchy for the primary action.",
  rationale: {
    changed: `${title}: ink fill and a calmer rhythm.`,
    why: reason(long),
    accessibility: "Contrast of the label on the fill is the kit's own pairing.",
  },
  rules: [{ selector: "&", declarations }],
  props,
});

const storedOf = (long: boolean) => ({
  round: 1,
  variations: [
    variation(
      "Ink fill",
      [
        { property: "background-color", value: "var(--primary)" },
        { property: "color", value: "var(--primary-foreground)" },
      ],
      long,
      [{ component: "Button", prop: "variant", value: "outline" }],
    ),
    variation("Round pill", [
      { property: "border-radius", value: "var(--radius-full)" },
      { property: "padding", value: "var(--space-6)" },
    ], long),
    variation(
      "Accent quiet",
      [
        { property: "background-color", value: "var(--selection)" },
        { property: "color", value: "var(--selection-foreground)" },
      ],
      long,
      [{ component: "Button", prop: "tone", value: "quiet" }],
    ),
  ],
  refused: [],
});

/**
 * The second round, as the loop would answer a revise from variation B.
 */
const storedSecond = {
  round: 2,
  note: "calmer, keep the ink",
  from: 2,
  fromRound: 1,
  variations: [
    variation("Calm ink fill", [
      { property: "background-color", value: "var(--primary)" },
      { property: "color", value: "var(--primary-foreground)" },
      { property: "padding", value: "var(--space-6)" },
    ], false),
    variation("Calmer ink fill", [
      { property: "background-color", value: "var(--selection)" },
      { property: "color", value: "var(--selection-foreground)" },
    ], false),
  ],
  refused: [],
};

/**
 * The first round with its first variation made one the checks refuse, so the shown list holds only
 * the other two and the places no longer match the positions.
 */
const storedSkipped = {
  ...storedOf(false),
  variations: storedOf(false).variations.map((one, place) =>
    place === 0
      ? {
        ...one,
        rules: [{
          selector: "&",
          declarations: [{ property: "background", value: "url(https://evil.example)" }],
        }],
      }
      : one
  ),
};

type Phase = "generating" | "ready" | "refused" | "picked" | "applied";

const harness: {
  phase: Phase;
  /**
   * 1: only the first round exists. "revising": a revise was sent and waits. 2: the loop answered.
   */
  stage: 1 | "revising" | 2;
  /**
   * True when the reasons are long, so the card is taller than a small window.
   */
  long: boolean;
  calls: string[];
  items: FeedbackView[];
  overlay: FeedbackOverlay | null;
  /**
   * True: the first variation of round one is one the checks refuse, so it is left out.
   */
  skip: boolean;
  /**
   * True: the first round holds a variation that changes nothing visible and a twin of another.
   */
  same: boolean;
  /**
   * How long a revise takes to answer, so a second Enter can come while the first is on its way.
   */
  delay: number;
  /**
   * True: a switch of look waits for the test to let it land (`pending`), as a page morph does.
   */
  hold: boolean;
  pending: (() => void)[];
  /**
   * The copy functions side by side uses, for the tests that feed them hostile elements.
   */
  copy: { copyOf: typeof copyOf; neutralized: typeof neutralized; countNodes: typeof countNodes };
} = {
  phase: "generating",
  stage: 1,
  long: false,
  calls: [],
  items: [],
  overlay: null,
  skip: false,
  same: false,
  delay: 0,
  hold: false,
  pending: [],
  copy: { copyOf, neutralized, countNodes },
};

/**
 * The first round with its first variation made one that changes nothing a person can see (it sets
 * the color the element already has) and a twin of the second written as two rules, so the page's
 * own comparison of looks has something to leave out.
 */
const storedSame = () => {
  // The same stored round as the others, with its variations swapped for the three that look alike.
  const base = storedOf(false);
  const [, round] = base.variations;
  return {
    ...base,
    variations: [
      variation(
        "Same color",
        [
          { property: "color", value: "var(--secondary-foreground)" },
        ],
        false,
        [],
      ),
      ...(round === undefined ? [] : [round]),
      {
        ...variation("Pill twin", [{ property: "padding", value: "var(--space-6)" }], false),
        rules: [
          { selector: "&", declarations: [{ property: "padding", value: "var(--space-6)" }] },
          {
            selector: "&",
            declarations: [{ property: "border-radius", value: "var(--radius-full)" }],
          },
        ],
      },
    ],
  };
};

const first = () =>
  harness.same ? storedSame() : harness.skip ? storedSkipped : storedOf(harness.long);

/**
 * What the server would answer for the thread in the phase the test chose.
 */
function answer(round?: number): VariationSet {
  // The stand-in server: the phase and the stage the test chose decide which events it has seen.
  const at = "2026-12-14T10:00:00.000Z";
  if (harness.phase === "refused") {
    return variationSetOf(
      ID,
      foldVariations([{
        kind: "refused",
        at,
        reason: NO_VARIATIONS_WORDS,
      }]),
      { tokens },
    );
  }
  const revise = { kind: "revise", at, round: 1, index: 2, note: "calmer, keep the ink" } as const;
  const events = harness.phase === "generating"
    ? []
    : harness.stage === 1
    ? [{ kind: "round", at, round: 1, stored: first() } as const]
    : harness.stage === "revising"
    ? [{ kind: "round", at, round: 1, stored: first() } as const, revise]
    : [
      { kind: "round", at, round: 1, stored: first() } as const,
      revise,
      {
        kind: "round",
        at,
        round: 2,
        stored: storedSecond,
      } as const,
    ];
  const more = harness.phase === "picked" || harness.phase === "applied"
    ? [{ kind: "pick", at, round: 1, index: 2 } as const]
    : [];
  const last = harness.phase === "applied"
    ? [{ kind: "applied", at, round: 1, index: 2 } as const]
    : [];
  const set = variationSetOf(ID, foldVariations([...events, ...more, ...last]), { tokens }, round);
  return harness.phase === "generating" ? { ...set, phase: "generating" } : set;
}

const ok = <Value>(value: Value): Outcome<Value> => ({ ok: true, value });

const transport: FeedbackTransport = {
  change: () =>
    Promise.resolve(ok({ state: "none" as const, files: [], checks: "", running: false })),
  conclude: () => Promise.resolve(ok(null)),
  list: () => Promise.resolve(ok(structuredClone(harness.items))),
  submit: (capture) => {
    harness.calls.push(`submit:${capture.design?.count ?? "none"}:${capture.comment}`);
    harness.items = [{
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
        text: "Reading Button.tsx",
        at: "2026-12-14T10:00:01.000Z",
      }],
      eventCount: 1,
    }];
    return Promise.resolve(ok(ID));
  },
  message: () => Promise.resolve(ok(ID)),
  reply: () => Promise.resolve(ok(ID)),
  act: () => Promise.resolve(ok(null)),
  variations: (_id, round) => Promise.resolve(ok(answer(round))),
  pickVariation: (id, variation) => {
    harness.calls.push(`pick:${id}:${variation}`);
    return Promise.resolve(ok(null));
  },
  reviseVariations: async (_id, revise) => {
    harness.calls.push(`revise:${revise.variation}:${revise.note}`);
    if (harness.delay > 0) await new Promise((done) => setTimeout(done, harness.delay));
    harness.stage = "revising";
    return ok(null);
  },
  discardVariations: (id) => {
    harness.calls.push(`discard:${id}`);
    return Promise.resolve(ok(null));
  },
  listen: () => () => {},
};

const memory = (): Pick<Storage, "getItem" | "setItem" | "removeItem"> => {
  const held = new Map<string, string>();
  return {
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
  };
};

harness.overlay = new FeedbackOverlay({
  document,
  transport,
  session: memory(),
  local: memory(),
  reload: () => {
    harness.calls.push("reload");
  },
  motion: {
    switchLook: (_target, apply) => {
      if (harness.hold) harness.pending.push(apply);
      else apply();
    },
  },
});
harness.overlay.start();
Reflect.set(window, "harness", harness);
