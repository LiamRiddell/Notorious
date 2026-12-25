/**
 * @module
 * The change card's words form (`Nui.ChangeCard format="words"`, #4329), in light and dark: the
 * text of a block before and after a change, each side named; a place held for an old text that is
 * still being read; a move, which has no words; a long text, which scrolls inside the card; and
 * markup in a text, which is words like any other. Story files import only their own package and
 * the harness (ADR-0020).
 */
import { type ReactNode, useState } from "react";
import {
  expectDefined,
  expectEqual,
  expectSameList,
  expectTrue,
} from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { fitsWithin, grownBy, shadowLayers } from "../../../storybook/harness/ringGeometry.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { type ChangeCardProps, Nui } from "../kit.ts";
import { ringDrawn } from "./kitRing.ts";

/**
 * Which scene a story draws.
 */
interface CardArgs {
  readonly scene: "words" | "late" | "move" | "long" | "markup";
}

type Play = PlayContext<CardArgs>;

/**
 * What a card says while the old text is still being read.
 */
const ON_ITS_WAY = "The old text is on its way";

/**
 * A text with a line break, a tag and a script in it, all of which are its words.
 */
const MARKUP = "<b>Budget</b>\n<img src=x onerror=\"document.title='run'\"> & <script>1</script>";

/**
 * A text of `count` lines, each saying which it is.
 */
function lines(count: number): string {
  return Array.from({ length: count }, (_, index) => `Line ${index + 1} of the trip`).join("\n");
}

/**
 * A card for one change to a sticky, at the width its caller gives it.
 */
function StickyCard(props: ChangeCardProps): ReactNode {
  return (
    <Nui.ChangeCard
      format="words"
      status="none"
      icon="sticky-note"
      title="Travel plan"
      style={{ width: 320 }}
      {...props}
    />
  );
}

/**
 * Cards whose old text is being read until the button is pressed. Then one gets a line, one two
 * hundred, one learns that the sticky was empty, and one that its text could not be read.
 */
function Late(): ReactNode {
  const [read, setRead] = useState(false);
  const after = "Fly on Tuesday";
  return (
    <>
      <Nui.Button onClick={() => setRead(true)}>Read the old text</Nui.Button>
      <StickyCard
        before={read ? "Fly on Monday" : undefined}
        beforeNote={ON_ITS_WAY}
        after={after}
      />
      <StickyCard before={read ? lines(200) : undefined} beforeNote={ON_ITS_WAY} after={after} />
      <StickyCard
        before={read ? "" : undefined}
        beforeNote={read ? "It was empty" : ON_ITS_WAY}
        after={after}
      />
      <StickyCard
        beforeNote={read ? "The old text could not be read" : ON_ITS_WAY}
        after={after}
      />
    </>
  );
}

/**
 * The scenes, by the name a story asks for them under.
 */
const SCENES: Readonly<Record<CardArgs["scene"], () => ReactNode>> = {
  words: () => <StickyCard before="Fly on Monday" after="Fly on Tuesday" />,
  late: Late,
  move: () => <StickyCard>The sticky moved</StickyCard>,
  long: () => (
    <>
      <StickyCard before={lines(20)} after="Fly on Tuesday" />
      <StickyCard before={lines(200)} after="Fly on Tuesday" />
    </>
  ),
  markup: () => <StickyCard before={MARKUP} after={MARKUP} />,
};

const meta: StoryMeta<CardArgs> = {
  title: "Kit/Change card",
  render: ({ scene }) => {
    const Drawn = SCENES[scene];
    return (
      <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32 }}>
        <h1 className="sr-only">Change card</h1>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "flex-start",
            gap: "var(--space-6)",
          }}
        >
          <Drawn />
        </div>
      </div>
    );
  },
  args: { scene: "words" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The cards on the page.
 */
function cardsIn(root: HTMLElement): readonly HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[data-slot="change-card"]')];
}

/**
 * The box that holds the text of one side of `card`.
 */
function wordsOf(card: HTMLElement | undefined, side: "before" | "after"): HTMLElement {
  return expectDefined(
    card?.querySelector<HTMLElement>(`[data-kind="${side}"] .nui-change-card__words`) ?? undefined,
    `the ${side} text's box`,
  );
}

/**
 * Where `card` is and how large, as one text to compare.
 */
