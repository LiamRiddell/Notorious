/**
 * @module
 * The writer line part (`Nui.WriterLine`, #4328) in every state it has, in light and dark: an agent
 * and a person, an Undo all that is usable, under way, and one that says why it cannot be used, a
 * name wider than the narrowest panel, and with motion reduced. The story named as a sentence is
 * the ticket's scenario of the same name. Story files import only their own package and the harness
 * (ADR-0020).
 */
import type { ReactNode } from "react";
import { expectDefined, expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { Nui } from "../kit.ts";
import { mark, marked, nothing } from "./kitPlay.ts";

/**
 * An agent and a person who changed things.
 */
const RESEARCH = { name: "Research", tone: "violet", icon: "bot" } as const;
const SAM = { name: "Sam Okafor", tone: "green" } as const;

/**
 * Why the last line's Undo all cannot be used.
 */
const REASON = "Sam changed these blocks since";

/**
 * The props of a story: which scene it draws.
 */
interface SceneArgs {
  readonly scene: "states" | "one" | "unavailable";
}

/**
 * The line of the ticket's scenario, or the one that cannot be undone.
 */
function OneLine({ unavailable }: { readonly unavailable?: string | undefined }): ReactNode {
  return (
    <Nui.WriterLine
      writer={RESEARCH}
      count="23 changes"
      undoAll={{ label: "Undo all", onClick: () => mark("all undone"), unavailable }}
    />
  );
}

/**
 * A line for each state.
 */
function EveryState(): ReactNode {
  const undoAll = { label: "Undo all", onClick: nothing };
  return (
    <>
      <OneLine />
      <Nui.WriterLine writer={SAM} count="1 change" />
      <Nui.WriterLine writer={SAM} count="4 changes" undoAll={{ ...undoAll, busy: true }} />
      <OneLine unavailable={REASON} />
      <Nui.WriterLine
        writer={{ name: "Alexandria Konstantinopoulou", tone: "amber" }}
        count="1,204 changes"
        undoAll={undoAll}
      />
    </>
  );
}

const meta: StoryMeta<SceneArgs> = {
  title: "Kit/Writer line",
  render: ({ scene }) => (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32 }}>
      <h1 className="sr-only">Writer line</h1>
      <div style={{ width: "var(--sidebar-width)", background: "var(--card)" }}>
        {scene === "states"
          ? <EveryState />
          : <OneLine unavailable={scene === "unavailable" ? REASON : undefined} />}
      </div>
    </div>
  ),
  args: { scene: "one" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The one button of the first line.
 */
function undoAllIn(root: HTMLElement): HTMLElement {
  return expectDefined(root.querySelector<HTMLElement>("button") ?? undefined, "Undo all");
}

/**
 * Presses `key` on the part that has the keyboard, and what the browser does with it on a button.
 */
function press(key: string): void {
  const target = document.activeElement;
  target?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  if (key === "Enter" && target instanceof HTMLElement) target.click();
}

/**
 * Every line keeps its count whole and its button inside it, and shows some of the writer's name.
 */
function checkStates(root: HTMLElement): void {
  const lines = [...root.querySelectorAll<HTMLElement>(".nui-list-row")];
  expectEqual(lines.length, 5, "the lines");
  for (const line of lines) {
    const box = line.getBoundingClientRect();
    const count = expectDefined(
      line.querySelector<HTMLElement>(".nui-list-row__description") ?? undefined,
      "its count",
    );
    expectTrue(count.scrollWidth <= count.clientWidth + 1, "the count is whole");
    const name = line.querySelector(".nui-writer-line__name")?.getBoundingClientRect();
    expectTrue((name?.width ?? 0) > 0, "the writer's name shows");
    for (const button of line.querySelectorAll("button")) {
      const { left, right } = button.getBoundingClientRect();
      expectTrue(left >= box.left && right <= box.right + 1, "its button is inside the line");
    }
  }
  const reason = expectDefined(
    root.querySelector<HTMLElement>(".nui-list-row__status-text") ?? undefined,
    "the reason",
  );
  expectTrue(reason.scrollHeight <= reason.clientHeight + 1, "the reason is whole");
  const words = document.createRange();
  words.selectNodeContents(reason);
  const [first, second] = [...words.getClientRects()];
  expectTrue(second !== undefined, "the reason takes more than one line");
  const icon = reason.parentElement?.querySelector(".nui-list-row__status-icon")
    ?.getBoundingClientRect();
  const middle = (box: DOMRect | undefined) => ((box?.top ?? NaN) + (box?.bottom ?? NaN)) / 2;
  expectTrue(Math.abs(middle(icon) - middle(first)) <= 2, "the mark is on the reason's first line");
  expectEqual(root.querySelectorAll('[aria-busy="true"]').length, 1, "the busy Undo all");
}

export const States: Story<SceneArgs> = {
  name: "Every state, at the narrowest panel's width",
  args: { scene: "states" },
  play: (context: PlayContext<SceneArgs>) => {
    checkStates(context.canvasElement);
    expectTrue(context.canvasElement.textContent?.includes(REASON) === true, "the reason shows");
    return Promise.resolve();
  },
};

export const ReducedMotion: Story<SceneArgs> = {
  name: "Every state, reduced motion",
  args: { scene: "states" },
  play: (context: PlayContext<SceneArgs>) =>
    withReducedMotion(() => Promise.resolve(checkStates(context.canvasElement))),
};

export const Keyboard: Story<SceneArgs> = {
  name: "Keyboard: an Undo all that cannot be used takes it and says why",
  args: { scene: "unavailable" },
  play: (context: PlayContext<SceneArgs>) => {
    const button = undoAllIn(context.canvasElement);
    button.focus({ focusVisible: true });
    expectTrue(document.activeElement === button, "it takes the keyboard");
    press("Enter");
    expectTrue(!marked(document, "all undone"), "the press undoes nothing");
    const said = (button.getAttribute("aria-describedby") ?? "").split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
    expectEqual(said, `Research ${REASON}`, "what it is described by");
    return Promise.resolve();
  },
};

export const CountAndAction: Story<SceneArgs> = {
  name: "The writer line holds the count and one action",
  play: (context: PlayContext<SceneArgs>) => {
    const root = context.canvasElement;
    const line = root.querySelector(".nui-writer-line")?.textContent ?? "";
    expectTrue(line.includes("Research"), "it says who");
    expectTrue(line.includes("23 changes"), "it says how many");
    expectEqual(root.querySelectorAll("button, a[href]").length, 1, "its controls");
    const button = undoAllIn(root);
    expectEqual(button.textContent?.trim(), "Undo all", "the button's name");
    button.click();
    expectTrue(marked(document, "all undone"), "the press reaches its handler");
    return Promise.resolve();
  },
};