function placeOf(card: HTMLElement): string {
  const { x, y, width, height } = card.getBoundingClientRect();
  return `${x} ${y} ${width} ${height}`;
}

/**
 * Both texts are shown, each under a name a sighted person reads too.
 */
export const Words: Story<CardArgs> = {
  name: "Words before and after",
  args: { scene: "words" },
  play: async ({ canvasElement }: Play) => {
    await withReducedMotion(async () => {
      await waitUntil(() => cardsIn(canvasElement).length === 1, "the card");
      const card = expectDefined(cardsIn(canvasElement)[0], "the card");
      expectSameList(
        [...card.querySelectorAll<HTMLElement>("[data-kind]")].map((side) => side.innerText),
        ["Before\nFly on Monday", "After\nFly on Tuesday"],
        "the two sides as they are read",
      );
      for (const name of card.querySelectorAll<HTMLElement>(".nui-change-card__side-name")) {
        expectTrue(name.offsetHeight > 1 && name.offsetWidth > 1, `${name.innerText} is in sight`);
      }
    });
  },
};

/**
 * While the old text is read its place is kept and says so. Whatever arrives, one line, two
 * hundred, an empty text or none at all, every card stays where it was and as large as it was.
 */
export const OldWordsLate: Story<CardArgs> = {
  name: "The old words are still being read",
  args: { scene: "late" },
  play: async ({ canvasElement }: Play) => {
    await withReducedMotion(async () => {
      await waitUntil(() => cardsIn(canvasElement).length === 4, "the cards");
      const cards = cardsIn(canvasElement);
      expectSameList(
        cards.map((card) => wordsOf(card, "before").innerText),
        cards.map(() => ON_ITS_WAY),
        "what each card says while it waits",
      );
      const waiting = cards.map(placeOf);
      expectDefined(canvasElement.querySelector("button") ?? undefined, "the button").click();
      await waitUntil(
        () => wordsOf(cards[0], "before").innerText === "Fly on Monday",
        "the old text arrived",
      );
      expectSameList(cards.map(placeOf), waiting, "the cards' places and sizes");
      expectTrue(
        wordsOf(cards[1], "before").innerText.endsWith("Line 200 of the trip"),
        "all of it",
      );
      expectEqual(wordsOf(cards[2], "before").innerText, "It was empty", "an empty old text");
      expectEqual(
        wordsOf(cards[3], "before").innerText,
        "The old text could not be read",
        "an old text that never came",
      );
    });
  },
};

/**
 * A sticky that only moved: the card says so, and draws no side and no badge.
 */
export const Move: Story<CardArgs> = {
  name: "A move has no words to compare",
  args: { scene: "move" },
  play: async ({ canvasElement }: Play) => {
    await withReducedMotion(async () => {
      await waitUntil(() => cardsIn(canvasElement).length === 1, "the card");
      const card = expectDefined(cardsIn(canvasElement)[0], "the card");
      expectEqual(card.innerText, "Travel plan\nThe sticky moved", "all the card says");
      expectEqual(card.querySelectorAll("[data-kind]").length, 0, "the sides drawn");
    });
  },
};

/**
 * Two hundred lines make the card no taller than twenty do. The text scrolls to its last line
 * inside, and only a text that scrolls is a stop for the keyboard, named by its side.
 */
export const LongText: Story<CardArgs> = {
  name: "Long text stays in the card",
  args: { scene: "long" },
  play: async ({ canvasElement }: Play) => {
    await withReducedMotion(async () => {
      await waitUntil(() => cardsIn(canvasElement).length === 2, "the cards");
      const [twenty, long] = cardsIn(canvasElement);
      expectEqual(long?.offsetHeight, twenty?.offsetHeight, "the card's greatest height");
      const box = wordsOf(long, "before");
      await waitUntil(() => box.tabIndex === 0, "the long text a stop for the keyboard");
      expectEqual(
        document.getElementById(box.getAttribute("aria-labelledby") ?? "")?.innerText,
        "Before",
        "the stop's name",
      );
      expectEqual(wordsOf(long, "after").tabIndex, -1, "the short text's stop");
      expectEqual(box.clientHeight, 6 * 20, "six lines of the text in sight");
      expectTrue(box.scrollHeight > box.clientHeight, "more text than its place");
      // A script can scroll a box that hides its overflow, and a person cannot.
      expectEqual(getComputedStyle(box).overflowY, "auto", "a person can scroll the text");
      box.scrollTop = box.scrollHeight;
      expectEqual(box.scrollTop, 200 * 20 - 6 * 20, "scrolled to the last line");
      box.scrollTop = 0;
    });
  },
};

/**
 * Checks that the ring around `box` is the kit's one outer ring, and that it stands clear of the
 * side's name, of the side below and of the card's edge. An outer ring never lies on the words of
 * the box it stands around.
 */
function expectRingClear(card: HTMLElement, box: HTMLElement, where: string): void {
  const style = getComputedStyle(box);
  const probe = document.createElement("span");
  probe.style.color = "var(--ring)";
  probe.style.width = "calc(var(--focus-ring-gap) + var(--focus-ring-width))";
  probe.style.position = "absolute";
  card.append(probe);
  const { color, width } = getComputedStyle(probe);
  probe.remove();
  expectTrue(ringDrawn(shadowLayers(style.boxShadow), color, false), `${where}: one outer ring`);
  expectTrue(Number.parseFloat(style.outlineOffset) >= 0, `${where}: nothing drawn on the words`);
  const ring = grownBy(box.getBoundingClientRect(), Number.parseFloat(width));
  const [above, below] = [...card.querySelectorAll(".nui-change-card__side-name")]
    .map((name) => name.getBoundingClientRect());
  const top = expectDefined(above, "the name above").bottom;
  const bottom = expectDefined(below, "the name below").top;
  const { left, right } = card.getBoundingClientRect();
  expectTrue(
    fitsWithin(ring, { left, right, top, bottom }),
    `${where}: the ring from ${ring.top} to ${ring.bottom} between ${top} and ${bottom}`,
  );
}

/**
 * The keyboard on a text of two hundred lines: its ring stands whole around it, off its words and
 * off the names, wherever the text is scrolled to, and neither the text nor the card moves (#4440).
 */
export const Focus: Story<CardArgs> = {
  name: "The ring stands around a long text",
  args: { scene: "long" },
  play: async ({ canvasElement }: Play) => {
    await withReducedMotion(async () => {
      await waitUntil(() => cardsIn(canvasElement).length === 2, "the cards");
      const card = expectDefined(cardsIn(canvasElement)[1], "the card");
      const box = wordsOf(card, "before");
      await waitUntil(() => box.tabIndex === 0, "the long text a stop for the keyboard");
      const resting = [placeOf(card), placeOf(box)];
      box.focus({ focusVisible: true });
      await waitUntil(() => getComputedStyle(box).boxShadow !== "none", "the ring");
      const end = box.scrollHeight - box.clientHeight;
      // Partway stops with a line half cut, where an inside ring would cross whole words.
      for (const [where, to] of [["the start", 0], ["partway", 1947], ["the end", end]] as const) {
        box.scrollTop = to;
        expectEqual(box.scrollTop, to, `scrolled to ${where}`);
        expectRingClear(card, box, where);
      }
      box.scrollTop = 0;
      expectSameList([placeOf(card), placeOf(box)], resting, "the card and the text did not move");
      const name = expectDefined(box.previousElementSibling ?? undefined, "the name");
      expectEqual(
        box.getBoundingClientRect().left + box.clientLeft +
          Number.parseFloat(getComputedStyle(box).paddingLeft),
        name.getBoundingClientRect().left,
        "the text in line with its name",
      );
    });
  },
};

/**
 * Markup typed on the board is read as it was typed, and makes nothing on the page. The text can be
 * selected.
 */
export const MarkupIsWords: Story<CardArgs> = {
  name: "Markup in a text is words",
  args: { scene: "markup" },
  play: async ({ canvasElement }: Play) => {
    await waitUntil(() => cardsIn(canvasElement).length === 1, "the card");
    const card = expectDefined(cardsIn(canvasElement)[0], "the card");
    for (const side of ["before", "after"] as const) {
      const box = wordsOf(card, side);
      expectEqual(box.innerText, MARKUP, `the ${side} text`);
      expectEqual(box.childElementCount, 0, `what the ${side} text made`);
      expectEqual(getComputedStyle(box).userSelect, "text", `selecting the ${side} text`);
    }
  },
};
